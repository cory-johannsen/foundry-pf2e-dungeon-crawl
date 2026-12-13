/**
 * #2591: the Foundry side of Remorseless Lash (remorseless-lash.mjs holds the rules): the createChatMessage hook body and the turn-change
 * sweep, each with the real lookups injected. Imports the combat leaf modules, never dungeon-combat.mjs.
 */
import { handleStrikeForRemorselessLash, recordRemorselessLash, sweepRemorselessLash } from "./remorseless-lash.mjs";
import { isActiveGmClient, findCombatantByTokenId, tokenIdFromUuid, combatantById, whisperGmContent } from "./combat-primitives.mjs";
import { areHostile } from "./force-hostility.mjs";

const whisper = async (text) => {
  const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
  await whisperGmContent(`<p><strong>Remorseless Lash:</strong> ${esc(text)}</p>`);
};

/** createChatMessage: a melee hit on a Frightened enemy by a Lash user records the floor. Active GM only; never throws. */
export function onLashStrikeMessage(message) {
  return handleStrikeForRemorselessLash(message, {
    isActiveGm: isActiveGmClient,
    findCombatant: findCombatantByTokenId,
    tokenIdOf: tokenIdFromUuid,
    areHostile,
    record: (combat, lash, target) => recordRemorselessLash(combat, lash, target, { whisper }),
    driftNote: whisper,
  });
}

/** updateCombat (turn change): ends the floors whose Lash user's next turn has begun. Active GM only; never throws. */
export function sweepLashFloors(combat) {
  return sweepRemorselessLash(combat, { isActiveGm: isActiveGmClient, whisper, combatantById });
}
