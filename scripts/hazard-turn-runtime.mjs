import { hazardTurn, isHazardCombatant, routineFor } from "./hazard-turn.mjs";
import { applyLavaTurnStart } from "./hazard-routine-room.mjs"; // #3448
import { triggerHazardStrike } from "./hazard-action-trigger.mjs"; // #3446: triggerTrap, then the dart's affliction
import { rollDirectionRoll, teleportToken } from "./hazard-routine-move.mjs"; // #3447
import { rollD6Roll } from "./hazard-routine-cast.mjs"; // #3449
import { isGmLessCombat, whisperGmContent, postPublicChat } from "./combat-primitives.mjs";

// #2664: the dispatcher's one call-through for a hazard combatant's turn (dungeon-combat.mjs stays a call-through, #2388).
// #3251: a routine step with its own save needs the combat core's save roller, degree applier and damage applier. This file cannot
// import dungeon-combat.mjs (it is imported by it), so module.mjs hands them over once at load with `setHazardSaveCore`.
let saveCore = null;
/** `{ rollSave, applyDegree, applyBasicSaveDamage, getImmunityUntil }` from the combat core (module.mjs); null clears it. */
export function setHazardSaveCore(core) {
  saveCore = core ?? null;
}

/** #3452: the wired save core (null before module.mjs hands it over), for the hazard reactions that run a routine step (Lockdown Protocol's eruption). */
export const getHazardSaveCore = () => saveCore;

// #3449: a castSpell step's spell resolvers, set once from module.mjs the same way (dungeon-combat.mjs cannot be imported from here).
let castCore = null;
/** `{ castAreaSpellAndApplySaves, spellDegreeCore }` from the combat core (module.mjs; #3685: spellDegreeCore is dungeon-combat.mjs SPELL_DEGREE_CORE); null clears it. */
export function setHazardCastCore(core) {
  castCore = core ?? null;
}

/** Plays `combatant`'s turn: a reviewed routine runs and ends the turn, otherwise a GM card and the GM ends it (offline play ends it). */
export function playHazardTurn(combat, combatant, deps = {}) {
  return hazardTurn(combat, combatant, {
    trigger: (hazardActor, target, d) => triggerHazardStrike(hazardActor, target, d),
    whisper: whisperGmContent,
    post: postPublicChat,
    gmActive: () => !isGmLessCombat(combat),
    endTurn: () => combat.nextTurn(),
    saveCore,
    castCore, // #3449: the spell resolvers of a castSpell step
    rollD6: rollD6Roll, // #3449: the 1d6 of the Wheel of Misery
    spellDegreeCore: castCore?.spellDegreeCore, // #3685: casts a condition spell and applies its reviewed degree row
    rollDirection: rollDirectionRoll, // #3447: the 1d4 of a random-direction move step
    moveToken: teleportToken, // #3447: a scripted placement (placeToken, #3820), never a wall-constrained update
    ...deps,
  });
}

/**
 * #3448: a creature that starts its turn in a Lava Flume Tube's lava takes 8d6 fire and is Immobilized. module.mjs calls this from its
 * `pf2e.startTurn` hook (active GM client only; dungeon-combat.mjs is not touched, #2388). Applies the reviewed row's lava rooms of the creature's
 * combat through the wired save core's damage applier; resolves to the number of creatures hit. Never throws.
 */
export async function playHazardLavaTurnStart(combatant, deps = {}) {
  try {
    const combat = combatant?.combat;
    if (!combat || !combatant.token || combatant.isDefeated || isHazardCombatant(combatant) || typeof saveCore?.applyBasicSaveDamage !== "function") return 0;
    let n = 0;
    for (const hazard of Array.from(combat.combatants?.contents ?? combat.combatants ?? []).filter(isHazardCombatant)) {
      if (routineFor(hazard.actor, deps.table)?.room?.kind === "lava") n += await applyLavaTurnStart(combat, combatant, hazard, { applyBasicSaveDamage: saveCore.applyBasicSaveDamage, post: postPublicChat, ...deps });
    }
    return n;
  } catch (err) {
    console.warn("pf2e-dungeon-crawl | #3448: the lava turn start failed:", err?.message ?? err);
    return 0;
  }
}
