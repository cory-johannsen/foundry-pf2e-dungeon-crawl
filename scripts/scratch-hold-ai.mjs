import { isRealPlayScene } from "./scratch-rewards.mjs";
import { withLiftedVocabularyCaps } from "./vocabulary-caps.mjs";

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

/** The seven vocabulary lists of a pending turn, in the order the candidates stage reads them. */
export const VOCABULARY_LISTS = ["maneuverVocabulary", "featVocabulary", "npcAbilityVocabulary", "npcMoveVocabulary", "npcStrikeVocabulary", "npcSelfVocabulary", "npcSummonVocabulary"];

/**
 * The picks a model would return if it chose every vocabulary entry: one `{ type, slug, targetId }` per (type, slug, targetId),
 * the grain `vocabularyKeys` and the candidate builders match at (a missing targetId is null, as the model returns it).
 */
export function picksForEveryEntry(pending) {
  const seen = new Set();
  const picks = [];
  for (const list of VOCABULARY_LISTS) {
    for (const v of Array.isArray(pending?.[list]) ? pending[list] : []) {
      if (!v || typeof v !== "object" || !v.slug) continue;
      const pick = { type: v.type, slug: v.slug, targetId: v.targetId ?? null };
      const key = `${pick.type}\u0000${pick.slug}\u0000${pick.targetId ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      picks.push(pick);
    }
  }
  return picks;
}

/**
 * #3082: `getPendingAgentTurn` on a held combat. The candidates stage never runs under holdAi, so without this only the basic
 * candidates exist. Builds the turn with the vocabulary caps lifted and, when the turn has no picks yet or a vocabulary key is
 * new since the stored `offeredKeys` (the #2332 re-ask rule), stores picks = every entry through `setAgentTurnState` exactly as
 * the stage does (`maneuverPicks`, `offeredKeys`) and builds the turn again so its candidates show them. Never calls the agent
 * service or arms a timer. An unheld combat just runs `build()`. Never throws on its own account (a failed store returns the
 * turn as built).
 */
export async function buildHeldPendingTurn(combat, build, { getAgentTurnState, setAgentTurnState, vocabularyKeys }) {
  if (!aiTurnsHeld(combat)) return build();
  return withLiftedVocabularyCaps(true, async () => {
    const pending = await build();
    if (!pending) return pending;
    try {
      const keys = vocabularyKeys(VOCABULARY_LISTS.map((list) => pending[list]));
      if (!keys.length) return pending;
      const turnState = getAgentTurnState(combat, pending.combatantId);
      const unseen = Array.isArray(turnState.offeredKeys) && keys.some((k) => !turnState.offeredKeys.includes(k));
      if (turnState.maneuverPicks !== null && !unseen) return pending;
      await setAgentTurnState(combat, pending.combatantId, {
        ...turnState,
        maneuverPicks: picksForEveryEntry(pending),
        offeredKeys: [...new Set([...(turnState.offeredKeys ?? []), ...keys])],
      });
    } catch (err) {
      console.error(`${MODULE_ID} | #3082: exposing the held turn's vocabulary failed:`, err?.message);
      return pending;
    }
    return build();
  });
}

const activeGm = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM ?? false; // as combat-primitives isActiveGmClient

/** Foundry 14's `_del` operator (what `unsetFlag` sends): a `ForcedDeletion` instance (read live: no own properties, truthy), or
 * its serialised form `{"__$OPERATOR$__": "ForcedDeletion"}`. */
function isDeletion(v) {
  if (!v || typeof v !== "object") return false;
  const Del = globalThis.foundry?.data?.operators?.ForcedDeletion;
  return (typeof Del === "function" && v instanceof Del) || v["__$OPERATOR$__"] === "ForcedDeletion";
}

/** True when an `updateScene` change removes `holdAi` or sets it falsy: `flags[MODULE_ID].holdAi` false/null or a deletion
 * operator (`unsetFlag`), the legacy `"-=holdAi"` key, or the whole module namespace deleted (operator or `"-=pf2e-dungeon-crawl"`). */
function clearsHold(changes) {
  const f = changes?.flags;
  if (!f || typeof f !== "object") return false;
  if (`-=${MODULE_ID}` in f) return true;
  const mine = f[MODULE_ID];
  if (isDeletion(mine)) return true;
  return !!mine && typeof mine === "object" && ((HOLD_AI_FLAG in mine && (!mine[HOLD_AI_FLAG] || isDeletion(mine[HOLD_AI_FLAG]))) || `-=${HOLD_AI_FLAG}` in mine);
}

/**
 * `updateScene` handler: the hold was cleared, so restart each held AI turn on this scene once through `resume(combat, combatant)`
 * (the same calls the turn start makes). Only the current combatant, only when AI-controlled, undefeated and not a minion; only
 * on the active GM client; a write that keeps the hold does nothing. Returns whether anything was resumed. Never throws.
 */
export async function handleHoldCleared(scene, changes, { combats, isGm = activeGm, resume } = {}) {
  try {
    if (!scene || !clearsHold(changes) || !isGm() || readFlag(scene, HOLD_AI_FLAG) === true) return false;
    let resumed = false;
    for (const combat of Array.from(combats ?? globalThis.game?.combats ?? [])) {
      if (!combat?.scene || combat.scene.id !== scene.id) continue;
      const cb = combat.combatant;
      if (!cb || cb.getFlag?.(MODULE_ID, "agentControlled") !== true || cb.isDefeated || cb.getFlag?.(MODULE_ID, "minionOf")) continue;
      await resume(combat, cb);
      resumed = true;
    }
    return resumed;
  } catch (err) {
    console.error(`${MODULE_ID} | #3082: resuming after the holdAi flag cleared failed:`, err?.message);
    return false;
  }
}
