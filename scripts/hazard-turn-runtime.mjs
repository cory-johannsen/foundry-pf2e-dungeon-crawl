import { hazardTurn } from "./hazard-turn.mjs";
import { triggerTrap } from "./trap-combat.mjs";
import { isGmLessCombat, whisperGmContent, postPublicChat } from "./combat-primitives.mjs";

// #2664: the dispatcher's one call-through for a hazard combatant's turn (dungeon-combat.mjs stays a call-through, #2388).
/** Plays `combatant`'s turn: a reviewed routine runs and ends the turn, otherwise a GM card and the GM ends it (offline play ends it). */
export function playHazardTurn(combat, combatant, deps = {}) {
  return hazardTurn(combat, combatant, {
    trigger: triggerTrap,
    whisper: whisperGmContent,
    post: postPublicChat,
    gmActive: () => !isGmLessCombat(combat),
    endTurn: () => combat.nextTurn(),
    ...deps,
  });
}
