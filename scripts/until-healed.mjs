/**
 * #2773: this pair is the ONE ends-when-healed mechanism: it also deletes the condition items flagged `endsOnHealing` (Feed on Blood's Drained, #1688),
 * through `endsOnHealingTargets`; the old #1688 pair is gone.
 *
 * #2367: "Drained until it receives healing" (the Blood Drain family: Giant Leech, Giant Mosquito, the Mandragoras, Manananggal,
 * Bloodsiphon, Wraithvine Offshoot). The Drained is a module-managed effect, not the plain condition: an `effect` item that grants
 * the Drained condition in memory (the `GrantItem` + `badge-value` pattern of the other module effects) and carries the flag
 * `flags.pf2e-dungeon-crawl.untilHealed = { sourceActorId, sourceTokenId, conditionSlug, value }`. The `preUpdateActor` / `updateActor`
 * pair below (the stashed-HP pattern of fated-duel-guards.mjs) deletes every such effect on an actor when its HP value rises, by any
 * means; temporary Hit Points are not healing and never count. The pf2e Drained rules (reduced by rest, the max-HP loss) and any
 * other source's Drained are untouched: only flagged effects are ever deleted.
 *
 * Imports no combat module (#2388); every Foundry call is on the actor passed in, and `deps` defaults to the live world.
 */
import { conditionItemUuid } from "./condition-uuid.mjs";
import { createCopiesOnEachSegment } from "./troop-segments.mjs"; // #3489

export const MODULE_ID = "pf2e-dungeon-crawl";
export const UNTIL_HEALED_FLAG = "untilHealed";
/** The update option the preUpdateActor half stashes the HP in. */
export const HP_BEFORE_OPTION = "pf2edcUntilHealedHpBefore";
/**
 * Update options that mark this module's own HP writes that are not healing. The Fated Duel's revert puts HP back up after an
 * illegal hit; it must not end a Drained. Pinned to fated-duel-guards.mjs's DUEL_REVERT by a test (that file imports combat code).
 */
export const IGNORED_RISE_OPTIONS = Object.freeze(["pf2edcFatedRevert", "pf2edcSuspendRevert"]); // #2766: Suspend Soul's backstop revert

const TAG = `${MODULE_ID} | #2367:`;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const hpValueChange = (changes) => changes?.system?.attributes?.hp?.value;
const hpOf = (actor) => actor?.system?.attributes?.hp?.value;
const actorOfTarget = (target) => target?.actor ?? target ?? null;

/** The source identity of a combatant (the creature using the ability): its actor, its token and its name. */
export function untilHealedSource(combatant) {
  return { actorId: combatant?.actor?.id ?? combatant?.actorId ?? null, tokenId: combatant?.tokenId ?? combatant?.token?.id ?? null, name: combatant?.name ?? combatant?.actor?.name ?? null };
}

const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);

/**
 * The effect item source granting `conditionSlug` (Drained by default; #2730: any condition, Gnaw's Clumsy) at `value` until healed.
 * `source`: { actorId, tokenId, name }. The Drained source is byte-identical to #2367's.
 */
export function untilHealedEffect({ source, value, conditionSlug = "drained" }) {
  const drained = conditionSlug === "drained";
  const label = cap(conditionSlug);
  return {
    name: `Effect: ${label} until healed (${source?.name ?? "unknown source"})`,
    type: "effect",
    img: "icons/svg/downgrade.svg",
    system: {
      slug: `effect-${conditionSlug}-until-healed`,
      description: { value: drained
        ? `<p>Drained ${value} until it receives healing of any kind or amount (${source?.name ?? "a creature"}'s Blood Drain).</p>`
        : `<p>${label} ${value} until it receives healing of any kind or amount (${source?.name ?? "a creature"}).</p>` },
      duration: { value: -1, unit: "unlimited", sustained: false, expiry: null },
      rules: [{ key: "GrantItem", uuid: conditionItemUuid(conditionSlug), inMemoryOnly: true, alterations: [{ mode: "override", property: "badge-value", value }] }],
    },
    flags: { [MODULE_ID]: { [UNTIL_HEALED_FLAG]: { sourceActorId: source?.actorId ?? null, sourceTokenId: source?.tokenId ?? null, conditionSlug, value } } },
  };
}

function effectsOf(actor) {
  const typed = actor?.itemTypes?.effect;
  if (Array.isArray(typed)) return typed;
  return Array.from(actor?.items ?? []).filter((i) => i?.type === "effect");
}

/** True when the flag (or a source) names the same creature: tokens when both have one, else the actor id. */
function sameSource(flag, source) {
  if (!flag || !source) return false;
  if (flag.sourceTokenId && source.tokenId) return flag.sourceTokenId === source.tokenId;
  return flag.sourceActorId != null && flag.sourceActorId === source.actorId;
}

