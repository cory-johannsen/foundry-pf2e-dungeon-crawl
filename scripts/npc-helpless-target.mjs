// #2944: the "helpless victim in reach" predicate behind the drain family (drainCandidates) and the
// Requirements gate (npcSelfRequirementHolds' `helplessTargetInReach`). Pure: the condition reader, the
// footprint-aware distance and the opponent list are injected, so this imports nothing from the combat core (only the
// leaf `willing-signal.mjs`, #3244).
import { isWilling } from "./willing-signal.mjs";

/** The conditions that make a creature a legal victim: Grabbed, Paralyzed, Restrained or Unconscious. A
 *  "willing" creature (the text's last alternative) is the GM-set flag read by `isWilling` (#3244), not a condition. */
export const HELPLESS_CONDITIONS = Object.freeze(["grabbed", "paralyzed", "restrained", "unconscious"]);

/** True when `actor` has any helpless condition, or is willing (#3244: every caller's text reads "Grabbed, Paralyzed,
 *  Restrained, Unconscious, or willing"). `hasCondition(actor, slug)` is injected; a missing actor is false. */
export function isHelplessTarget(actor, hasCondition) {
  if (!actor) return false;
  return HELPLESS_CONDITIONS.some((slug) => hasCondition(actor, slug)) || isWilling(actor);
}

/**
 * The combatants of `pool` (the caller's opponents) that are helpless and within `reachFeet` of `user`, in pool
 * order. Drops actor-less and defeated combatants. `distanceFeet(userToken, targetToken)` is footprint aware.
 */
export function helplessTargetsInReach(user, pool, { hasCondition, distanceFeet, reachFeet }) {
  return Array.from(pool ?? []).filter(
    (c) => c?.actor && !c.isDefeated && isHelplessTarget(c.actor, hasCondition) && distanceFeet(user.token, c.token) <= reachFeet,
  );
}

/**
 * The Requirements-gate answer for combatant `combatantId` of `combat`: is a helpless opponent in reach? False
 * with no combat, no combatant or no token; never throws. deps: { combatantById, combatantOpponents,
 * hasCondition, distanceFeet(tokenA, tokenB, gridSize, gridDistanceFt), reachOf(actor) }.
 */
export function helplessInReachOfCombatant(combat, combatantId, deps) {
  try {
    const me = combat && combatantId ? deps.combatantById(combat, combatantId) : null;
    if (!me?.token) return false;
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    return (
      helplessTargetsInReach(me, deps.combatantOpponents(combat, me), {
        hasCondition: deps.hasCondition,
        distanceFeet: (a, b) => deps.distanceFeet(a, b, gridSize, gridDistanceFt),
        reachFeet: deps.reachOf(me.actor),
      }).length > 0
    );
  } catch {
    return false;
  }
}
