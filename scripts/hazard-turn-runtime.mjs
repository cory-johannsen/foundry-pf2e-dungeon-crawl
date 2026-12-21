import { hazardTurn } from "./hazard-turn.mjs";
import { triggerTrap } from "./trap-combat.mjs";
import { isGmLessCombat, whisperGmContent, postPublicChat } from "./combat-primitives.mjs";

// #2664: the dispatcher's one call-through for a hazard combatant's turn (dungeon-combat.mjs stays a call-through, #2388).
// #3251: a routine step with its own save needs the combat core's save roller, degree applier and damage applier. This file cannot
// import dungeon-combat.mjs (it is imported by it), so module.mjs hands them over once at load with `setHazardSaveCore`.
let saveCore = null;
/** `{ rollSave, applyDegree, applyBasicSaveDamage, getImmunityUntil }` from the combat core (module.mjs); null clears it. */
export function setHazardSaveCore(core) {
  saveCore = core ?? null;
}

/** Plays `combatant`'s turn: a reviewed routine runs and ends the turn, otherwise a GM card and the GM ends it (offline play ends it). */
export function playHazardTurn(combat, combatant, deps = {}) {
  return hazardTurn(combat, combatant, {
    trigger: triggerTrap,
    whisper: whisperGmContent,
    post: postPublicChat,
    gmActive: () => !isGmLessCombat(combat),
    endTurn: () => combat.nextTurn(),
    saveCore,
    ...deps,
  });
}
