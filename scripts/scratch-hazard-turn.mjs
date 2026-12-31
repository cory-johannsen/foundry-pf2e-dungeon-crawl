/**
 * #3458: TEST/VERIFICATION entry point (`module.api.runHazardTurn`): plays one hazard combatant's turn on a scratch combat held by `holdAi`,
 * so the ops-verifier can check hazard routines (#3446-#3452) live. It runs the production `playHazardTurn` unchanged; nothing in real play
 * calls this file. The guards run first and a refusal throws before anything is read or written: GM only, the combat's scene flagged `holdAi`,
 * not a real-play scene, the chosen combatant a hazard combatant, and no other call in flight. Returns plain JSON for the REST relay.
 */
import { aiTurnsHeld } from "./scratch-hold-ai.mjs";
import { isRealPlayScene, REAL_PLAY_SCENE_FLAGS } from "./scratch-rewards.mjs";
import { isScratchScene } from "./scratch-dungeon.mjs";
import { playHazardTurn } from "./hazard-turn-runtime.mjs";
import { isHazardCombatant, HAZARD_COMBATANT_FLAG, routineFor, routineTargets } from "./hazard-turn.mjs";

const activeGm = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM ?? false; // as scratch-hold-ai.mjs / combat-primitives isActiveGmClient

let inFlight = false;

const listOf = (c) => Array.from(c?.contents ?? c ?? []);

const MODULE_ID = "pf2e-dungeon-crawl";

/**
 * #3458: a scratch scene that may carry the built-room tile an AREA hazard routine needs (#3251 finds the hall from it): the scene is
 * flagged `holdAi` AND its name starts with "zz" (case-insensitive), and its ONLY real-play marker is a `dungeonRoomBuilt` tile. An
 * `encounterScene` flag, a `dungeonRuns` entry or a `dungeonSlot` token still make it real play. Runner only; isRealPlayScene is unchanged for
 * markHoldAi / markNoRewards.
 */
export function isScratchHallScene(scene) {
  if (!scene || !aiTurnsHeld({ scene })) return false;
  if (!/^zz/i.test(typeof scene.name === "string" ? scene.name : "")) return false;
  return !isRealPlayScene(scene, { ignoreRoomTiles: true });
}

/** #4284: a scratch dungeon scene (`isScratchScene`) that carries no encounter-scene flag; its dungeonRuns entry, room tiles and slot tokens are its own build, not real play. */
const isScratchDungeonScene = (scene) => isScratchScene(scene) && !REAL_PLAY_SCENE_FLAGS.some((k) => (scene?.getFlag?.("pf2e-dungeon-crawl", k) ?? scene?.flags?.["pf2e-dungeon-crawl"]?.[k]) != null);

/** A hazard-type actor's combatant, flagged or not (the harness's startCombat does not set `hazardCombatant`; joinHazard does). */
const isHazardActorCombatant = (c) => isHazardCombatant(c) || c?.actor?.type === "hazard";

/**
 * #4192: the held-combat guard both the hazard runner and the held-turn read share. Throws ("holdAi: ... refusing to <verb>, nothing run") unless the combat's scene is flagged `holdAi`
 * and is not real play (a `dungeonRoomBuilt` tile alone is allowed on a held `zz` scene, #3458). `requireZz` (the read) also refuses a scene not named "zz..." even with no real-play marker.
 * A scratch DUNGEON scene (`isScratchScene`, #4284) is accepted too. Touches nothing.
 */
export function assertScratchHeldCombat(combat, verb = "run a hazard turn", { requireZz = false } = {}) {
  assertScratchHeldScene(combat?.scene, verb, { requireZz });
}

/** #4316: the same guard for a bare scene (the disable-hazard hook has no combat). Same refusals and messages as assertScratchHeldCombat. */
export function assertScratchHeldScene(scene, verb = "run a hazard turn", { requireZz = false } = {}) {
  const where = `scene "${scene?.name ?? scene?.id ?? "?"}"`;
  if (!aiTurnsHeld({ scene })) throw new Error(`holdAi: ${where} is not flagged holdAi; refusing to ${verb}, nothing run`);
  if (isRealPlayScene(scene) && !isScratchHallScene(scene) && !isScratchDungeonScene(scene)) {
    throw new Error(`holdAi: ${where} is a real-play scene (encounter scene or dungeon run, or a room tile on a scene not named "zz..." and flagged holdAi); refusing to ${verb}, nothing run`);
  }
  if (requireZz && !/^zz/i.test(String(scene?.name ?? ""))) throw new Error(`holdAi: ${where} is not named "zz..."; refusing to ${verb}, nothing run`);
}

/**
 * #4380: true only for a verifier's flagged scratch clone that plays as a player character on a held `zz` scene: the scene passes `assertScratchHeldScene` with `requireZz`; the actor is
 * named "zz...", carries a non-empty string `zzScratch` flag, is not a `party` actor and not in `partyMemberIds`; and a token of this scene belongs to it (a clone is never recorded in
 * `scratch.actorIds`, so the token is the proof it was placed on THIS scratch scene). Every other character, Party member, player-owned actor and non-scratch scene stays refused by the
 * callers. Never throws; touches nothing.
 */
