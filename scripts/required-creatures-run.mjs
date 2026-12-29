/**
 * #4147: turns the Start form's required-enemies list into the run-state fields the room builder reads. Pure (no
 * Foundry globals): `startDungeonRun` calls it once, after the layout is chosen (createRun's own rooms, seed and ranks
 * are discarded, so only then are the final combat rooms and their ranks known), stores the result on the run state
 * and shows the notices. The stored plan is what makes a build retry or combat recovery place the same creatures.
 */
import { normalizePins } from "./encounter-pins.mjs";
import { planRequiredCreatures } from "./required-creatures.mjs";
import { xpBudget, xpCeilingTierForDepth } from "./encounter-roster.mjs";
import { depthBiasFor, applyDifficultyShift } from "./dungeon-deck.mjs";

/**
 * @returns {{ fields: { requiredByRoom?: object, requiredRemainder?: object[] }, notices: { kind: "noCombatRoom" | "leftover", count?: number }[] }}
 *   `fields` is empty when the GM listed nothing, so a run without required enemies keeps today's state shape.
 */
export function planRunRequiredCreatures({ requiredCreatures, rooms, layoutPositionByRoomId, maxRank, difficulty, seed, partyLevel, partySize, levels = null }) {
  const pins = normalizePins(requiredCreatures);
  if (!pins.length) return { fields: {}, notices: [] };
  const rankOf = (room) => layoutPositionByRoomId?.[room.id]?.rank ?? 0;
  const list = Object.values(rooms ?? {}).map((r) => ({ id: r.id, kind: r.kind, isGoal: r.isGoal === true, rank: rankOf(r) }));
  // The generator's own cap for the room: xpBudget(xpCeilingTierForDepth(effectiveRoomBias(...)), partySize).
  const caps = (room) => xpBudget(xpCeilingTierForDepth(applyDifficultyShift(depthBiasFor({ rank: room.rank, maxRank, isGoal: room.isGoal }), difficulty)), partySize);
  const plan = planRequiredCreatures({ pins, rooms: list, partyLevel, partySize, difficulty, seed, caps });
  const notices = [];
  if (plan.warnings.some((w) => w.kind === "noCombatRoom")) notices.push({ kind: "noCombatRoom" });
  const lastLevel = !levels || (levels.levelIndex ?? 0) >= (levels.levelCount ?? 1) - 1;
  if (lastLevel && plan.remainder.length) notices.push({ kind: "leftover", count: plan.remainder.reduce((n, p) => n + p.count, 0) });
  return { fields: { requiredByRoom: plan.byRoom, requiredRemainder: plan.remainder }, notices };
}

/**
 * #4182: the scratch hook's `combatRooms: 0`: a copy of `rooms` with every combat room (the goal too) turned into a narrative one, so a run
 * has ZERO combat rooms and the NoCombatRoom notice can be seen. Pure; the input is not changed. Only a scratch run ever calls it.
 */
export function withoutCombatRooms(rooms) {
  return Object.fromEntries(Object.entries(rooms ?? {}).map(([id, r]) => [id, r?.kind === "combat" ? { ...r, kind: "narrative", setpieceId: null } : r]));
}
