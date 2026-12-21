/**
 * #2766: the Balisse's Brand of the Impenitent (pf2e 8.7.2, 2 actions, curse and divine, once per day): "The balisse marks a creature within their
 * confessor's aura as irredeemable. They can do so only after a failed attempt to convince the creature to repent. The touched creature takes a -1 status
 * penalty to AC and saves, reduces all its resistances by 2, and gains weakness 2 to holy. The duration depends on the target's Will save (DC 26).
 * Critical Success The creature is unaffected. Success The duration is 1 round. Failure The duration is 1 day. Critical Failure The duration is unlimited."
 *
 * The reviewed row is in the shared table (suspend-soul.mjs, data/npc-suspend-brand.json). The effect is the pack's own `Effect: Brand of the Impenitent`
 * (the -1 and the holy weakness 2 are its rules), fetched by uuid and created on the target with the save-dependent duration, plus
 * `flags[MODULE].iwrAdjustments` for the text's reduction of all resistances by 2, which iwr-adjustments.mjs reads at damage time (an
 * `effectAdjustments` entry, with `iwrAdjustmentsUntil` as its stamp), so deleting or expiring the effect restores the resistances at once.
 * NOT agent-tagged and NOT `endsWithCombat`: a day or an unlimited duration is world time. A 1 round duration is `rounds` with a null expiry (the world clock).
 *
 * "Only after a failed attempt to convince the creature to repent": the module does not play social attempts, so the GM sets a toggle on the TARGET's
 * combatant (the combat tracker's context menu entry, `repentMenuItem`); Brand is offered only against a toggled creature in the aura, and every use
 * clears the toggle. Once per day is the item's own `system.frequency` (spent on use; the system refills it at daily preparation).
 *
 * NAMED LIMITS: "touched" is flavour (#3278): the text has no touch attack and no reach, so the target is any creature in the confessor's aura (the entry's
 * `auraFeet`, 20 feet) in line of effect; the module rolls no touch attack. Imports no combat module (#2388); the save roll and the line of effect come in through `deps`.
 */
import { actionItemSlug, FEAT_TURN_GATING_TRAITS } from "./combat-primitives.mjs";
import { loadSuspendBrandTable, suspendBrandEntryFor, effectsOf, gapFeet, MODULE_ID } from "./suspend-soul.mjs";
import { usesLeft, spendUse } from "./npc-skill-reactions.mjs";

export const BRAND_FAMILY = "brand";
export const BRAND_FLAG = "brandOfTheImpenitent";
export const REPENT_FLAG = "repentFailed";
const BRAND_SLUG = "effect-brand-of-the-impenitent";
const TAG = `${MODULE_ID} | #2766:`;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const worldNow = () => globalThis.game?.time?.worldTime ?? 0;
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id;
const SECONDS = { rounds: 6, minutes: 60, hours: 3600, days: 86400 };
const UNIT_LABEL = { rounds: ["round", "rounds"], minutes: ["minute", "minutes"], hours: ["hour", "hours"], days: ["day", "days"] };

/** The duration `outcome` gives, `{ value, unit, seconds }` (`seconds` null for unlimited), or null when the creature is unaffected or the outcome is unknown. */
export function brandDuration(entry, outcome) {
  const d = entry?.durations?.[outcome];
  if (!isObj(d)) return null;
  return { value: d.value, unit: d.unit, seconds: d.unit === "unlimited" ? null : d.value * SECONDS[d.unit] };
}

const durationText = (d) => {
  if (!d) return "unaffected";
  if (d.unit === "unlimited") return "unlimited";
  const [one, many] = UNIT_LABEL[d.unit];
  return `${d.value} ${d.value === 1 ? one : many}`;
};

/**
 * The effect source for `outcome` from the pack effect object `packEffect` (`toObject()` of the compendium item), or null for a critical success. The
 * pack effect's rules stay as they are; the duration, the stamp and the resistance cut are added.
 */
export function brandEffectSource(packEffect, { entry, outcome, now, sourceActorId }) {
  const d = brandDuration(entry, outcome);
  if (!d || !isObj(packEffect)) return null;
  const src = structuredClone(packEffect);
  delete src._id;
  src.system = { ...(src.system ?? {}), duration: { ...(src.system?.duration ?? {}), value: d.value, unit: d.unit, expiry: null, sustained: false } };
  const stamp = d.seconds === null ? null : now + d.seconds;
  const prior = src.flags?.[MODULE_ID] ?? {};
  src.flags = {
    ...(src.flags ?? {}),
    [MODULE_ID]: {
      ...prior,
      [BRAND_FLAG]: { sourceActorId: sourceActorId ?? null, expiresAtWorldTime: stamp },
      iwrAdjustments: [{ source: "Brand of the Impenitent", stackKey: "brand-of-the-impenitent", kind: "resistanceReduction", amount: entry.resistanceReduction, types: "all", appliesTo: "creatures" }],
      ...(stamp === null ? {} : { iwrAdjustmentsUntil: stamp }),
    },
  };
  return src;
}

