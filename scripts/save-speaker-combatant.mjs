/**
 * #3135 (refs #1031), #3154: the combatant a chat message's `speaker` belongs to.
 * pf2e names the roller's token with `actor.getActiveTokens(true, true)`
 * (linked tokens only), so a roll on the actor of an unlinked token, or a
 * base-actor roll from a script, carries `speaker.actor` and no
 * `speaker.token`. With a token the token decides (an unknown token matches
 * nothing); with none the actor id decides, and only when exactly one
 * combatant across the combats holds that actor (two tokens of one actor
 * cannot be told apart, so nothing is guessed).
 * #3186: `findSceneTokenForSpeaker` is the same rule over a scene's tokens, for hazard reactions that fire outside combat.
 */
import { combatantForTokenId } from "./troop-combatants.mjs"; // #3495

/** The `{ combat, combatant }` whose token id is `tokenId` among `combats`, or null. */
function findInCombatsByToken(tokenId, combats) {
  for (const combat of combats) {
    const combatant = combatantForTokenId(combat, tokenId); // #3495
    if (combatant) return { combat, combatant };
  }
  return null;
}

/**
 * Returns `{ combat, combatant }` or null. `combats` defaults to every combat in the
 * world; `byToken(tokenId)` (default: a search of `combats`) lets a handler keep an
 * injected token lookup.
 */
export function findCombatantForSpeaker(speaker, combats = globalThis.game?.combats?.contents ?? [], byToken = null) {
  const list = Array.from(combats ?? []);
  if (speaker?.token) return byToken ? byToken(speaker.token) : findInCombatsByToken(speaker.token, list);
  const actorId = speaker?.actor;
  if (!actorId) return null;
  const hits = [];
  for (const combat of list) {
    for (const combatant of Array.from(combat?.combatants ?? [])) {
      if (combatant.actor?.id === actorId) hits.push({ combat, combatant });
    }
  }
  return hits.length === 1 ? hits[0] : null;
}

/**
 * #3154: `findCombatantForSpeaker` limited to the module's own combats on the message's
 * scene (a message with no `speaker.scene` matches nothing). `isModuleCombat(combat)` is
 * the caller's own predicate. Returns `{ combat, combatant }` or null.
 */
export function findSceneCombatantForSpeaker(message, isModuleCombat, combats = globalThis.game?.combats?.contents ?? []) {
  const sceneId = message?.speaker?.scene;
  if (!sceneId) return null;
  const scoped = Array.from(combats ?? []).filter((c) => c.scene?.id === sceneId && isModuleCombat(c));
  return findCombatantForSpeaker(message.speaker, scoped);
}

/**
 * #3186: the token of `scene` that `message.speaker` belongs to, for a hazard reaction (which also fires outside
 * combat, so no combatant is needed). A `speaker.token` decides on its own (a stale id matches nothing, no fallback to
 * the actor). Otherwise the scene tokens whose actor id is `speaker.actor`: one is used; several (unlinked tokens of one
 * base actor) are narrowed by the caller's optional `triggers(token)`, and one survivor is used. More than one survivor
 * is returned as `ambiguous` (nothing is guessed); none left is `{ token: null, ambiguous: [] }`.
 * Returns `{ token, ambiguous }`.
 */
export function findSceneTokenForSpeaker(message, scene, { triggers } = {}) {
  const none = { token: null, ambiguous: [] };
  const speaker = message?.speaker;
  if (!scene?.tokens || !speaker) return none;
  if (speaker.token) {
    const token = scene.tokens.get?.(speaker.token) ?? null;
    return { token, ambiguous: [] };
  }
  const actorId = speaker.actor;
  if (!actorId) return none;
  const matches = Array.from(scene.tokens).filter((t) => (t.actor?.id ?? t.actorId) === actorId);
  if (matches.length === 1) return { token: matches[0], ambiguous: [] };
  if (!matches.length) return none;
  const narrowed = typeof triggers === "function" ? matches.filter((t) => triggers(t)) : matches;
  if (narrowed.length === 1) return { token: narrowed[0], ambiguous: [] };
  return { token: null, ambiguous: narrowed.length > 1 ? narrowed : [] };
}
