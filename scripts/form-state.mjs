/**
 * #1077: the module's record of an actor's current (assumed) form -- the
 * `flags.pf2e-dungeon-crawl.form` handle that the `inForm` requirement, the
 * Dismiss entries and the Strike restriction read. The PF2e effect item
 * carries the form's rule elements; this record is the module's own pointer
 * to that item. Both are removed together.
 *
 * Record: { slug, name, source, entryKey, effectUuid, enteredAtWorldTime,
 * expiresAtWorldTime: number | null, dismissCost: 0 | 1, scraps: boolean,
 * restricts: ("melee-attack" | "ranged-attack" | "cast-spell" | "activate-item"
 * | "manipulate-action")[], formSlug?: string, replacesStrikes?: "all" | string[],
 * endsOnUnconscious?: boolean } (#1931: the last three for forms that swap Strikes).
 * #1972 adds onlyFly?, shareSpaces? (true), giggles?: { dc } and originalFootprint?: { gw, gh }.
 */
import { isAttackCandidate } from "./agent-candidates.mjs";
import { battleFormRestricts, spiritGuideBlocks } from "./battle-form.mjs"; // #3316
import { strikeReplaced } from "./form-strikes.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517

const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG = "form";
const LEAVING = new Set();

/**
 * #1556: a form can suspend the actor's own fast healing. The PF2e rule elements honor
 * `ignored` on the rule source, so suspending is `ignored: true` on the item's own
 * `system.rules[i]` (npc-regeneration.mjs skips ignored rules, so no tick is applied).
 * Each affected item also carries `flags.<module>.suspendedBy` so a sweep can find
 * suspended rules whose form record is gone.
 */
const SUSPENDED_BY = "suspendedBy";

/** `{ item, indexes }[]` for the actor's own, not-yet-ignored fast healing rules (regeneration is left alone). */
export function fastHealingRules(actor) {
  const found = [];
  for (const doc of Array.from(actor?.items?.values?.() ?? [])) {
    const rules = doc?.system?.rules;
    if (!Array.isArray(rules)) continue;
    const indexes = [];
    rules.forEach((r, i) => { if (r?.key === "FastHealing" && r.type === "fast-healing" && !r.ignored) indexes.push(i); });
    if (indexes.length) found.push({ item: doc, indexes });
  }
  return found;
}

/** Sets `ignored` on those rules; returns the record `{ itemId, ruleIndexes }[]` of what it suspended. */
export async function suspendRules(actor) {
  const record = [];
  for (const { item, indexes } of fastHealingRules(actor)) {
    const rules = item.system.rules.map((r, i) => (indexes.includes(i) ? { ...r, ignored: true } : r));
    await item.update({ "system.rules": rules, [`flags.${MODULE_ID}.${SUSPENDED_BY}`]: indexes });
    record.push({ itemId: item.id, ruleIndexes: indexes });
  }
  return record;
}

/** Un-ignores exactly the recorded rules (a missing item is skipped; a rule the GM ignored by hand was never recorded). */
export async function restoreSuspended(actor, suspended) {
  for (const { itemId, ruleIndexes } of Array.isArray(suspended) ? suspended : []) {
    const item = actor?.items?.get?.(itemId);
    const rules = item?.system?.rules;
    if (!item || !Array.isArray(rules)) continue;
    const next = rules.map((r, i) => (ruleIndexes.includes(i) && r?.ignored ? { ...r, ignored: false } : r));
    await item.update({ "system.rules": next, [`flags.${MODULE_ID}.-=${SUSPENDED_BY}`]: null });
  }
}

