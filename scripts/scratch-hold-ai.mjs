import { isRealPlayScene } from "./scratch-rewards.mjs";

// #3082: a scene flagged `holdAi` stops AI-controlled turns from deciding by themselves, so a verifier reads
// `getPendingAgentTurn` and applies a chosen candidate with `applyAgentDecision`. Clearing the flag resumes the held turn
// (handleHoldCleared). The flag is read from the combat's own scene. It stands alone (no `noRewards` needed), but the setter
// (`module.api.startCombat`'s `opts.holdAi`) THROWS on a real-play scene before any combat is created, the same refusal as
// #3076's markNoRewards (dispatcher ruling). Held means the AI combatants' own turns only: reactions and automatic rolls run.

const MODULE_ID = "pf2e-dungeon-crawl";
export const HOLD_AI_FLAG = "holdAi";
/** Combat flag: the once-per-combat GM whisper has been posted. */
export const HOLD_AI_NOTED_FLAG = "holdAiNoted";
/** The agent phase recorded for a held turn (combat-primitives AGENT_PHASES). */
export const HELD_PHASE = "held";

const readFlag = (scene, key) => scene?.getFlag?.(MODULE_ID, key) ?? scene?.flags?.[MODULE_ID]?.[key];

/** True only for `holdAi === true` on the combat's scene. Never throws; false for a null combat or a combat on no scene. */
export function aiTurnsHeld(combat) {
  return readFlag(combat?.scene, HOLD_AI_FLAG) === true;
}

/** Flags the scene `holdAi`; throws (and sets nothing) for a real-play scene or no scene. */
export async function markHoldAi(scene) {
  if (!scene) throw new Error("holdAi: no scene to mark");
  if (isRealPlayScene(scene)) {
    throw new Error(`holdAi: scene "${scene.name ?? scene.id}" is a real-play scene (encounter scene or dungeon run); refusing to mark it, no combat started`);
  }
  await scene.setFlag(MODULE_ID, HOLD_AI_FLAG, true);
}

/** Posts the GM whisper once per combat (Combat flag `holdAiNoted`); true when it posted. Never throws. */
export async function noteHeldOnce(combat, { whisper }) {
  if (combat?.getFlag?.(MODULE_ID, HOLD_AI_NOTED_FLAG)) return false;
  try {
    await combat.setFlag(MODULE_ID, HOLD_AI_NOTED_FLAG, true);
    await whisper(globalThis.game.i18n.localize("PF2EDC.Dungeon.HoldAiNote"));
  } catch (err) {
    console.error(`${MODULE_ID} | #3082: the holdAi note failed:`, err?.message);
  }
  return true;
}

/** The runAgentDecisionLoop gate: on a held combat records phase `held`, posts the note once and returns true (the caller returns). */
export async function holdAgentTurn(combat, combatant, { noteAgentPhase, whisper }) {
  if (!aiTurnsHeld(combat)) return false;
  noteAgentPhase(combat, combatant.id, HELD_PHASE);
  await noteHeldOnce(combat, { whisper });
  return true;
}

export async function handleHoldCleared() { return false; }
