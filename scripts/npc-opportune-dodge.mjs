/**
 * #1898: Opportune Dodge (Daemonic Rumormonger): "A creature critically fails a Strike against [the reactor]. [It]
 * Strides up to 20 feet and can Strike at any point during this movement; this Strike counts toward the multiple
 * attack penalty on his next turn." The Stride-and-Strike loop is npc-move-trailing.mjs's runMoveStrikes; this
 * module owns the reaction around it (what is checked before the reaction is spent) and the cross-turn
 * multiple attack penalty: an actor flag `mapCarry` = `{ combatId, round, turn, increments }` written when the
 * reaction ends and read back, once, as the seed of the reactor's next turn state.
 *
 * No Foundry API surface beyond the document flag calls (`getFlag`, `setFlag`, `unsetFlag`); dungeon-combat.mjs
 * hands in everything that needs the scene. A dependency of dungeon-combat.mjs, never the other way round.
 */
import { runMoveStrikes } from "./npc-move-trailing.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517

export const MAP_CARRY_FLAG = "mapCarry";

/** The combatant `id` of `combat` (a live Collection has `.get`; tests pass arrays), or null. */
export function findCombatant(combat, id) {
  const all = combat?.combatants;
  return all?.get?.(id) ?? Array.from(all ?? []).find((c) => c?.id === id) ?? null;
}

/**
 * Whether `carry` (the stored flag) applies to the turn `combat` is on now: the same combat, a positive count, and
 * a turn strictly after the one the reaction happened on (a later turn of the same round, or any later round).
 */
export function mapCarryApplies(carry, combat) {
  if (!carry || typeof carry !== "object") return false;
  if (!(Number.isFinite(carry.increments) && carry.increments > 0)) return false;
  if (!combat || carry.combatId !== combat.id) return false;
  if (!(Number.isFinite(carry.round) && Number.isFinite(carry.turn))) return false;
  return combat.round > carry.round || (combat.round === carry.round && combat.turn > carry.turn);
}

/** The reactor's pending carry, or null. Never throws. */
function readCarry(combat, combatantId, moduleId) {
  try {
    return findCombatant(combat, combatantId)?.actor?.getFlag?.(moduleId, MAP_CARRY_FLAG) ?? null;
  } catch {
    return null;
  }
}

/**
 * The next turn's seed: a fresh turn state for the reactor gains the carried Strikes as `mapIncrement` when the
 * flag applies to this turn. Pure (returns a new state); the flag is consumed on the first write (consumeMapCarry).
 */
export function seedMapCarry(combat, combatantId, turnState, moduleId) {
  const carry = readCarry(combat, combatantId, moduleId);
  if (!mapCarryApplies(carry, combat)) return turnState;
  return { ...turnState, mapIncrement: (turnState.mapIncrement ?? 0) + carry.increments };
}

/** Clears the carry once the turn it applied to has its state written. Never throws. */
export async function consumeMapCarry(combat, combatantId, moduleId) {
  try {
    const carry = readCarry(combat, combatantId, moduleId);
    if (!mapCarryApplies(carry, combat)) return false;
    await clearFlag(findCombatant(combat, combatantId).actor, moduleId, MAP_CARRY_FLAG);
    return true;
  } catch (err) {
    console.error(`${moduleId} | #1898: clearing the carried multiple attack penalty failed:`, err?.message ?? err);
    return false;
  }
}

/** Writes the carry for the reactor's next turn. Returns whether it was stored; never throws. */
export async function writeMapCarry(combat, reactor, increments, moduleId) {
  try {
    await reactor.actor.setFlag(moduleId, MAP_CARRY_FLAG, { combatId: combat.id, round: combat.round, turn: combat.turn, increments });
    return true;
  } catch (err) {
    console.error(`${moduleId} | #1898: storing the carried multiple attack penalty failed:`, err?.message ?? err);
    return false;
  }
}

/**
 * The reaction itself. `spec` is the entry's `{ maxFeet, maxStrikes, carryMap }`; `opponents` the creatures it may
 * Strike (the triggering creature first). Deps (dungeon-combat.mjs builds them from the scene):
 *   speedFeet() -> land Speed in feet
 *   gridDistanceFt
 *   strikeableActions() -> the ready melee Strikes (none: nothing is done)
 *   startReaches(opponent) -> true when `opponent` is in reach of a Strike from where the reactor stands
 *   planRoute(posture, squares) -> { start, steps } | null   ("retreat" away from the triggering creature, "approach" toward it)
 *   canStrikeFrom(cell, opponent) -> action | null
 *   walk(from, steps) -> { disrupted, cell }
 *   strike(opponent, action) -> outcome          (at the normal multiple attack penalty)
 *   isDown() -> boolean
 *   markUsed() -> Promise                         (spends the reaction)
 *   writeCarry(increments) -> Promise<boolean>
 * The reaction is spent only when a Strike can really be made somewhere on the route: with the triggering creature
 * in reach at the start the reactor Strikes first and Strides away; otherwise it Strides toward it. Returns
 * `{ performed, reason?, attacks, moveStatus, carried, note }`.
 */
export async function runStrideStrikeReaction({ spec, opponents }, deps) {
  const speedFt = deps.speedFeet();
  const squares = Math.floor(Math.min(spec.maxFeet ?? 0, Number.isFinite(speedFt) ? speedFt : 0) / (deps.gridDistanceFt || 5));
  if (!(squares > 0)) return { performed: false, reason: "no-speed" };
  if (!deps.strikeableActions().length) return { performed: false, reason: "no-ready-strike" };
  const posture = opponents.length && deps.startReaches(opponents[0]) ? "retreat" : "approach";
  const route = deps.planRoute(posture, squares);
  if (!route) return { performed: false, reason: "no-route" };
  const points = [route.start, ...route.steps];
  const feasible = points.some((cell) => opponents.some((o) => !o.isDefeated && deps.canStrikeFrom(cell, o)));
  if (!feasible) return { performed: false, reason: "out-of-reach" };
  await deps.markUsed();
  const run = await runMoveStrikes(
    { steps: route.steps, start: route.start, opponents, maxStrikes: spec.maxStrikes ?? 1 },
    { canStrikeFrom: deps.canStrikeFrom, walk: deps.walk, strike: (opponent, action) => deps.strike(opponent, action), isDown: deps.isDown },
  );
  let carried = null;
  let note = null;
  if (spec.carryMap && run.attacks > 0) {
    carried = await deps.writeCarry(run.attacks);
    if (!carried) note = "The extra multiple attack penalty on its next turn could not be carried; apply it by hand.";
  }
  return { performed: true, attacks: run.attacks, moveStatus: run.moveStatus, strikeRecords: run.strikeRecords, carried, note };
}