async function restoreSuspendedSafely(actor, suspended) {
  try {
    await restoreSuspended(actor, suspended);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1556: restoring suspended fast healing failed:`, err?.message ?? err);
  }
}

/**
 * #1556: the world-load sweep. Restores a stale record's suspension (its effect item is
 * gone) and any item still marked `suspendedBy` when the actor has no live form record
 * (the record write after suspending was lost), also alongside a stale record. A live form is left alone.
 * Returns how many actors it restored.
 */
export async function restoreStaleSuspensions(actors) {
  let restored = 0;
  for (const actor of Array.from(actors ?? [])) {
    try {
      const record = readRecord(actor);
      const id = record ? formEffectId(record) : null;
      if (record && id && actor.items?.get?.(id)) continue;
      const pending = Array.isArray(record?.suspended) ? [...record.suspended] : [];
      for (const item of Array.from(actor?.items?.values?.() ?? [])) {
        const marked = item?.flags?.[MODULE_ID]?.[SUSPENDED_BY];
        if (Array.isArray(marked) && marked.length && !pending.some((p) => p.itemId === item.id)) pending.push({ itemId: item.id, ruleIndexes: marked });
      }
      if (!pending.length && !record) continue;
      await restoreSuspended(actor, pending);
      if (record) await clearFlag(actor, MODULE_ID, FLAG);
      if (pending.length || record) restored += 1;
    } catch (err) {
      console.warn(`${MODULE_ID} | #1556: sweeping ${actor?.name}'s suspended fast healing failed:`, err?.message ?? err);
    }
  }
  return restored;
}

/** The embedded effect item's id: the last segment of the record's uuid. */
export function formEffectId(record) {
  const uuid = record?.effectUuid;
  if (typeof uuid !== "string" || !uuid) return null;
  return uuid.split(".").pop() || null;
}

function readRecord(actor) {
  const record = actor?.getFlag?.(MODULE_ID, FLAG);
  return record && typeof record === "object" ? record : null;
}

/**
 * The actor's current form record, or null. A record whose effect item no
 * longer exists (expired or deleted by hand) reads as not in form and is
 * cleaned (fire-and-forget; reads stay synchronous).
 */
export function currentForm(actor) {
  const record = readRecord(actor);
  if (!record) return null;
  const id = formEffectId(record);
  if (id && actor.items?.get?.(id)) return record;
  try {
    // #1556: a suspension is given back before the record that names it is cleared.
    const hasSuspended = Array.isArray(record.suspended) && record.suspended.length;
    Promise.resolve(hasSuspended ? restoreSuspendedSafely(actor, record.suspended).then(() => clearFlag(actor, MODULE_ID, FLAG)) : clearFlag(actor, MODULE_ID, FLAG)).catch(() => {});
  } catch {
    // Cleaning is best-effort; the read is already "not in form".
  }
  return null;
}

/**
 * #1972: the token documents that stand for the actor: a synthetic (unlinked) actor's own
 * token, else a linked actor's active token documents (`getActiveTokens(linked, document)`).
 */
