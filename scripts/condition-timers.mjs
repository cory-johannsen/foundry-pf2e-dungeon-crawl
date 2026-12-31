/**
 * #984: scheduled removal of a condition at a turn boundary, for the prose
 * table's `applyCondition` durations "untilStartOfNextTurn" and
 * "untilEndOfNextTurn". PF2e condition items carry no duration of their own,
 * and a removal store already exists (#911/#915: the `npcAbilityExpiry`
 * combat flag, swept by sweepExpiredNpcAbilityConditions on every turn change
 * and settled at combat end). This file only turns "until the start/end of
 * the actor's next turn" into that store's entry shape; recording and the
 * sweep stay with dungeon-combat.mjs, injected so this file has no import
 * cycle with it.
 */

import { segmentStamp } from "./troop-area-fanout.mjs"; // #4431

export const CONDITION_TIMER_UNTIL = Object.freeze(["startOfNextTurn", "endOfNextTurn"]);

/**
 * The `npcAbilityExpiry` entry removing `slug` from `combatant`'s actor at the
 * start (round + 1, same turn slot) or end (after its slot comes round again)
 * of its own next turn. Pure.
 */
export function buildConditionRemovalEntry(combat, combatant, slug, until, { endOfNextTurn, source = null }) {
  if (!CONDITION_TIMER_UNTIL.includes(until)) throw new Error(`unknown condition timer ${until}`);
  const untilRoundTurn =
    until === "startOfNextTurn"
      ? { round: (combat.round ?? 0) + 1, turn: combat.turn ?? 0 }
      : endOfNextTurn(combat, combatant.id);
  return {
    targetId: combatant.id,
    conditionSlug: slug,
    expiry: { untilRoundTurn },
    expiresAtWorldTime: null,
    source,
    ...segmentStamp(combatant), // #4431: a troop segment view's condition is on that segment's own actor
  };
}

/**
 * Schedules the removal. `deps`: `record(combat, entry)` appends to the shared
 * store, `endOfNextTurn(combat, combatantId)` gives the (round, turn) after
 * the combatant's next turn. Returns the entry recorded.
 */
export async function scheduleConditionRemoval(combat, combatant, slug, { until, source = null }, deps) {
  const entry = buildConditionRemovalEntry(combat, combatant, slug, until, { endOfNextTurn: deps.endOfNextTurn, source });
  await deps.record(combat, entry);
  return entry;
}