/** Whether `actor` already carries a Brand of the Impenitent effect (the module's flag or the pack effect's slug). */
export function isBranded(actor) {
  return effectsOf(actor).some((e) => isObj(e?.flags?.[MODULE_ID]?.[BRAND_FLAG]) || (e?.slug ?? e?.system?.slug) === BRAND_SLUG);
}

// --- the repent toggle ---------------------------------------------------------------------------------------------------------------------

/** Whether the GM marked this combatant as having refused to repent. */
export const repentFailed = (combatant) => {
  try {
    return combatant?.getFlag?.(MODULE_ID, REPENT_FLAG) === true || combatant?.flags?.[MODULE_ID]?.[REPENT_FLAG] === true;
  } catch { return false; }
};

/** Sets (or clears) the toggle on a combatant. Resolves nothing; a failed write is logged. */
export async function setRepentFailed(combatant, on) {
  try {
    if (on) await combatant.setFlag(MODULE_ID, REPENT_FLAG, true);
    else await combatant.unsetFlag(MODULE_ID, REPENT_FLAG);
  } catch (err) {
    console.error(`${TAG} setting the repent toggle on ${nameOf(combatant)} failed:`, err?.message ?? err);
  }
}

/** The combat tracker context entry: the GM marks (or unmarks) a creature as having refused to repent, which is Brand of the Impenitent's requirement. */
export function repentMenuItem() {
  const combatantOf = (li) => globalThis.game?.combat?.combatants?.get?.(li?.dataset?.combatantId);
  return {
    name: "PF2EDC.Dungeon.Combat.RepentFailedLabel",
    icon: '<i class="fa-solid fa-cross"></i>',
    condition: (li) => !!globalThis.game?.user?.isGM && !!combatantOf(li),
    callback: async (li) => {
      const combatant = combatantOf(li);
      if (!globalThis.game?.user?.isGM || !combatant) return;
      await setRepentFailed(combatant, !repentFailed(combatant));
    },
  };
}

// --- offer and execution -----------------------------------------------------------------------------------------------------------------

/**
 * The combatants Brand can target (#3278): not the user, with an actor and a token, marked as having refused to repent, not already branded, within the
 * entry's `auraFeet` (edge to edge) and in line of effect. The text has no reach: "a creature within their confessor's aura". `deps.lineOfSight(combat,
 * userToken, targetToken)` is the module's aura sight line (`hasLineOfSight`, passed in because this file imports no combat module); absent, no wall
 * check is made, and a throwing helper means the target is not in line of effect.
 */
export function brandTargets(combat, combatant, entry, deps = {}) {
  const inLine = (c) => {
    if (typeof deps?.lineOfSight !== "function") return true;
    try {
      return deps.lineOfSight(combat, combatant.token, c.token) === true;
    } catch (err) {
      console.error(`${TAG} the line of effect to ${nameOf(c)} could not be read:`, err?.message ?? err);
      return false;
    }
  };
  return Array.from(combat?.combatants ?? []).filter((c) => c?.id !== combatant?.id && c?.actor && c?.token && !c.isDefeated && repentFailed(c) && !isBranded(c.actor) && gapFeet(combat, combatant.token, c.token) <= entry.auraFeet && inLine(c));
}

const describeOffer = (entry, target) => `${entry.name} (${entry.cost} actions, once per day): ${nameOf(target)} refused to repent and is in the aura; it rolls a Will DC ${entry.save.dc} save: critical success unaffected, success ${durationText(brandDuration(entry, "success"))}, failure ${durationText(brandDuration(entry, "failure"))}, critical failure ${durationText(brandDuration(entry, "criticalFailure"))}; branded, it takes a -1 status penalty to AC and saves, gains weakness 2 to holy and has all its resistances reduced by ${entry.resistanceReduction}`;

/**
 * The vocabulary entries for `item` when it is the reviewed Brand of the Impenitent, else null. `[]` when reviewed but not offered now (fewer than 2
 * actions, the daily use is spent, no creature the GM marked as having refused to repent is in the aura and not already branded).
 */