function tokenDocumentsOf(actor) {
  if (actor?.token) return [actor.token];
  try {
    return Array.from(actor?.getActiveTokens?.(true, true) ?? []).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * #1972: a form that grew the token (Cloud of Giggles, Huge) put the original footprint on its
 * record; leaving gives it back. Best-effort: a failing update never blocks leaving the form.
 */
async function restoreTokenFootprint(actor, record) {
  const original = record?.originalFootprint;
  if (!original || !(original.gw >= 1) || !(original.gh >= 1)) return;
  for (const token of tokenDocumentsOf(actor)) {
    if (token.width === original.gw && token.height === original.gh) continue;
    try {
      await token.update?.({ width: original.gw, height: original.gh });
    } catch (err) {
      console.warn(`${MODULE_ID} | #1972: restoring ${actor?.name}'s token size failed:`, err?.message ?? err);
    }
  }
}

/** #1972: the record flags Cloud of Giggles sets; an older record, or none, reads false/null. */
export function formOnlyFly(actor) {
  return currentForm(actor)?.onlyFly === true;
}
export function formSharesSpaces(actor) {
  return currentForm(actor)?.shareSpaces === true;
}
export function formGiggles(actor) {
  const g = currentForm(actor)?.giggles;
  return g && typeof g === "object" && Number.isFinite(g.dc) ? { dc: g.dc } : null;
}

/**
 * #1972: `modes` without what the actor's form forbids: while an `onlyFly` form lasts
 * ("They can only use their fly Speed") only "fly" remains. Every place that enumerates a
 * creature's movement modes passes them through here.
 */
export function effectiveMoveModes(actor, modes) {
  return formOnlyFly(actor) ? modes.filter((m) => m === "fly") : modes;
}

/** #1972: the mode a move of `mode` is planned in: fly in an `onlyFly` form, else `mode` itself. */
export function effectiveMoveMode(actor, mode) {
  return formOnlyFly(actor) ? "fly" : mode;
}

/**
 * Leaves the current form: clears the record first (so the effect item's own
 * deletion hook finds nothing left to do), then removes the effect item.
 * Idempotent; returns the removed record, or null when there was none.
 */
export async function leaveForm(actor, { reason = null } = {}) {
  const record = readRecord(actor);
  if (!record) return null;
  // Two callers can race (the effect's deletion hook and combat-end cleanup):
  // only the first to claim a record gets it back.
  const claim = `${actor.uuid ?? ""}|${record.effectUuid}`;
  if (LEAVING.has(claim)) return null;
  LEAVING.add(claim);
  try {
    // #1556: fast healing comes back first, so a crash later cannot leave the creature without it.
    await restoreSuspendedSafely(actor, record.suspended);
    await clearFlag(actor, MODULE_ID, FLAG);
    await restoreTokenFootprint(actor, record);
    const id = formEffectId(record);
    if (id && actor.items?.get?.(id)) {
      try {
        await actor.deleteEmbeddedDocuments("Item", [id]);
      } catch (err) {
        console.warn(`${MODULE_ID} | #1077: removing ${record.name ?? record.slug}'s form effect failed (${reason ?? "leave"}):`, err?.message ?? err);
      }
    }
  } finally {
    LEAVING.delete(claim);
  }
  return record;
}

/**
 * Records `record` as the actor's form, first leaving any form it is already
 * in (its effect removed). Returns the previous record that was left, or null.
 */
export async function enterForm(actor, record) {
  const previous = await leaveForm(actor, { reason: "replaced" });
  await actor.setFlag(MODULE_ID, FLAG, record);
  return previous;
}

/** `inForm`, `inForm:<slug>`, `notInForm` against the actor. Anything else is false. */
export function formRequirementHolds(requirement, actor) {
  const text = String(requirement);
  if (text === "notInForm") return !currentForm(actor);
  if (text === "inForm") return !!currentForm(actor);
  const match = /^inForm:([a-z0-9][a-z0-9-]*)$/.exec(text);
  if (match) return currentForm(actor)?.slug === match[1];
  return false;
}

export function isRangedStrike(action) {
  const range = action?.item?.system?.range;
  const increment = typeof range === "number" ? range : range?.increment;
  if (Number.isFinite(increment) && increment > 0) return true;
  return (action?.item?.system?.traits?.value ?? []).some((t) => String(t).startsWith("range-increment"));
}

/** What each restriction reads as in the reasoning model's form line (#1554). */
const RESTRICTION_NOTE = Object.freeze({ "cast-spell": "cannot cast spells", "activate-item": "cannot activate items", "manipulate-action": "cannot use attack or manipulate actions" });
/** And as the reason an execution is refused (#1554): "in a form that cannot <this>". */
const RESTRICTION_REFUSAL = Object.freeze({ "cast-spell": "cast spells", "activate-item": "activate items", "manipulate-action": "use attack or manipulate actions" });

/** #3316: the restrictions in force on `actor`: its module form record's, plus the system battle form's (no spells without canCast). */
function restrictsOf(actor) {
  const own = currentForm(actor)?.restricts;
  const battle = battleFormRestricts(actor);
  return battle.length ? [...new Set([...(Array.isArray(own) ? own : []), ...battle])] : own;
}

/** The line the reasoning model sees while a form restricts what the creature can do, or null. */
export function formNote(actor) {
  const form = currentForm(actor);
  const restricts = restrictsOf(actor);
  if (!Array.isArray(restricts) || !restricts.length) return null;
  const parts = [];
  const both = restricts.includes("melee-attack") && restricts.includes("ranged-attack");
  if (both) parts.push("cannot Strike");
  else if (restricts.includes("melee-attack")) parts.push("cannot make melee Strikes");
  else if (restricts.includes("ranged-attack")) parts.push("cannot make ranged Strikes");
  for (const r of Object.keys(RESTRICTION_NOTE)) if (restricts.includes(r)) parts.push(RESTRICTION_NOTE[r]);
  return parts.length ? `in ${form?.name ?? form?.slug ?? "a battle form"}: ${parts.join(", ")}` : null;
}

/**
 * #1554: every candidate `type` the candidate builders emit (agent-candidates.mjs,
 * the summon vocabulary, Sustain/Dismiss, curse, escape and save-outcome candidates),
 * classified for `cast-spell`: "spell" for a spell cast, "other" for the rest. A test
 * scans the builders' sources and fails on a type missing here, so a new candidate
 * type is classified on purpose. Whether a candidate carries the attack trait comes
 * from `isAttackCandidate`; whether it activates an item from its source item's type.
 */
export const CANDIDATE_TYPE_CLASS = Object.freeze({
  cast: "spell", castArea: "spell", castAreaTier: "spell", castAttack: "spell", castAutoHitAreaTier: "spell",
  castBuff: "spell", castChain: "spell", castDebuff: "spell", castDualArea: "spell", castDualHarm: "spell",
  castDualHeal: "spell", castHeal: "spell", castTargetCount: "spell",
  castBattleForm: "spell", // #3958: a battle-form spell cast on its caster
  castShield: "spell", // #4026: the Shield cantrip cast on its caster
  commandCompanion: "other", // #4113: Command the companion (a united minion companion's extra action)
  feat: "other", // by kind: FEAT_KIND_CLASS
  stride: "other", strike: "other", multiStrike: "other", maneuver: "other", seek: "other", endTurn: "other",
  breathWeapon: "other", npcAbility: "other", npcMove: "other", npcStrike: "other", npcSelf: "other",
  npcSummon: "other", commandMinion: "other", dismissSummon: "other", dismissBeauty: "other", areaMove: "other",
  solidifyMist: "other", escapeMist: "other", entanglingRune: "other", escapeRune: "other", escapeWeb: "other", escapeSwallow: "other", escapeAttach: "other", escapeGrab: "other", endTimedSelfState: "other", swirlTimedSelfState: "other", endedByInteract: "other",
  sustain: "other", dismissMark: "other", suppressCurse: "other", saveOutcomeEscape: "other", retch: "other",
});

/** #1554: a `feat` candidate's `kind`, classified the same way. */
export const FEAT_KIND_CLASS = Object.freeze({
  spellshape: "spell", spellstrike: "spell", spellstrikeRecharge: "spell", cascadingRay: "spell", magusAnalysis: "other", maelstromFlow: "other", runningRecharge: "other", rechargingFlurry: "other", spellCrash: "spell", // #3165: Spell Crash expends a prepared spell, the other two Stride or Strike
  battleMedicine: "other", composite: "other", noCauseForAlarm: "other", fatedDuel: "other", devotedGuardian: "other", elementalTransformation: "other", clearAsAir: "other", wallOfFire: "other", elementalBlast: "other", twoElementInfusion: "other", twoElementBlast: "other", freshProduce: "other", conflagration: "other", eatProduce: "other", gunslinger: "other", kineticAura: "other", move: "other", pickUpDroppedWeapon: "other", reload: "other",
  selfEffect: "other", targetedAction: "other", targetedSelfEffect: "other",
});

/** #1554: a candidate sourced from an item of one of these types activates it; actions, feats,
 * spells and weapon Strikes are not item activations. */
export const ITEM_ACTIVATION_ITEM_TYPES = Object.freeze(["equipment", "consumable", "backpack", "treasure"]);

const MANIPULATE_TRAITS = ["attack", "manipulate"];

/**
 * The restrictions (`cast-spell`, `activate-item`, `manipulate-action`) `candidate` would
 * violate in a form that carried all three. `itemOf(id)` finds the actor's source item (a
 * missing item, or one with no trait list, never drops a candidate). A form's own Dismiss is
 * exempt, as are moves and ending the turn (no source item, no attack trait).
 */
export function formRestrictionOf(candidate, itemOf = () => null) {
  if (!candidate || (candidate.type === "npcSelf" && candidate.mode === "dismiss")) return [];
  const sourceId = candidate.itemId ?? candidate.spellId;
  const item = (sourceId ? itemOf(sourceId) : null) ?? null;
  const out = [];
  const spellClass = candidate.type === "feat" ? FEAT_KIND_CLASS[candidate.kind] : CANDIDATE_TYPE_CLASS[candidate.type];
  if (spellClass === "spell" || item?.type === "spell") out.push("cast-spell");
  if (ITEM_ACTIVATION_ITEM_TYPES.includes(item?.type)) out.push("activate-item");
  const traits = [...(Array.isArray(candidate.traits) ? candidate.traits : []), ...(item?.system?.traits?.value ?? [])];
  if (isAttackCandidate(candidate) || traits.some((t) => MANIPULATE_TRAITS.includes(t))) out.push("manipulate-action");
  return out;
}

/** Whether the actor's current form forbids `candidate` (the #1554 restrictions; Strikes by
 * melee/ranged stay with `formRestrictsStrike`). */
export function formDropsCandidate(actor, candidate, itemOf = () => null) {
  if (spiritGuideBlocks(actor, candidate)) return true; // #3316
  const restricts = restrictsOf(actor);
  if (!Array.isArray(restricts) || !restricts.length) return false;
  return formRestrictionOf(candidate, itemOf).some((r) => restricts.includes(r));
}

/** `candidates` without what the actor's current form forbids; the same array when nothing is. */
export function dropFormRestricted(candidates, actor) {
  const restricts = restrictsOf(actor);
  if (!(Array.isArray(restricts) && restricts.length) && !candidates.some((c) => spiritGuideBlocks(actor, c))) return candidates;
  const itemOf = (id) => (id ? actor.items?.get?.(id) ?? null : null);
  const kept = candidates.filter((c) => !formDropsCandidate(actor, c, itemOf));
  return kept.length === candidates.length ? candidates : kept;
}

/** Why a candidate chosen before the form began can no longer run ("in a form that cannot
 * <what>"), or null. The execution-time twin of `dropFormRestricted`. */
export function formExecutionRefusal(actor, candidate, itemOf = () => null) {
  if (spiritGuideBlocks(actor, candidate)) return "in a form that cannot use the archetype's other actions"; // #3316
  const restricts = restrictsOf(actor);
  if (!Array.isArray(restricts) || !restricts.length) return null;
  const hit = formRestrictionOf(candidate, itemOf).find((r) => restricts.includes(r));
  return hit ? `in a form that cannot ${RESTRICTION_REFUSAL[hit]}` : null;
}

/**
 * Whether the actor's current form forbids this Strike action: melee and/or ranged
 * (`restricts`), or, #1931, one of the creature's own Strikes the form replaces
 * (`replacesStrikes`; the form's own synthetic Strikes stay usable). The own Strike
 * item is never touched: once the record is gone the Strike is usable again.
 */
export function formRestrictsStrike(actor, action) {
  if (action?.type !== "strike") return false;
  const record = currentForm(actor);
  if (!record) return false;
  if (strikeReplaced(record, actor, action)) return true;
  const restricts = record.restricts;
  if (!Array.isArray(restricts) || !restricts.length) return false;
  return restricts.includes(isRangedStrike(action) ? "ranged-attack" : "melee-attack");
}