export function isScratchPlayerActor(actor, scene, { partyMemberIds = [] } = {}) {
  try {
    if (!actor || !scene) return false;
    assertScratchHeldScene(scene, "play a scratch player", { requireZz: true });
    if (!String(actor.name ?? "").startsWith("zz") || actor.type === "party") return false;
    const flag = actor.getFlag?.(MODULE_ID, "zzScratch") ?? actor.flags?.[MODULE_ID]?.zzScratch;
    if (typeof flag !== "string" || flag === "") return false;
    if (!actor.id || Array.from(partyMemberIds ?? []).includes(actor.id)) return false;
    return listOf(scene.tokens).some((t) => t?.actorId === actor.id);
  } catch {
    return false;
  }
}

/** Throws ("holdAi: ... refusing ...") unless `combat` is a held scratch combat and `combatant` a hazard combatant on it. Touches nothing. */
export function assertScratchHazardTurn(combat, combatant) {
  assertScratchHeldCombat(combat, "run a hazard turn");
  if (!combatant || !isHazardActorCombatant(combatant)) throw new Error(`holdAi: ${combatant?.name ?? "the current combatant"} is not a hazard combatant; refusing to run a hazard turn, nothing run`);
}

const messageIdsNow = () => listOf(globalThis.game?.messages).map((m) => m.id);

/**
 * `{ ok, ran, reason, row, steps, hazard: { name, hp, id }, targets: [{ name, id }], messages, round, turn }`. `ran` / `reason` are
 * `hazardTurn`'s own result; `row` the matched routine row's `{ name, descriptionHash }` or null; `steps` its step count; `targets` the creatures
 * its steps name, read BEFORE the turn (the turn moves things); `messages` the ids of chat messages created during the call.
 */
export async function runHazardTurn(combatId, opts = {}, deps = {}) {
  const d = { isGm: activeGm, getCombat: (id) => globalThis.game?.combats?.get?.(id), play: playHazardTurn, setHazardFlag: (c) => c.setFlag(MODULE_ID, HAZARD_COMBATANT_FLAG, true), messageIds: messageIdsNow, ...deps };
  if (!d.isGm()) throw new Error("holdAi: runHazardTurn is GM only; refusing, nothing run");
  const combat = d.getCombat(combatId ?? globalThis.game?.combat?.id);
  if (!combat) throw new Error(`holdAi: no combat "${combatId}"; refusing, nothing run`);
  let combatant = combat.combatant;
  if (opts?.combatantId) {
    combatant = listOf(combat.combatants).find((c) => c.id === opts.combatantId);
    if (!combatant) throw new Error(`holdAi: no combatant "${opts.combatantId}" in this combat; refusing, nothing run`);
  }
  assertScratchHazardTurn(combat, combatant);
  if (inFlight) throw new Error("holdAi: a hazard turn is already running; refusing a second call, nothing run");
  inFlight = true;
  try {
    // routineTargets drops other hazards by the flag, so a hazard the harness added unflagged gets it (the join path's own flag) before the turn; guards have passed.
    if (!isHazardCombatant(combatant)) await d.setHazardFlag(combatant);
    const found = routineFor(combatant.actor);
    const seen = new Map();
    for (const step of found?.steps ?? []) {
      let named = [];
      try {
        named = routineTargets(combat, combatant, step.targets, { feet: step.feet, segments: true }) ?? []; // read-only; a scene with no room for a hazardArea step names none; #4393: the step's own feet (an emanation names none without them) and one entry per troop segment
      } catch {
        named = [];
      }
      for (const t of named) { const key = t.segmentTokenId != null ? `${t.id}:${t.segmentTokenId}` : t.id; if (!seen.has(key)) seen.set(key, { name: t.name ?? t.actor?.name ?? null, id: t.id, ...(t.segmentTokenId != null ? { segmentTokenId: t.segmentTokenId } : {}) }); }
    }
    const before = new Set(d.messageIds());
    const result = await d.play(combat, combatant);
    const hp = combatant.actor?.system?.attributes?.hp?.value;
    return {
      ok: true,
      ran: result?.ran === true,
      reason: result?.reason ?? null,
      row: found ? { name: found.name, descriptionHash: found.descriptionHash } : null,
      steps: found?.steps?.length ?? 0,
      hazard: { name: combatant.actor?.name ?? combatant.name ?? null, hp: Number.isFinite(hp) ? hp : null, id: combatant.id },
      targets: [...seen.values()],
      messages: d.messageIds().filter((id) => !before.has(id)),
      round: combat.round ?? null,
      turn: combat.turn ?? null,
    };
  } finally {
    inFlight = false;
  }
}