export async function brandEntries(combat, combatant, item, actionsRemaining, deps = {}) {
  const table = await loadSuspendBrandTable();
  const entry = suspendBrandEntryFor(combatant?.actor, item, table);
  if (!entry || entry.ability !== "brand") return null;
  if (!(actionsRemaining >= entry.cost) || !(usesLeft(item) > 0)) return [];
  const traits = (item.system?.traits?.value ?? []).filter((t) => FEAT_TURN_GATING_TRAITS.includes(t));
  return brandTargets(combat, combatant, entry, deps).map((t) => ({
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: BRAND_FAMILY, cost: entry.cost, traits,
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: "1 round, 1 day or unlimited by the save", frequencyLabel: "1/day",
    targetId: t.id, affectedIds: [t.id], effect: BRAND_FAMILY, summary: describeOffer(entry, t),
  }));
}

async function packEffectObject(entry, deps) {
  try {
    const doc = await (deps.fetchEffect ?? ((uuid) => globalThis.fromUuid?.(uuid)))(entry.effect.uuid);
    return typeof doc?.toObject === "function" ? doc.toObject() : null;
  } catch (err) {
    console.error(`${TAG} reading ${entry.effect.name} failed:`, err?.message ?? err);
    return null;
  }
}

/**
 * Executes Brand of the Impenitent. Re-resolves the entry, the daily use, the marked target and the pack effect live; `{ performed: false }`
 * (nothing spent) when any is missing. Otherwise the use is spent, the card posted, the target rolls Will and the degree sets the duration: a critical
 * success applies nothing; the others create the pack effect with that duration and the 2-point resistance cut. The toggle is cleared. A missing
 * save result spends the use and tells the GM. Never throws.
 */
export async function executeBrand(combat, combatant, candidate, item, deps = {}) {
  try {
    const entry = suspendBrandEntryFor(combatant?.actor, item, await loadSuspendBrandTable());
    if (!entry || entry.ability !== "brand" || candidate?.cost !== entry.cost || !(usesLeft(item) > 0)) return { performed: false };
    const target = brandTargets(combat, combatant, entry, deps).find((c) => c.id === candidate.targetId);
    if (!target) return { performed: false };
    const pack = await packEffectObject(entry, deps);
    if (!pack) return { performed: false };
    await spendUse(item);
    try {
      await item.toMessage?.();
    } catch (err) {
      console.error(`${TAG} posting ${item.name} failed:`, err?.message ?? err);
    }
    await setRepentFailed(target, false);
    const lines = [];
    const label = `${item.name}: ${nameOf(target)} Will DC ${entry.save.dc}`;
    let outcome = null;
    try {
      outcome = await deps.rollSave?.(combatant, target, item, { save: "will", dc: entry.save.dc, traits: [...new Set([...entry.save.traits, ...(item.system?.traits?.value ?? [])])], rollOptions: [] });
    } catch (err) {
      console.error(`${TAG} ${item.name}'s save failed:`, err?.message ?? err);
      lines.push(`${item.name}: the save failed (${err?.message ?? err}) -- resolve it by hand`);
    }
    if (!outcome) {
      lines.push(`${nameOf(target)}: Will DC ${entry.save.dc}: no save result -- resolve by hand (failure: ${entry.effect.name} for 1 day, critical failure unlimited, success 1 round, with all resistances reduced by 2)`);
      return { performed: true, attacks: 0, text: `${label}: no save result`, tone: "neutral", results: [{ targetId: target.id, text: "no save result -- resolve by hand", tone: "neutral" }], gmNote: lines.join("\n") };
    }
    const source = brandEffectSource(pack, { entry, outcome, now: (deps.worldTime ?? worldNow)(), sourceActorId: combatant.actor?.id ?? combatant.actorId ?? null });
    if (!source) {
      const text = `${label}: ${outcome}; ${nameOf(target)} is unaffected`;
      return { performed: true, attacks: 0, text, tone: "failure", results: [{ targetId: target.id, outcome, text, tone: "failure" }], ...(lines.length ? { gmNote: lines.join("\n") } : {}) };
    }
    const d = brandDuration(entry, outcome);
    try {
      await target.actor.createEmbeddedDocuments("Item", [source]);
    } catch (err) {
      console.error(`${TAG} branding ${nameOf(target)} failed:`, err?.message ?? err);
      lines.push(`${nameOf(target)}: ${entry.effect.name} could not be added; add it by hand for ${durationText(d)} and reduce all its resistances by 2.`);
    }
    const text = `${label}: ${outcome}; ${nameOf(target)} is branded for ${durationText(d)} (-1 status penalty to AC and saves, weakness 2 to holy, all resistances reduced by 2)`;
    return { performed: true, attacks: 0, text, tone: "success", results: [{ targetId: target.id, outcome, text, tone: "success" }], gmNote: lines.length ? lines.join("\n") : `Will DC ${entry.save.dc}, once per day` };
  } catch (err) {
    console.error(`${TAG} Brand of the Impenitent failed:`, err?.message ?? err);
    return { performed: false };
  }
}

