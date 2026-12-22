/**
 * #3450 capability G: a per-creature forced-actions record (the Dance of Death's dancing count). A leaf: it imports no combat core
 * (#2388); everything that needs the combat engine arrives in `deps`.
 *
 * The record is the module flag `forcedActions` on the creature's actor: `{ source: hazardTokenId, count, kind: "stride", fraction: 0.5 }`.
 * `count` is how many of its actions the creature must spend each round, `kind` what an action does (a Stride) and `fraction` how far
 * ("up to half its Speed"), both read from the Dance of Death's own text. Always read through `getFlag`, never from an update diff (a
 * v14 `unsetFlag` is a ForcedDeletion object there). A count of 0 is no record.
 */
import { clearFlag } from "./clear-flag.mjs";
import { troopConditionValue } from "./troop-segments.mjs"; // #3480: a troop's slowed / stunned on any segment counts for all of it
import { CONDITION_PACK_UUID, CONDITION_IDS } from "./condition-uuid.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const FORCED_ACTIONS_FLAG = "forcedActions";
/** The module flag on the Off-Guard effect a record grants: its value is the record's source, so clearing removes exactly that effect. */
export const FORCED_ACTIONS_EFFECT_FLAG = "forcedActionsEffect";
/** A creature has three actions on its turn (PF2e). */
const ACTIONS_PER_TURN = 3;
/** "Dancing is a move action that allows the creature to Stride up to half its Speed" (Dance of Death, Prelude). */
export const DANCING_FRACTION = 0.5;
/** The damage the routine deals when the count is more than the creature can use: @Damage[10d6] in the Dance of Death's routine text (tests/hazard-forced-actions.test.mjs checks it against the pack). */
export const OVERLOAD_FORMULA = "10d6";

const isCount = (n) => Number.isInteger(n) && n > 0;

/** The creature's record `{ source, count, kind, fraction, spent? }`, or null when there is none or it is not a positive integer count (fail closed). */
export function readForcedActions(actor) {
  const raw = actor?.getFlag?.(MODULE_ID, FORCED_ACTIONS_FLAG);
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !isCount(raw.count)) return null;
  return { source: raw.source ?? null, count: raw.count, kind: raw.kind ?? "stride", fraction: Number.isFinite(raw.fraction) ? raw.fraction : DANCING_FRACTION, ...(raw.spent ? { spent: raw.spent } : {}) };
}

/** Writes the creature's count (floor 0; a count of 0 clears the record). The turn's spend stamp, when there is one, is kept. */
export async function setForcedActions(actor, { source, count }) {
  const n = Math.max(0, Math.floor(Number(count)));
  if (!(n > 0)) return clearForcedActions(actor);
  const previous = readForcedActions(actor);
  await actor.setFlag(MODULE_ID, FORCED_ACTIONS_FLAG, { source: source ?? previous?.source ?? null, count: n, kind: "stride", fraction: DANCING_FRACTION, ...(previous?.spent ? { spent: previous.spent } : {}) });
}

/** Changes the creature's count by `delta` (floor 0) and resolves to the new count. A creature with no record starts from 0. */
export async function adjustForcedActions(actor, delta, source) {
  const current = readForcedActions(actor);
  const next = Math.max(0, (current?.count ?? 0) + Math.trunc(Number(delta) || 0));
  if (next === (current?.count ?? 0)) return next;
  await setForcedActions(actor, { source: current?.source ?? source, count: next });
  return next;
}

/** Removes the record and the Off-Guard effect it granted (the effect whose module flag is the record's source). */
export async function clearForcedActions(actor) {
  const had = actor?.getFlag?.(MODULE_ID, FORCED_ACTIONS_FLAG);
  await clearFlag(actor, MODULE_ID, FORCED_ACTIONS_FLAG);
  for (const e of Array.from(actor?.itemTypes?.effect ?? [])) {
    const marker = e?.flags?.[MODULE_ID]?.[FORCED_ACTIONS_EFFECT_FLAG];
    if (marker === undefined || marker === null) continue;
    if (had?.source && marker !== had.source) continue;
    await e.delete?.();
  }
}

/** The distinct actors of a combat's combatants and a scene's tokens (a creature the Prelude reached before it joined the combat is on the scene only). */
function actorsOf(combat, scene) {
  const out = new Set();
  const list = (c) => Array.from(c?.contents ?? c ?? []);
  for (const c of list(combat?.combatants)) if (c?.actor) out.add(c.actor);
  for (const t of list(scene?.tokens)) if (t?.actor) out.add(t.actor);
  return [...out];
}

