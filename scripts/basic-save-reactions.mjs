// #4318: the offer rule of applyBasicSaveDamage, a pure leaf (no imports).

/**
 * #4318: whether a basic-save damage application offers the damaged creature's damage reactions: not opted out, `attacker` a creature combatant (not a hazard) in a combat, `target`
 * one of its opponents there, and `target` damaged through its own actor (a troop segment is not). Pure: the collaborators come in as arguments.
 */
export function offersBasicSaveReactions({ attacker, target, reactions = true, combatantOpponents: opponentsOf, damageActorOf: damageActor, isHazardCombatant: isHazard }) {
  if (reactions === false || !attacker?.combat || !target) return false;
  if (isHazard?.(attacker) || attacker === target || attacker.id === target.id) return false;
  if (damageActor(target) !== target.actor) return false;
  try {
    return opponentsOf(attacker.combat, attacker, { includeDyingDefeated: true }).some((c) => c.id === target.id);
  } catch {
    return false; // a combat that cannot say who the opponents are keeps the plain call
  }
}
