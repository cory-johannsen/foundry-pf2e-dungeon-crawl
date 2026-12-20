import { findCombatantByTokenId } from "./combat-primitives.mjs";

/**
 * #3135 (refs #1031): the combatant a `saving-throw` chat message belongs to.
 * pf2e names the roller's token with `actor.getActiveTokens(true, true)`
 * (linked tokens only), so a save rolled on the actor of an unlinked token
 * carries `speaker.actor` and no `speaker.token`. With a token the token
 * decides (an unknown token matches nothing); with none the actor id decides,
 * and only when exactly one combatant across the combats holds that actor
 * (two tokens of one actor cannot be told apart, so nothing is guessed).
 * Returns `{ combat, combatant }` or null.
 */
export function findCombatantForSpeaker(speaker, combats = globalThis.game?.combats?.contents ?? []) {
  if (speaker?.token) return findCombatantByTokenId(speaker.token);
  const actorId = speaker?.actor;
  if (!actorId) return null;
  const hits = [];
  for (const combat of combats) {
    for (const combatant of Array.from(combat?.combatants ?? [])) {
      if (combatant.actor?.id === actorId) hits.push({ combat, combatant });
    }
  }
  return hits.length === 1 ? hits[0] : null;
}