/**
 * Clears the record of every creature of the combat (and the scene's tokens) whose record came from `source` (a hazard token id; null clears
 * every record: combat end). A creature failing to clear is logged and never stops the next. Never throws.
 */
export async function clearAllForcedActions(combat, source = null, { scene = combat?.scene } = {}) {
  for (const actor of actorsOf(combat, scene)) {
    try {
      const rec = readForcedActions(actor);
      if (!rec || (source !== null && rec.source !== source)) continue;
      await clearForcedActions(actor);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3450: clearing ${actor?.name ?? "a creature"}'s dancing record failed:`, err?.message ?? err);
    }
  }
}

/**
 * The actions the creature can use on its turn: 3 less what slowed and stunned take (never below 0). Stunned overrides slowed and the actions
 * lost to stunned count toward slowed (Stunned: "stunned 1 and slowed 2 ... would lose 1 action from stunned, and then lose only 1 additional action"),
 * so with both the loss is the larger of the two, not their sum. A troop reads every segment's conditions (the larger value).
 */
export function actionsAvailable(actor) {
  const stunned = Math.min(ACTIONS_PER_TURN, troopConditionValue(actor, "stunned"));
  const slowed = troopConditionValue(actor, "slowed");
  return Math.max(0, ACTIONS_PER_TURN - Math.max(stunned, slowed));
}

/** The routine's damage when `count` is more than the `available` actions: `{ formula, multiplier }` (doubled on a critical failure of that save), or null. */
export function overloadDamage(count, available, degree, formula = OVERLOAD_FORMULA) {
  if (!(count > available)) return null;
  return { formula, multiplier: degree === "criticalFailure" ? 2 : 1 };
}

/** How far a dancing Stride goes: `fraction` of the Speed in feet. */
export function strideFeet(speedFeet, fraction = DANCING_FRACTION) {
  return Math.max(0, Number(speedFeet) || 0) * fraction;
}

/** The pack UUID of the Off-Guard condition the dancing effect grants. */
export const OFF_GUARD_UUID = `${CONDITION_PACK_UUID}.${CONDITION_IDS["off-guard"]}`;

/**
 * The Prelude's "The creature is Off-Guard" (and "cannot use reactions", which the caller records with markReactionUsed): an unlimited effect
 * that grants the Off-Guard condition, flagged with the record's `source` so `clearForcedActions` removes exactly it. Idempotent per source.
 * Resolves to true when it created the effect. A failing write is logged and resolves false (the count still stands).
 */
export async function applyDancingEffect(actor, source) {
  try {
    const have = Array.from(actor?.itemTypes?.effect ?? []).some((e) => e?.flags?.[MODULE_ID]?.[FORCED_ACTIONS_EFFECT_FLAG] === source);
    if (have) return false;
    await actor.createEmbeddedDocuments("Item", [{
      name: "Effect: Compelled to Dance",
      type: "effect",
      img: "icons/svg/downgrade.svg",
      system: {
        slug: "effect-compelled-to-dance",
        description: { value: "<p>Off-Guard while the orchestra compels this creature to dance; it also cannot use reactions.</p>" },
        duration: { value: -1, unit: "unlimited", sustained: false, expiry: null },
        rules: [{ key: "GrantItem", uuid: OFF_GUARD_UUID }],
      },
      flags: { [MODULE_ID]: { [FORCED_ACTIONS_EFFECT_FLAG]: source } },
    }]);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3450: applying Off-Guard to ${actor?.name ?? "a creature"} failed:`, err?.message ?? err);
    return false;
  }
}

let core = null;
/**
 * Hands over what the combat core owns (module.mjs, once at load; this leaf cannot import it): `{ stepToward, nearestOpponent, markReactionUsed }`.
 * null clears it.
 */
export function setForcedActionsCore(next) {
  core = next ?? null;
}

/** "Cannot use reactions": records the combatant's reaction as used for the combat's current round. Resolves to true when it did. Never throws. */
export async function lockReactions(combat, combatant, deps = {}) {
  try {
    const mark = deps.markReactionUsed ?? core?.markReactionUsed;
    if (typeof mark !== "function" || !combat || !combatant?.id) return false;
    await mark(combat, combatant.id, combat.round);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3450: locking ${combatant?.name ?? "a creature"}'s reaction failed:`, err?.message ?? err);
    return false;
  }
}