/** The untilHealed effects on `actor` (those of `source` only, when given; #2730: of one `conditionSlug` only, when given). */
export function untilHealedOn(actor, source = null, conditionSlug = null) {
  return effectsOf(actor).filter((e) => {
    const flag = e?.flags?.[MODULE_ID]?.[UNTIL_HEALED_FLAG];
    return !!flag && (source ? sameSource(flag, source) : true) && (conditionSlug ? flag.conditionSlug === conditionSlug : true);
  });
}

/** Whether `target` (a combatant) already carries an untilHealed effect from `combatant`: the offer is not made again ("sets a value, does not raise it"). */
export function alreadyDrainedBy(combatant, target, conditionSlug = "drained") {
  // grabSaveTargets passes the table entry as the third argument: anything but a slug string means the Drained default.
  return untilHealedOn(actorOfTarget(target), untilHealedSource(combatant), typeof conditionSlug === "string" ? conditionSlug : "drained").length > 0;
}

/**
 * Gives `target` (a combatant or an actor) Drained `value` until healed from `source`. "present": this source's effect is
 * already there (the text sets a value and does not raise it, so nothing is written); "failed": the write was refused or the
 * actor is unreadable. Another source's effect never blocks it. Never throws.
 */
export async function applyUntilHealed(target, { source, value, conditionSlug = "drained" }) {
  try {
    const actor = actorOfTarget(target);
    if (typeof actor?.createEmbeddedDocuments !== "function") return "failed";
    if (untilHealedOn(actor, source, conditionSlug).length) return "present";
    // #3489: every segment of a troop (pf2e mirrors an HP change to each, so each ends its own copy on healing); a drop is not a success
    const { ok } = await createCopiesOnEachSegment(target?.actor ? target : { actor }, untilHealedEffect({ source, value, conditionSlug }));
    return ok ? "applied" : "failed";
  } catch (err) {
    console.error(`${TAG} applying ${conditionSlug} until healed failed:`, err?.message ?? err);
    return "failed";
  }
}

/** #2773: Condition items on `actor` flagged to end when the actor is healed (`flags[MODULE].endsOnHealing`, written by Feed on Blood's riders, #1688). */
function flaggedConditionsOn(actor) {
  try {
    return Array.from(actor?.items ?? []).filter((i) => i?.type === "condition" && i.flags?.[MODULE_ID]?.endsOnHealing);
  } catch {
    return [];
  }
}

/**
 * #2773: everything that ends when `actor` is healed, the ONE selector of the shared pair: the `untilHealed` effect items (the Blood Drain family, Gnaw,
 * #2367) plus the condition items flagged `endsOnHealing` (Feed on Blood's Drained, #1688). The stash gate and the delete both read it.
 */
export function endsOnHealingTargets(actor) {
  return [...untilHealedOn(actor), ...flaggedConditionsOn(actor)];
}

/** preUpdateActor: remembers the HP before an update that sets it, only for an actor carrying a target. Never throws. */
export function stashHp(actor, changes, options) {
  try {
    if (!options || typeof options !== "object" || !isNum(hpValueChange(changes))) return;
    if (!endsOnHealingTargets(actor).length) return;
    const hp = hpOf(actor);
    if (isNum(hp)) options[HP_BEFORE_OPTION] = hp;
  } catch (err) {
    console.error(`${TAG} stashing the HP failed:`, err?.message ?? err);
  }
}

const isGm = (deps) => (deps?.isActiveGm ?? (() => !!globalThis.game?.users?.activeGM?.isSelf))() === true;

/**
 * updateActor (active GM): a rise of the HP value (by any amount: a heal of 1 counts) deletes every untilHealed effect on the
 * actor. The stash is the truth when present; `options.damageTaken < 0` (pf2e's healing marker) covers an update that carried
 * no stash. Temp HP changes, falls, unchanged HP and this module's own non-healing writes leave the effects. `{ removed }`; never throws.
 */
export async function handleHpRise({ actor, changes, options, deps = {} } = {}) {
  const none = { removed: 0 };
  try {
    if (!actor || !isGm(deps)) return none;
    if (!isNum(hpValueChange(changes))) return none;
    if (IGNORED_RISE_OPTIONS.some((k) => options?.[k])) return none;
    const before = options?.[HP_BEFORE_OPTION];
    const after = isNum(hpOf(actor)) ? hpOf(actor) : hpValueChange(changes);
    const rose = isNum(before) ? isNum(after) && after > before : isNum(options?.damageTaken) && options.damageTaken < 0;
    if (!rose) return none;
    const ids = endsOnHealingTargets(actor).map((e) => e.id).filter(Boolean);
    if (!ids.length) return none;
    await actor.deleteEmbeddedDocuments("Item", ids);
    return { removed: ids.length };
  } catch (err) {
    console.error(`${TAG} ending Drained on healing failed:`, err?.message ?? err);
    return none;
  }
}

/** Registers the pair. module.mjs calls this through safeRegister; `deps` default to the live world. */
export function registerUntilHealedHooks(hooks = globalThis.Hooks, deps = {}) {
  hooks.on("preUpdateActor", (actor, changes, options) => stashHp(actor, changes, options));
  hooks.on("updateActor", (actor, changes, options) => handleHpRise({ actor, changes, options, deps }));
}
