/**
 * The Foundry side of a dungeon run: reads and writes the `dungeonRuns` world
 * setting (keyed by scene id — see module.mjs) and calls into the pure logic
 * in dungeon-deck.mjs. `settingsRef` is injectable, same pattern as
 * draw-target.mjs's canvasRef/userRef, so this is testable against an
 * in-memory stub instead of live `game.settings`.
 *
 * `currentRoomId` names the room the party is physically STANDING IN, not the
 * room most recently judged (#93: `currentIndex` is no longer written or
 * read anywhere — `state.rooms` is a dict keyed by room id for every run
 * started via startDungeonRun). Resolving a room (markRoomOutcome)
 * never moves it — it only decides the outcome effect and, for a hidden-path
 * effect, reveals it (see markRoomOutcome's own docblock). Only the
 * automatic room-entry trigger (advanceToRoom) moves currentRoomId, once the
 * party has actually walked there. #93's eager pregeneration
 * (roomsToEagerlyBuild) builds every room's physical geometry up front, at
 * run start — there is no more per-room physical-slot assignment as the
 * party progresses.
 */
import { getGenerator } from "./generator-registry.mjs";
import { normalizeDifficulty } from "./dungeon-deck.mjs";
import { clampVolume } from "./ambient-sound.mjs"; // #4281
import { goalEndsRun, withChild, withGoalResolved } from "./dungeon-levels.mjs";
import {
  resolveRunEnvironment,
  buildEnvironmentLookup,
} from "./environments.mjs";
import {
  loadCreatureArt,
  loadCreatureEnvironments,
} from "./data-loader.mjs";
import {
  withEntry,
  withUndoneEntry,
  withRetreat,
  withStubOpened,
  canRetreat,
  rebuildRetreatPath,
} from "./dungeon-retreat.mjs";
import {
  initSkillChallengeState,
  applySkillChallengeAttempt,
} from "./skill-challenge-mechanics.mjs";
import { initPuzzleState, applyPuzzleStageAttempt } from "./puzzle-mechanics.mjs";
import { deleteRunJournals } from "./ai-history-journals.mjs";
import { recordQuestEvent } from "./quests.mjs";
import { isNarrativeEffectKey, validateNarrativeEffects } from "./narrative-room-effects.mjs"; // #615 // #4270

const MODULE_ID = "pf2e-dungeon-crawl";

function defaultSettingsRef() {
  return {
    get: (...args) => game.settings.get(...args),
    set: (...args) => game.settings.set(...args),
  };
}

function defaultPartyOwnershipRef() {
  if (typeof game === "undefined") {
    // Test environment without game global
    return {
      partyActors: () => [],
      isUserActive: () => false,
      isUserGm: () => false,
    };
  }
  return {
    partyActors: () => game.actors?.party?.members ?? [],
    isUserActive: (userId) => !!game.users?.get(userId)?.active,
    isUserGm: (userId) => !!game.users?.get(userId)?.isGM,
  };
}

/** Party actor ids whose non-GM owner isn't currently connected (#20),
 * computed once at run start. Each Trusted-User player owns exactly one
 * party actor at OWNER level (ownership level 3, same literal
 * foundry-api.mjs's partyLevel() already uses); the GM/Agent account owns
 * everything too but is explicitly excluded. An actor with no non-GM owner
 * at all (misconfigured ownership) is left off the list — it stays
 * human/GM-controlled rather than guessed at. */
function computeAiControlledActorIds(partyOwnershipRef) {
  const result = [];
  for (const actor of partyOwnershipRef.partyActors()) {
    const ownerId = Object.entries(actor.ownership ?? {}).find(
      ([userId, level]) =>
        userId !== "default" &&
        level === 3 &&
        !partyOwnershipRef.isUserGm(userId),
    )?.[0];
    if (ownerId && !partyOwnershipRef.isUserActive(ownerId)) {
      result.push(actor.id);
    }
  }
  return result;
}

/** The marching order to actually use for a follow-move cycle (#181) — the
 * run's own stored `marchingOrder`, reconciled against its CURRENT
 * `aiControlledActorIds` so a stale/out-of-sync stored value (or a run
 * created before this field existed) can never drop a follower or crash:
 * every actor still AI-controlled keeps its relative position from the
 * stored order; any AI-controlled actor missing from the stored order
 * (never explicitly ordered yet) is appended at the end, lowest priority.
 * Pure function, no Foundry globals — `run` is whatever getRunState
 * returns, or null. */
export function effectiveMarchingOrder(run) {
  const aiIds = run?.aiControlledActorIds ?? [];
  const stored = run?.marchingOrder ?? [];
  const aiSet = new Set(aiIds);
  // Final-review finding (#181): dedupe while filtering, not just filter --
  // a stale/corrupted stored marchingOrder with a repeated id (e.g. from a
  // manual settings edit) must self-heal to one entry per actor, or a
  // follower gets processed twice per cycle and setMarchingOrder's own
  // permutation check then rejects every reorder built from this list.
  const seen = new Set();
  const reconciled = stored.filter((id) => {
    if (!aiSet.has(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  for (const id of aiIds) {
    if (!seen.has(id)) {
      seen.add(id);
      reconciled.push(id);
    }
  }
  return reconciled;
}

const PLAYER_DESCRIPTION_MAX = 600;

/**
 * #1267: normalizes a room's player-visible description — trimmed, `null`
 * for anything that isn't a non-empty string, capped at 600 chars.
 */
export function cleanPlayerDescription(v) {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!t) return null;
  return t.length > PLAYER_DESCRIPTION_MAX ? t.slice(0, PLAYER_DESCRIPTION_MAX) : t;
}

const DESCRIPTION_STATE_KEY = {
  puzzle: "puzzle",
  skill_challenge: "challenge",
  narrative: "narrative",
};

/**
 * #1267: the single display source for a puzzle / skill-challenge /
 * narrative room's player-visible description. Persisted (possibly
 * customized) text wins over the raw setpiece template; never reads
 * `summary` (GM-only).
 */
export function roomPlayerDescription(room, setpiece = null) {
  const key = DESCRIPTION_STATE_KEY[room?.kind];
  if (!key) return null;
  return (
    cleanPlayerDescription(room[key]?.playerDescription) ??
    cleanPlayerDescription(setpiece?.playerDescription)
  );
}

const descriptionClaims = new Set();

/**
 * #1267: claims the one-time "first show" of a room's description. Resolves
 * `true` only for the single caller that flipped `descriptionShown`
 * false->true. The in-memory claim is taken synchronously, before any
 * await, so concurrent callers cannot both win.
 */
export async function markDescriptionShown(
  sceneId,
  roomId,
  kind,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const key = DESCRIPTION_STATE_KEY[kind];
  if (!key) return false;
  const claim = `${sceneId}:${roomId}:${kind}`;
  if (descriptionClaims.has(claim)) return false;
  descriptionClaims.add(claim);
  try {
    const state = getRunState(sceneId, { settingsRef });
    const room = state?.rooms?.[roomId];
    const sub = room?.[key];
    if (!sub || sub.descriptionShown || !cleanPlayerDescription(sub.playerDescription)) {
      return false;
    }
    const rooms = {
      ...state.rooms,
      [roomId]: { ...room, [key]: { ...sub, descriptionShown: true } },
    };
    await persist(sceneId, { ...state, rooms }, settingsRef);
    return true;
  } finally {
    // The persisted `descriptionShown` flag is authoritative once written;
    // the in-memory claim only covers the window before it lands (and is
    // released on a failed persist so a retry can win).
    descriptionClaims.delete(claim);
  }
}

async function persist(sceneId, state, settingsRef) {
  const all = settingsRef.get(MODULE_ID, "dungeonRuns") ?? {};
  await settingsRef.set(MODULE_ID, "dungeonRuns", { ...all, [sceneId]: state });
  return state;
}

/** The dungeon run for this scene, or null if none has been started. */
export function getRunState(
  sceneId,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const all = settingsRef.get(MODULE_ID, "dungeonRuns") ?? {};
  return all[sceneId] ?? null;
}

/**
 * Overwrite this scene's whole persisted run state (#93) — used once, by
 * ui/dungeon-app.mjs's startDungeonRun, to replace createRun's legacy
 * array-shaped state with the graph-shaped one (rooms dict, edges,
 * layoutPositionByRoomId, ...) before any room is built.
 */
export async function replaceRunState(
  sceneId,
  state,
  { settingsRef = defaultSettingsRef() } = {},
) {
  return persist(sceneId, state, settingsRef);
}

export async function createRun(
  {
    sceneId,
    roomCount,
    traits = [],
    excludeTraits = [],
    seed = null,
    previousSceneId = null,
    hostUserId = null,
    difficulty = null,
    environment = null,
    // #95: level link block (dungeon-levels.mjs makeLevelsBlock) for a run that
    // is one level of a multi-level dungeon; absent for a single-level run.
    levels = null,
  },
  {
    environmentLookup = null,
    settingsRef = defaultSettingsRef(),
    partyOwnershipRef = defaultPartyOwnershipRef(),
    puzzleSetpieceIds = [],
    narrativeSetpieceIds = [],
    treasureSetpieceIds = [],
  } = {},
) {
  const runSeed =
    seed ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  // #1272: the stored value is always final -- "random" is resolved here,
  // against the run seed, so the same seed always yields the same environment.
  // Note: this is the INPUT seed (runSeed), not the post-reseed `chosen.seed`
  // that dungeon-app.mjs's chooseRunLayout later stores in state.seed, so
  // Random is deterministic per input seed; the environment is fixed here
  // and not re-resolved after a reseed.
  let lookup = environmentLookup;
  if (environment === "random" && !(lookup instanceof Map)) {
    lookup = buildEnvironmentLookup(
      await loadCreatureArt(),
      await loadCreatureEnvironments(),
    );
  }
  const runEnvironment = resolveRunEnvironment(environment, runSeed, lookup);
  const rooms = getGenerator().buildRoomSequence({
    seed: runSeed,
    roomCount,
    puzzleSetpieceIds,
    narrativeSetpieceIds,
    treasureSetpieceIds,
  });
  // Room 0 is where the party starts — built and occupied at Start, before
  // any resolution happens, so it's the only slot normally assigned up
  // front. The one exception: room 0 is always the safe entry, which has
  // nothing to resolve (no outcomeSlotId — markRoomOutcome never runs for
  // it), so the room right after it also needs its physical slot assigned
  // here rather than waiting on a markRoomOutcome call that will never come.
  const physicalSlotByRoomId = { [rooms[0].id]: 0 };
  let nextPhysicalSlot = 1;
  if (rooms[0].kind === "safe_entry" && rooms[1]) {
    physicalSlotByRoomId[rooms[1].id] = 1;
    nextPhysicalSlot = 2;
  }
  // Build edges dict for graph navigation: each room maps to its children
  const edges = {};
  for (let i = 0; i < rooms.length; i += 1) {
    edges[rooms[i].id] = i + 1 < rooms.length ? [rooms[i + 1].id] : [];
  }
  const aiControlledActorIds = computeAiControlledActorIds(partyOwnershipRef);
  const state = {
    seed: runSeed,
    createdAt: Date.now(),
    traits,
    excludeTraits,
    environment: runEnvironment,
    // #412: the player's max-difficulty tier, fixed for the whole run.
    // Normalized so a bad relayed value (or an old caller) reads as Severe.
    difficulty: normalizeDifficulty(difficulty),
    rooms,
    currentIndex: 0,
    currentRoomId: rooms[0].id,
    edges,
    completed: false,
    history: [],
    physicalSlotByRoomId,
    nextPhysicalSlot,
    lastAutoEntry: null,
    // The scene the party was viewing right before this run started (ITEM-18)
    // — where to send them back to if the run is later cancelled. Null if
    // they started with no scene active at all.
    previousSceneId,
    // A narrative room's own "direction for the rest of the run" (#163) —
    // free text the GM sets, persisting run-wide (not per-room) once set,
    // the same way the Journey Spread's own Reward/Ruin outcomes already
    // shape what happens next without being tied to any one room's own
    // display. Null until a narrative room sets one.
    objective: null,
    // #109: the non-GM player who started this run when no GM was active —
    // null for a normal GM-run game. The sole authorization signal for a
    // non-GM to act on this run (dungeon-permissions.mjs's
    // canActOnDungeon) and the sole trigger for broadcasting it read-only
    // to every other client (module.mjs's syncGmLessDungeonBroadcast).
    hostUserId,
    // #20: party actor ids whose owning player isn't logged in at run
    // start — see dungeon-combat.mjs (combat turns) and dungeon-follow.mjs
    // (exploration following) for what reads this.
    aiControlledActorIds,
    // #181: the priority/queue order AI-controlled followers use for
    // follow-the-leader chain-following (dungeon-follow.mjs) — starts as
    // a copy of aiControlledActorIds; setMarchingOrder is the only other
    // writer.
    marchingOrder: [...aiControlledActorIds],
  };
  if (levels) state.levels = levels;
  return persist(sceneId, state, settingsRef);
}

/** #95: the whole dungeonRuns map (sceneId -> run state). */
export function getAllRunStates({ settingsRef = defaultSettingsRef() } = {}) {
  return settingsRef.get(MODULE_ID, "dungeonRuns") ?? {};
}

/**
 * #95: record the child level's scene id on a level's link block. A no-op
 * (returns null) when the scene has no run state or no `levels` block.
 */
export async function setChildScene(
  sceneId,
  childSceneId,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state?.levels) return null;
  const newState = withChild(state, childSceneId);
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * #4270: reports one applied quest event to the run's quest plan (`state.quests`, built once by startDungeonRun). Persists the reducer's result and returns the
 * changes it made ([] for a run without a plan, a repeated event or an unknown scene). Never throws: a failure is logged and the room goes on.
 */
export async function applyQuestEvent(sceneId, event, { settingsRef = defaultSettingsRef() } = {}) {
  let changes = [];
  try {
    const state = getRunState(sceneId, { settingsRef });
    if (!state?.quests) return [];
    const result = recordQuestEvent(state.quests, event);
    changes = result.changes;
    if (!changes.length) return [];
    if (result.quests !== state.quests) await persist(sceneId, { ...state, quests: result.quests }, settingsRef);
  } catch (err) {
    console.error(`${MODULE_ID} | #4270: applying a quest event failed:`, err?.message ?? err);
    return [];
  }
  // The registered handler (rewards) runs after the plan is saved; its failure never undoes the event or stops the room.
  try {
    if (questChangeHandler) await questChangeHandler(sceneId, changes, { settingsRef });
  } catch (err) {
    console.error(`${MODULE_ID} | #4270: the quest change handler failed:`, err?.message ?? err);
  }
  return changes;
}

let questChangeHandler = null;
/** #4270: registers what runs after quest changes are saved (`(sceneId, changes, { settingsRef }) => Promise`): module.mjs registers the reward payment. `null` clears it. */
export function setQuestChangeHandler(fn) {
  questChangeHandler = typeof fn === "function" ? fn : null;
}

/**
 * #4270: rewrites `state.quests` through `fn(quests) => quests'` (the same reference = no change) and persists it; true when it changed. A run without a plan is left alone.
 * The caller's claim of a reward goes through here BEFORE the coins move, so a second call sees it and pays nothing.
 */
export async function patchQuests(sceneId, fn, { settingsRef = defaultSettingsRef() } = {}) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state?.quests) return false;
  const next = fn(state.quests);
  if (!next || next === state.quests) return false;
  await persist(sceneId, { ...state, quests: next }, settingsRef);
  return true;
}

/** #4270: the room just resolved (and the boss, when it is the goal room and succeeded), told to the quest plan; a throw is logged, never raised. */
async function reportRoomToQuests(apply, sceneId, room, succeeded, settingsRef) {
  try {
    await apply(sceneId, { type: "roomResolved", roomId: room.id, succeeded, kind: room.kind }, { settingsRef });
    if (room.isGoal && succeeded) await apply(sceneId, { type: "bossDefeated" }, { settingsRef });
  } catch (err) {
    console.error(`${MODULE_ID} | #4270: reporting room ${room?.id} to the quests failed:`, err?.message ?? err);
  }
}

/**
 * Resolve the CURRENT room (`state.currentRoomId`) as succeeded or failed.
 *
 * Does NOT move currentRoomId — see the file docblock; only advanceToRoom
 * does that, once the party actually walks there. For the goal room this
 * just ends the run. For any other room it resolves the outcome slot and,
 * for a `reduced_travel_time`/`extra_travel_time` effect, reveals whatever
 * hidden shortcut/detour path generation (#93's attachHiddenPaths) already
 * attached to this room — merging it into the live `edges` and dropping it
 * from `hiddenEdges` (see `revealTravelTimeEffect`, dungeon-deck.mjs). Every
 * room in the graph is already built at scene-creation time (#93's eager
 * pregeneration, roomsToEagerlyBuild) — this never builds, removes, or
 * reassigns a room the way the old linear-sequence version of this function
 * used to.
 *
 * Returns `revealedRoomId` (#156) — the target room id whose hidden door
 * just became live, non-null only for a genuine reveal — so the caller
 * (`ui/dungeon-app.mjs`'s `applyRoomEffect`) knows which scene door to
 * unseal, without re-deriving it from `hiddenEdges`, which is already
 * mutated by the time that runs. #427: `revealedStubId` is the same for a hidden
 * shortcut that is a dead-end stub (a false shortcut): its door is unsealed too,
 * but the edge is NOT merged into `edges` and `revealedRoomId` stays null.
 */
export async function markRoomOutcome(
  { sceneId, succeeded },
  {
    settingsRef = defaultSettingsRef(),
    applyQuestEvent: applyQuest = applyQuestEvent, // #4270
    effectOverride = null, // #615: a narrative room's own effect key; replaces the spread's for a succeeded narrative room
    // #754: the trap setpiece pool param was removed (trap is no longer a room kind). Note:
    // puzzleSetpieceIds/narrativeSetpieceIds/treasureSetpieceIds are ALSO
    // never actually read in this function's own body (it only calls
    // revealTravelTimeEffect, which takes no setpiece pools at all), but
    // removing those is out of this issue's own scope.
    puzzleSetpieceIds = [],
    narrativeSetpieceIds = [],
    treasureSetpieceIds = [],
  } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state || state.completed) {
    return { state, effectKey: null };
  }

  const room = Array.isArray(state.rooms)
    ? state.rooms.find((r) => r.id === state.currentRoomId)
    : state.rooms[state.currentRoomId];
  // #152 investigation: resolving a room never moves currentRoomId (see
  // this file's own docblock) — only actually walking into the next one does, via
  // advanceToRoom. That means the Succeed/Fail/Declare Victory/Declare Defeat
  // button stays live and pointed at the same "current" room for the entire
  // window between resolving it and the party physically opening the next
  // room's reveal door, with no disabling/debounce on those buttons
  // (ui/dungeon-app.mjs's #onSucceed etc.). A double-click (or a slow click
  // registering twice before the first await resolves and re-renders) would
  // resolve the same room's outcome a second time — reapplying its reward/
  // ruin effect and re-running the ensure-built/unlock pass for whatever
  // comes next a second time.
  // Guarded here, once, at the single place every resolution path funnels
  // through, rather than patching each caller's button individually.
  if (state.history.some((h) => h.roomId === room.id)) {
    return { state, effectKey: null };
  }
  // The entry (see buildRoomSequence) has no outcome slot and nothing to
  // resolve; its own transition happens automatically (createRun/
  // dungeon-app.mjs's Start flow), never through here. Guard rather than
  // crash on findOutcomeTemplate(null) if this is ever somehow reached
  // anyway. A mid-dungeon rest room also has no outcome slot (ITEM-5), but
  // unlike the entry it IS reached through the normal door-reveal flow, so
  // it falls through below instead of returning here — see the `safe_rest`
  // branch just past this guard.
  if (!room.isGoal && room.outcomeSlotId == null && room.kind !== "safe_rest") {
    return { state, effectKey: null };
  }

  const base = {
    roomId: room.id,
    kind: room.kind,
    outcome: succeeded ? "succeeded" : "failed",
    resolvedAt: Date.now(),
  };

  if (room.isGoal) {
    const effectKey = succeeded ? "goal_cleared" : "goal_failed";
    // #95: a non-final level's goal only unlocks its down-stairs; just the
    // last level (or a single-level run) completes the run.
    const ended = goalEndsRun(state);
    const resolved = {
      ...state,
      history: [...state.history, { ...base, effectKey }],
    };
    const newState = ended
      ? { ...resolved, completed: true }
      : withGoalResolved(resolved);
    await persist(sceneId, newState, settingsRef);
    await reportRoomToQuests(applyQuest, sceneId, room, succeeded, settingsRef); // #4270
    return { state: newState, effectKey };
  }

  // A rest room has nothing to reward or ruin — just move on to whatever
  // comes after it (ITEM-5), rather than running findOutcomeTemplate/
  // resolveRoomOutcome against its null outcomeSlotId.
  // #615: a narrative room's own effect REPLACES the spread's (one effect per room): the override is the key, and the spread's hidden-door reveal is skipped so no
  // door is revealed that nothing unseals. Only a succeeded narrative room with a vocabulary key; every other case is the path below, unchanged.
  const overridden = succeeded && !!room.narrative && isNarrativeEffectKey(effectOverride);
  const { effectKey } = overridden
    ? { effectKey: effectOverride }
    : room.kind === "safe_rest"
      ? { effectKey: "rest_room_passed" }
      : getGenerator().resolveRoomOutcome(getGenerator().findOutcomeTemplate(room.outcomeSlotId), succeeded);

  const { edges, hiddenEdges, revealedRoomId, revealedStubId = null } = overridden
    ? { edges: state.edges, hiddenEdges: state.hiddenEdges ?? {}, revealedRoomId: null, revealedStubId: null }
    : getGenerator().revealTravelTimeEffect(
        { edges: state.edges, hiddenEdges: state.hiddenEdges ?? {}, stubEdges: state.stubEdges },
        room.id,
        effectKey,
      );

  const newState = {
    ...state,
    edges,
    hiddenEdges,
    history: [...state.history, { ...base, effectKey }],
  };
  await persist(sceneId, newState, settingsRef);
  await reportRoomToQuests(applyQuest, sceneId, room, succeeded, settingsRef); // #4270
  return { state: newState, effectKey, revealedRoomId, revealedStubId };
}

/**
 * Advance to a room the party has physically walked into. `revealedTokenIds`
 * is whatever was just un-hidden for the discovery, stashed so undo can
 * re-hide exactly those and nothing else. Rejects (without corrupting state)
 * if `roomId` isn't genuinely the room right after the current one — a stray
 * token, or a GM drag-move past a still-locked wall, shouldn't be able to
 * desync the tracker from reality.
 */
export async function advanceToRoom(
  { sceneId, roomId, revealedTokenIds = [] },
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return { ok: false, state: null };
  const children = state.edges[state.currentRoomId] ?? [];
  if (!children.includes(roomId)) return { ok: false, state };

  // #439: a revisit (room already judged) must not be auto-entered/undoable again.
  const revisit =
    state.retreatVersion >= 1 && state.history.some((h) => h.roomId === roomId);
  const advanced = withEntry({ ...state, currentRoomId: roomId }, roomId);
  const newState = {
    ...advanced,
    lastAutoEntry: revisit
      ? null
      : {
          roomId,
          fromRoomId: state.currentRoomId,
          toRoomId: roomId,
          revealedTokenIds,
        },
  };
  await persist(sceneId, newState, settingsRef);
  return { ok: true, state: newState };
}

/**
 * Whether the most recent automatic entry can still be safely undone — false
 * once the entered room has already been judged (Mark Succeeded/Failed),
 * since that may have already cascaded a further door-unlock/build that an
 * undo here would leave dangling.
 */
export function canUndoRoomEntry(state) {
  if (!state?.lastAutoEntry) return false;
  return !state.history.some((h) => h.roomId === state.lastAutoEntry.roomId);
}

/**
 * Every room #93's full-graph pregeneration should build eagerly at run
 * start, as `{room, buildOrder}` pairs in topological order (a room always
 * appears after every one of its parents) — every room except the entry
 * (built separately by startDungeonRun itself). Unconditional: applies to
 * every run, GM-present or GM-less alike (no more hostUserId gate), and no
 * longer special-cases a combat room at generation-order position 1 — the
 * ITEM-11 manual deferral is removed, since per-door lazy building and the
 * Accept/Reroll dialog it paced around are both gone.
 */
export function roomsToEagerlyBuild(state) {
  const { rooms, layoutEdges } = state;
  const order = [];
  const visited = new Set(['room-entry']);
  const indegree = {};
  for (const id of Object.keys(rooms)) indegree[id] = 0;
  for (const children of Object.values(layoutEdges)) {
    for (const childId of children) indegree[childId] += 1;
  }
  const queue = (layoutEdges['room-entry'] ?? []).slice();
  while (queue.length) {
    const id = queue.shift();
    if (visited.has(id)) continue;
    // Only ready once every parent has already been queued/visited — a
    // simple readiness re-check via indegree decrement per visit below.
    visited.add(id);
    order.push(rooms[id]);
    for (const childId of layoutEdges[id] ?? []) {
      indegree[childId] -= 1;
      if (indegree[childId] <= 0 && !visited.has(childId)) queue.push(childId);
    }
  }
  return order.map((room, i) => ({ room, buildOrder: i }));
}

export async function undoLastRoomEntry(
  { sceneId },
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state || !canUndoRoomEntry(state))
    return { ok: false, state: state ?? null, undone: null };

  const undone = state.lastAutoEntry;
  const newState = withUndoneEntry(
    { ...state, currentRoomId: undone.fromRoomId, lastAutoEntry: null },
    undone.roomId,
  );
  await persist(sceneId, newState, settingsRef);
  return { ok: true, state: newState, undone };
}

/** #439: turn back to the nearest fork. Re-reads state and re-checks canRetreat, so a double
 * press (or two clients) retreats once; the caller moves the tokens first, then persists via this. */
export async function retreatTo(
  { sceneId },
  { settingsRef = defaultSettingsRef(), combatActive = false } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return { ok: false, state: null, reason: "disabled" };
  const verdict = canRetreat(state, { combatActive });
  if (!verdict.ok) return { ok: false, state, reason: verdict.reason };
  const newState = withRetreat(state, Date.now());
  await persist(sceneId, newState, settingsRef);
  return {
    ok: true,
    state: newState,
    fromRoomId: state.currentRoomId,
    toRoomId: verdict.targetId,
  };
}

/** #439: record that a stub door was opened (discovery); idempotent. */
export async function markStubOpened(
  { sceneId, sourceId, targetId },
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const newState = withStubOpened(state, sourceId, targetId);
  if (newState !== state) await persist(sceneId, newState, settingsRef);
  return newState;
}

/** #439: GM-only repair of a missing/corrupt retreatPath (shortest chain over state.edges). */
export async function resetRetreatPath(
  { sceneId },
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state || !(state.retreatVersion >= 1)) return { ok: false, state };
  const path = rebuildRetreatPath(state);
  if (!path) return { ok: false, state };
  const newState = { ...state, retreatPath: path };
  await persist(sceneId, newState, settingsRef);
  return { ok: true, state: newState };
}

/**
 * #953: the run's AI-history id -- the key its two AI action history
 * journals (ai-history-journals.mjs) are found by. Generated and persisted
 * (`state.aiHistoryId`, a short string) the first time the run archives a
 * combat; returned as-is afterwards. Null for a scene with no run. A failing
 * write throws, so the caller skips archiving rather than orphaning pages
 * under an id the run never kept.
 */
export async function ensureAiHistoryId(
  sceneId,
  {
    settingsRef = defaultSettingsRef(),
    makeId = () => foundry.utils.randomID(),
  } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  if (typeof state.aiHistoryId === "string" && state.aiHistoryId) return state.aiHistoryId;
  const aiHistoryId = makeId();
  await persist(sceneId, { ...state, aiHistoryId }, settingsRef);
  return aiHistoryId;
}

/**
 * #1109: what Strategic Assessment has revealed this run,
 * `{[investigatorActorUuid]: {[targetActorUuid]: [{kind,key,text,at}]}}`
 * (`state.assessmentReveals`). Lives on the run state, so abandoning or
 * clearing the run drops it. `{}` for a scene with no run or no reveals.
 */
export function getAssessmentReveals(sceneId, { settingsRef = defaultSettingsRef() } = {}) {
  const reveals = getRunState(sceneId, { settingsRef })?.assessmentReveals;
  return reveals && typeof reveals === "object" && !Array.isArray(reveals) ? reveals : {};
}

/** #1109: replaces the run's `assessmentReveals` (GM client only, through
 * the same `persist` seam as `aiHistoryId`); every other run field is kept.
 * False (nothing written) for a scene with no run. */
export async function setAssessmentReveals(
  sceneId,
  reveals,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return false;
  await persist(sceneId, { ...state, assessmentReveals: reveals }, settingsRef);
  return true;
}

/**
 * Deletes the run's entry (Abandon, reset, the stale-run clear, and a
 * dungeon scene deleted outside the tracker all come through here). #953:
 * an abandoned/reset run's AI action history journals go with it --
 * best-effort, a failure is logged and never blocks the abandon. A
 * COMPLETED run keeps its journals: the tracker's Abandon button is also
 * how a party leaves a finished dungeon, and the spec keeps a completed
 * run's history. `deleteHistoryJournals` is injectable for tests.
 */
export async function abandonRun(
  { sceneId },
  {
    settingsRef = defaultSettingsRef(),
    deleteHistoryJournals = deleteRunJournals,
  } = {},
) {
  const all = settingsRef.get(MODULE_ID, "dungeonRuns") ?? {};
  if (!(sceneId in all)) return;
  const state = all[sceneId];
  // Matched by the run's aiHistoryId and, as a backstop for a pair whose id
  // was lost, by the run's scene id (each journal carries both flags).
  if (state && !state.completed) {
    try {
      await deleteHistoryJournals({ historyId: state.aiHistoryId ?? null, sceneId });
    } catch (err) {
      console.error(`${MODULE_ID} | #953: deleting the run's AI history journals failed:`, err?.message);
    }
  }
  const rest = { ...all };
  delete rest[sceneId];
  await settingsRef.set(MODULE_ID, "dungeonRuns", rest);
}

/**
 * The scene id and host of whichever GM-less run is currently active
 * (not completed, hostUserId set) anywhere in the world, or null if none.
 * Used to keep a second non-GM player from starting a competing run
 * (module.mjs's openDungeon) and to drive the read-only broadcast to every
 * other client (#109). At most one should ever exist in practice, since
 * openDungeon() itself refuses to start a second one.
 */
export function findActiveHostedRun({
  settingsRef = defaultSettingsRef(),
  activeSceneId = defaultActiveSceneId(),
} = {}) {
  const all = settingsRef.get(MODULE_ID, "dungeonRuns") ?? {};
  return pickHostedRun(all, (state) => state && !state.completed && state.hostUserId, activeSceneId);
}

/** #1418: the scene the party is on (Foundry's active scene), or null. */
function defaultActiveSceneId() {
  return globalThis.game?.scenes?.active?.id ?? null;
}

/**
 * #1418: first run passing `isHosted`, but a multi-level dungeon has one
 * hosted entry per level (level 1 first), so prefer the entry for the
 * scene the party is currently on; fall back to the first match.
 */
function pickHostedRun(all, isHosted, activeSceneId) {
  let first = null;
  for (const [sceneId, state] of Object.entries(all)) {
    if (!isHosted(state)) continue;
    if (sceneId === activeSceneId) return { sceneId, hostUserId: state.hostUserId };
    first ??= { sceneId, hostUserId: state.hostUserId };
  }
  return first;
}

/**
 * Like findActiveHostedRun, but also matches a run that just completed —
 * used by the broadcast hook (module.mjs's syncGmLessDungeonBroadcast) so
 * a run's completion is actually shown to everyone instead of silently
 * closing their tracker the instant the goal room resolves. Only an
 * abandoned/reset run (its entry deleted entirely from dungeonRuns) should
 * ever stop showing up here — findActiveHostedRun's own `!completed`
 * exclusion stays correct for its own purpose (openDungeon()'s "is a
 * different host already running something" collision check, where a
 * finished run shouldn't block a fresh start).
 */
export function findHostedRunForBroadcast({
  settingsRef = defaultSettingsRef(),
  activeSceneId = defaultActiveSceneId(),
} = {}) {
  const all = settingsRef.get(MODULE_ID, "dungeonRuns") ?? {};
  return pickHostedRun(all, (state) => state?.hostUserId, activeSceneId);
}

/**
 * Lazily attaches a fresh Victory Point challenge (#162) to `roomId`'s own
 * room object the first time it's needed — a no-op if that room already
 * has one, so a re-render (or a recovery retry) never rerolls its
 * specialty skills mid-challenge. `initSkillChallengeState` itself is pure
 * (`skill-challenge-mechanics.mjs`); this is only the read-mutate-persist
 * wrapper around it, same shape every other room-state write in this file
 * already uses. `template` (#164, optional) — a hand-authored
 * `dungeon-setpieces.json` entry the caller already selected via
 * `selectSkillChallengeTemplate` — passes straight through to
 * `initSkillChallengeState`, which falls back to its own generic pick when
 * none is given.
 *
 * Also flags the new challenge `customization: {status: 'pending'}` (#166)
 * — read back by `getPendingSkillChallengeCustomization` for
 * `tools/agent-loop`'s poller to offer an external agent a chance to
 * rewrite its name/summary/skillFlavor. Unlike a trap (spawned hidden,
 * with a real window to customize before the party ever sees it), a
 * skill-challenge room's content is shown the instant the room becomes
 * current — there's no hidden window here, so the party may well see the
 * un-customized name/summary first and see it update in place once (and
 * if) the agent's customization lands and something re-renders the
 * tracker. Accepted as the honest v1 trade-off rather than blocking room
 * display on it, matching #94's own "never stalls" fallback contract.
 */
export async function ensureSkillChallenge(
  sceneId,
  roomId,
  { seed, locationTag, partySize, depthBias, template = null },
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room || room.challenge) return state;
  const challenge = {
    ...initSkillChallengeState({
      seed,
      roomId,
      locationTag,
      partySize,
      depthBias,
      template,
    }),
    customization: { status: "pending" },
  };
  const rooms = { ...state.rooms, [roomId]: { ...room, challenge } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * Teardown counterpart to `ensureSkillChallenge` above (#62 mutation
 * reconciliation) — clears `roomId`'s own `challenge` state back to `null`
 * so a later `ensureSkillChallenge` call (once a Reward/Ruin mutation
 * changes which logical room occupies this physical slot) attaches fresh
 * state instead of finding the old room's `challenge` still set and
 * treating it as "already attached." A no-op (no persist) if that room has
 * no `challenge` at all, the same no-op shape `ensureSkillChallenge` itself
 * uses.
 */
export async function clearSkillChallengeState(
  sceneId,
  roomId,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room || !room.challenge) return state;
  const rooms = { ...state.rooms, [roomId]: { ...room, challenge: null } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * The skill-challenge room whose `challenge.customization.status ===
 * 'pending'` (#166), still unresolved — mirrors `trap-combat.mjs`'s
 * `getPendingTrapCustomization` exactly, adapted for a challenge's own
 * persisted state instead of a live Foundry Actor (a skill challenge has
 * no document of its own to flag; its "pending" marker lives directly on
 * the room's own `challenge` object in this run's persisted state).
 * Stops offering a challenge once it's resolved, the same "don't rewrite
 * something the party's already finished with" reasoning the trap
 * version's "stop once revealed" gate uses. `null` if nothing's pending.
 * The *only* read surface `tools/agent-loop`'s poller uses for this.
 */
export function getPendingSkillChallengeCustomization(
  sceneId,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = Object.values(state.rooms).find(
    (r) =>
      r.challenge?.customization?.status === "pending" && !r.challenge.resolved,
  );
  if (!room) return null;
  const c = room.challenge;
  return {
    sceneId,
    roomId: room.id,
    name: c.name,
    summary: c.summary,
    playerDescription: c.playerDescription ?? null,
    specialtySkills: c.specialtySkills,
    skillFlavor: c.skillFlavor,
    locationTag: room.locationTag,
  };
}

/**
 * Applies an external agent's customized name/summary/skillFlavor to
 * `roomId`'s own pending challenge (#166) — a no-op if that room has no
 * challenge at all. Only ever touches these three display fields, never
 * `specialtySkills`/`vpTarget`/`attemptBudget`/DCs — this cannot change
 * which skills are mechanically eligible or how hard the challenge
 * actually is, by construction, the same boundary `applyTrapCustomization`
 * already draws for a trap's own name/description. `skillFlavor` merges
 * onto the existing map rather than replacing it wholesale, so a partial
 * customization (flavor for only some of the 3 specialty skills) doesn't
 * blank out the rest. See module.mjs's api.applySkillChallengeCustomization.
 */
export async function applySkillChallengeCustomization(
  sceneId,
  roomId,
  {
    name = null,
    summary = null,
    playerDescription = null,
    skillFlavor = null,
  } = {},
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room?.challenge) return state;
  const challenge = {
    ...room.challenge,
    name: name ?? room.challenge.name,
    summary: summary ?? room.challenge.summary,
    playerDescription:
      cleanPlayerDescription(playerDescription) ??
      room.challenge.playerDescription ??
      null,
    skillFlavor: skillFlavor
      ? { ...room.challenge.skillFlavor, ...skillFlavor }
      : room.challenge.skillFlavor,
    customization: { status: "customized" },
  };
  const rooms = { ...state.rooms, [roomId]: { ...room, challenge } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * Sets (or clears, with `objective: null`) the run's current narrative
 * objective (#163) — a plain, run-wide field, not scoped to any one room,
 * so it's visible from `getRunState` regardless of where the party is by
 * the time a player asks "wait, what were we doing again?" A blank/
 * whitespace-only string is treated the same as `null` (nothing to show),
 * rather than persisting an empty-looking objective line.
 */
export async function setObjective(
  sceneId,
  objective,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const trimmed = objective?.trim();
  const newState = { ...state, objective: trimmed ? trimmed : null };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * #4281: the GM's Ambient toggle and volume for this run, persisted as `state.ambient = { enabled, volume }` (an older run
 * reads as enabled at the default volume; the volume is clamped 0-1, a non-boolean `enabled` is ignored). The ambient
 * runtime follows the run-map setting change, so nothing else is called here. Null for a scene with no run.
 */
export async function setAmbient(
  sceneId,
  { enabled, volume } = {},
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const was = state.ambient ?? {};
  const next = {
    enabled: typeof enabled === "boolean" ? enabled : was.enabled !== false,
    volume: clampVolume(volume === undefined ? was.volume : volume),
  };
  const newState = { ...state, ambient: next };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * #852: pure payload check -- `given` must be an array that is exactly a
 * reordering of `current` (same ids, no extras, no duplicates, none missing).
 * setMarchingOrder runs on the GM client for relayed requests from any
 * party-character owner, so it never trusts the submitted list.
 */
export function isMarchingPermutation(current, given) {
  if (!Array.isArray(given)) return false;
  const cur = new Set(current ?? []);
  const giv = new Set(given);
  return (
    given.length === cur.size &&
    giv.size === given.length &&
    [...cur].every((id) => giv.has(id))
  );
}

/**
 * Sets this run's own marching-order priority sequence for its
 * AI-controlled followers (#181) — `orderedActorIds` must be exactly a
 * permutation of the run's CURRENT `aiControlledActorIds` (same actors,
 * no duplicates, nothing missing); throws otherwise so a caller bug
 * surfaces immediately instead of silently corrupting run state. A no-op
 * (returns null) if the scene has no run.
 */
export async function setMarchingOrder(
  sceneId,
  orderedActorIds,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const isValidPermutation = isMarchingPermutation(
    state.aiControlledActorIds,
    orderedActorIds,
  );
  if (!isValidPermutation) {
    throw new Error(
      "pf2e-dungeon-crawl | setMarchingOrder: orderedActorIds must be exactly a permutation of the run's current aiControlledActorIds",
    );
  }
  const newState = { ...state, marchingOrder: [...orderedActorIds] };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * #2321: marks one party actor AI-controlled (`on`) or returns it to its player (`!on`) for this run -- the only writer of
 * `aiControlledActorIds` besides run creation. On appends the id (once) to the list and to the end of `marchingOrder`; off
 * removes it from both, so the order stays a permutation `setMarchingOrder` accepts. A no-op returning null with no run; throws
 * on a non-string id. A new run recomputes the list from who is logged in, so nothing outlives the run.
 */
export async function setActorAiControlled(
  sceneId,
  actorId,
  on,
  { settingsRef = defaultSettingsRef() } = {},
) {
  if (typeof actorId !== "string" || actorId === "") {
    throw new Error("pf2e-dungeon-crawl | setActorAiControlled: actorId must be a non-empty string");
  }
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const ids = [...(state.aiControlledActorIds ?? [])];
  const order = [...(state.marchingOrder ?? [])];
  const aiControlledActorIds = on ? (ids.includes(actorId) ? ids : [...ids, actorId]) : ids.filter((id) => id !== actorId);
  const marchingOrder = on
    ? order.includes(actorId) ? order : [...order, actorId]
    : order.filter((id) => id !== actorId);
  const newState = { ...state, aiControlledActorIds, marchingOrder };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * Records one resolved skill-challenge attempt (#162) against `roomId`'s
 * own Victory Point state — a no-op if that room has no challenge attached
 * yet (`ensureSkillChallenge` never ran) or it's already resolved
 * (`applySkillChallengeAttempt` itself is already a no-op past that point
 * too; this wrapper just avoids the pointless persist).
 */
export async function recordSkillChallengeAttempt(
  sceneId,
  roomId,
  outcome,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room?.challenge || room.challenge.resolved) return state;
  const challenge = applySkillChallengeAttempt(room.challenge, outcome);
  const rooms = { ...state.rooms, [roomId]: { ...room, challenge } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * Lazily attaches fresh puzzle state (#137) to `roomId`'s own room object
 * the first time it's needed — a no-op if that room already has one, the
 * same read-mutate-persist wrapper `ensureSkillChallenge` already uses
 * around `initSkillChallengeState`, here around `initPuzzleState`
 * instead. `hintChecks`/`requiredSuccesses`/`name`/`summary` come from the
 * room's own resolved `puzzle`-kind setpiece (the caller's job to have
 * looked that up — `dungeon-setpieces.json` entries aren't loaded from
 * here). `partyLevel` (#138, optional) scales every stage's own flat DC
 * to the actual party's level — locked in at this first attach, the same
 * way specialtySkills/vpTarget are locked in for a skill challenge,
 * rather than drifting if the party's level changes mid-room. `name`/
 * `summary` (#139) are persisted onto the puzzle state itself (not just
 * read fresh off the setpiece on every render) so
 * `applyPuzzleCustomization` has a stable place to overwrite that
 * actually sticks — the same reason `initSkillChallengeState` persists
 * its own template name/summary instead of re-deriving them each render.
 *
 * Also flags the new puzzle `customization: {status: 'pending'}`, read
 * back by `getPendingPuzzleCustomization`/`applyPuzzleCustomization`
 * (#139) below.
 */
export async function ensurePuzzleState(
  sceneId,
  roomId,
  {
    hintChecks,
    requiredSuccesses = null,
    partyLevel = null,
    name = null,
    summary = null,
    playerDescription = null,
    dcAdjustment = 0,
  },
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room || room.puzzle) return state;
  const puzzle = {
    ...initPuzzleState({
      hintChecks,
      requiredSuccesses,
      partyLevel,
      name,
      summary,
      playerDescription,
      dcAdjustment,
    }),
    customization: { status: "pending" },
  };
  const rooms = { ...state.rooms, [roomId]: { ...room, puzzle } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

const ROOM_FEATURE_STATE_KEY = {
  puzzle: "puzzle",
  skill_challenge: "challenge",
};

/**
 * Marks a room's puzzle/skill-challenge state as `revealed` (#611/#623) —
 * the room-feature token's own interaction sets this, unlocking the GM's
 * existing Attempt form in the sidebar. Deliberately only ever touches
 * `revealed`: the actual attempt (and its `resolved`/`successes`/`vp`
 * fields) still needs a player-chosen actor (and, for a skill challenge, a
 * skill) that a token interaction can't carry — this never attempts
 * anything on the room's behalf.
 */
export async function revealRoomFeature(
  sceneId,
  roomId,
  kind,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  const stateKey = ROOM_FEATURE_STATE_KEY[kind];
  const feature = room?.[stateKey];
  if (!feature || feature.revealed) return state;
  const rooms = {
    ...state.rooms,
    [roomId]: { ...room, [stateKey]: { ...feature, revealed: true } },
  };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * Teardown counterpart to `ensurePuzzleState` above (#62 mutation
 * reconciliation) — clears `roomId`'s own `puzzle` state back to `null` so
 * a later `ensurePuzzleState` call (once a Reward/Ruin mutation changes
 * which logical room occupies this physical slot) attaches fresh state
 * instead of finding the old room's `puzzle` still set and treating it as
 * "already attached." A no-op (no persist) if that room has no `puzzle` at
 * all, the same no-op shape `ensurePuzzleState` itself uses.
 */
export async function clearPuzzleState(
  sceneId,
  roomId,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room || !room.puzzle) return state;
  const rooms = { ...state.rooms, [roomId]: { ...room, puzzle: null } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * Lazily attaches a trap's real name/description (#56) to `roomId`'s own
 * room object the first time it's needed — a no-op if that room already
 * has a `trap` state, the same "first attach wins" shape `ensurePuzzleState`
 * uses above. `dungeon-scene.mjs`'s `populateSlotTrap` is the only caller,
 * seeding this from the just-spawned hazard Actor's own `name`/
 * `system.details.description` at room-build time. Exists so a player-facing
 * surface (dungeon-app.mjs's setpiece display block) has real, room-specific
 * trap data to read instead of always falling back to one of the 3 generic,
 * unrelated static stub blurbs in `dungeon-setpieces.json` — the actual bug
 * #56 fixes.
 */
export async function ensureTrapState(
  sceneId,
  roomId,
  { name = null, description = null } = {},
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room || room.trap) return state;
  const trap = { name, description };
  const rooms = { ...state.rooms, [roomId]: { ...room, trap } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * Teardown counterpart to `ensureTrapState` above (#62 mutation
 * reconciliation) — clears `roomId`'s own `trap` state back to `null` so a
 * later `ensureTrapState` call (once a Reward/Ruin mutation changes which
 * logical room occupies this physical slot) attaches fresh state instead of
 * finding the old room's `trap` still set and treating it as "already
 * attached." A no-op (no persist) if that room has no `trap` at all, the
 * same no-op shape `clearPuzzleState` itself uses. Room-state only — it
 * never touches the Foundry-side hazard actor/token (dungeon-scene.mjs's
 * old slot-scoped hazard teardown helper was deleted by #93 Task 15, having
 * no remaining caller once runtime sequence mutation was retired).
 */
export async function clearTrapState(
  sceneId,
  roomId,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room || !room.trap) return state;
  const rooms = { ...state.rooms, [roomId]: { ...room, trap: null } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * Applies an external agent's customized name/description to `roomId`'s own
 * trap state (#56) — a no-op if that room has no `trap` state at all.
 * `name`/`description` each override-or-keep-existing, same as
 * `applyPuzzleCustomization`'s `name`/`summary` merge. Named
 * `applyTrapRoomState` rather than `applyTrapCustomization` — that name is
 * already taken by `trap-combat.mjs`'s own function (which writes the
 * customization onto the live hazard Actor's `system.details.description`
 * and is this function's only caller, right after that actor write, so the
 * room-state mirror this function maintains stays in sync with it) — reusing
 * the same name across the two modules would be confusing where they're
 * imported together. This is what actually makes a trap customization
 * visible to players: the raw actor field alone is never read by any
 * player-facing surface, since the hazard Actor is spawned with
 * `ownership.default: 0`.
 */
export async function applyTrapRoomState(
  sceneId,
  roomId,
  { name = null, description = null } = {},
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room?.trap) return state;
  const trap = {
    name: name ?? room.trap.name,
    description: description ?? room.trap.description,
  };
  const rooms = { ...state.rooms, [roomId]: { ...room, trap } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * Records one resolved puzzle-stage attempt (#137) against `roomId`'s own
 * puzzle state — a no-op if that room has no puzzle attached yet
 * (`ensurePuzzleState` never ran) or it's already resolved
 * (`applyPuzzleStageAttempt` itself is already a no-op past that point
 * too, and also a no-op for an already-attempted stage; this wrapper just
 * avoids the pointless persist for the "no puzzle/already resolved" case).
 */
export async function recordPuzzleStageAttempt(
  sceneId,
  roomId,
  stageIndex,
  outcome,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room?.puzzle || room.puzzle.resolved) return state;
  const puzzle = applyPuzzleStageAttempt(room.puzzle, stageIndex, outcome);
  const rooms = { ...state.rooms, [roomId]: { ...room, puzzle } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * #785: persists a corridor's real length (in feet) onto the room it
 * leads INTO, computed once at build time (buildPopulateAndUnlockGraphNode)
 * from that edge's own real corridorSegments/transitCells
 * (game-clock.mjs's corridorLengthFeetFromSegments). Read back at
 * door-open time (handleDungeonDoorOpened) to advance the game clock for
 * corridor traversal. `state.rooms` may still be the original array
 * or the object map it becomes after the first per-room write (#93) --
 * handled the same defensive way markRoomOutcome's room lookup is.
 */
export async function recordCorridorLengthFeet(
  sceneId,
  roomId,
  feet,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const isArray = Array.isArray(state.rooms);
  const room = isArray ? state.rooms.find((r) => r.id === roomId) : state.rooms?.[roomId];
  if (!room) return state;
  const rooms = isArray
    ? state.rooms.map((r) => (r.id === roomId ? { ...r, corridorLengthFeet: feet } : r))
    : { ...state.rooms, [roomId]: { ...room, corridorLengthFeet: feet } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * The puzzle room whose `puzzle.customization.status === 'pending'` (#139),
 * still unresolved — mirrors `getPendingSkillChallengeCustomization`
 * exactly, adapted for a puzzle's own persisted state. `stages` (each
 * stage's `skill`/`dc`/`hint`) is exposed as context an external agent can
 * write flavor around — the same "context only, never rewrite gameplay
 * values" boundary `getPendingSkillChallengeCustomization`'s own
 * `specialtySkills` already draws. The *only* read surface
 * `tools/agent-loop`'s MCP server uses for this.
 */
export function getPendingPuzzleCustomization(
  sceneId,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = Object.values(state.rooms).find(
    (r) => r.puzzle?.customization?.status === "pending" && !r.puzzle.resolved,
  );
  if (!room) return null;
  const p = room.puzzle;
  return {
    sceneId,
    roomId: room.id,
    name: p.name ?? null,
    summary: p.summary ?? null,
    stages: p.stages.map((s) => ({ skill: s.skill, dc: s.dc, hint: s.hint })),
    stageFlavor: p.stageFlavor ?? {},
    locationTag: room.locationTag,
  };
}

/**
 * Applies an external agent's customized name/summary/playerDescription/
 * stageFlavor to `roomId`'s own pending puzzle (#139) — a no-op if that
 * room has no puzzle at all. Only ever touches these display fields, never
 * `stages[].skill`/`stages[].dc`/`requiredSuccesses` — this cannot change
 * which skills are mechanically eligible, how hard a stage's check is, or
 * how many successes are needed, by construction, the same boundary
 * `applySkillChallengeCustomization` already draws for a challenge's own
 * name/summary/skillFlavor. `name`/`summary`/`playerDescription` each
 * override-or-keep-existing (a call that omits one leaves it as it was);
 * `stageFlavor` (keyed by stage index, a string per JSON's own key
 * convention) merges onto the existing map rather than replacing it
 * wholesale, so a partial customization (flavor for only some stages)
 * doesn't blank out the rest — it overrides a stage's *displayed* hint
 * text (read by whatever renders `stages[i].hint` once that stage
 * succeeds); the stage's own mechanically-real `hint` field itself is
 * never touched. `playerDescription` (#49) is the player-facing flavor
 * text shown instead of the GM-facing `summary` — see dungeon-app.mjs's
 * setpiece display block, which now prefers this over the raw setpiece
 * template's own playerDescription the same way it already preferred
 * `name`/`summary`. See module.mjs's api.applyPuzzleCustomization.
 */
export async function applyPuzzleCustomization(
  sceneId,
  roomId,
  { name = null, summary = null, playerDescription = null, stageFlavor = null } = {},
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room?.puzzle) return state;
  const puzzle = {
    ...room.puzzle,
    name: name ?? room.puzzle.name,
    summary: summary ?? room.puzzle.summary,
    playerDescription: playerDescription ?? room.puzzle.playerDescription,
    stageFlavor: stageFlavor
      ? { ...room.puzzle.stageFlavor, ...stageFlavor }
      : room.puzzle.stageFlavor,
    customization: { status: "customized" },
  };
  const rooms = { ...state.rooms, [roomId]: { ...room, puzzle } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * Attaches `setpiece`'s own archetype-specific content to `roomId` as
 * persisted `room.narrative` state (#167) — a no-op if that room already
 * has one. Unlike puzzle/skill_challenge, a narrative room has no evolving
 * mechanical state of its own (#165's own design: it resolves in a single
 * Continue action, nothing to track across attempts), so this exists
 * purely to give an external agent's customization somewhere durable to
 * land — without it, a customization would overwrite nothing (#165 read
 * every field straight off the shared, immutable setpiece template) and
 * be invisible the next render, the exact bug #139 caught and fixed for
 * puzzles before #139 ever shipped. Flags the room `customization:
 * {status: 'pending'}`, read back by `getPendingNarrativeCustomization`/
 * `applyNarrativeCustomization` below.
 */
export async function ensureNarrativeState(
  sceneId,
  roomId,
  { setpiece },
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room || room.narrative) return state;
  const narrative = {
    archetype: setpiece.archetype,
    name: setpiece.name,
    summary: setpiece.summary,
    playerDescription: cleanPlayerDescription(setpiece.playerDescription),
    descriptionShown: false,
    revealText: setpiece.revealText ?? null,
    npcName: setpiece.npcName ?? null,
    npcHook: setpiece.npcHook ?? null,
    options: setpiece.options ?? null,
    suggestedObjective: setpiece.suggestedObjective ?? null,
    customization: { status: "pending" },
  };
  const rooms = { ...state.rooms, [roomId]: { ...room, narrative } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * Teardown counterpart to `ensureNarrativeState` above (#62 mutation
 * reconciliation) — clears `roomId`'s own `narrative` state back to `null`
 * so a later `ensureNarrativeState` call (once a Reward/Ruin mutation
 * changes which logical room occupies this physical slot) attaches the new
 * room's own setpiece content instead of finding the old room's
 * `narrative` still set and treating it as "already attached." A no-op (no
 * persist) if that room has no `narrative` at all, the same no-op shape
 * `ensureNarrativeState` itself uses.
 */
export async function clearNarrativeState(
  sceneId,
  roomId,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room || !room.narrative) return state;
  const rooms = { ...state.rooms, [roomId]: { ...room, narrative: null } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * The narrative room whose `narrative.customization.status === 'pending'`
 * (#167), still unresolved — mirrors `getPendingPuzzleCustomization`
 * exactly, adapted for narrative's own state. Unlike puzzle/skill_challenge
 * (each tracks its own `resolved` flag on its own state object, flipped by
 * a dedicated reducer), a narrative room's resolution goes straight through
 * the shared `markRoomOutcome` path without ever touching `room.narrative`
 * itself — so "already resolved" is read off `state.history` instead, the
 * same check `ui/dungeon-app.mjs`'s own `currentRoomResolved` already
 * computes. The *only* read surface `tools/agent-loop`'s poller uses for
 * this.
 */
export function getPendingNarrativeCustomization(
  sceneId,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = Object.values(state.rooms).find(
    (r) =>
      r.narrative?.customization?.status === "pending" &&
      !state.history.some((h) => h.roomId === r.id),
  );
  if (!room) return null;
  const n = room.narrative;
  return {
    sceneId,
    roomId: room.id,
    archetype: n.archetype,
    name: n.name ?? null,
    summary: n.summary ?? null,
    playerDescription: n.playerDescription ?? null,
    revealText: n.revealText ?? null,
    npcName: n.npcName ?? null,
    npcHook: n.npcHook ?? null,
    options: n.options ?? null,
    suggestedObjective: n.suggestedObjective ?? null,
    locationTag: room.locationTag,
  };
}

/**
 * Applies an external agent's customized content to `roomId`'s own pending
 * narrative state (#167) — a no-op if that room has no narrative state at
 * all. Only ever touches display fields (name/summary plus whichever of
 * revealText/npcName/npcHook/options/suggestedObjective the archetype
 * actually uses), the same boundary `applyPuzzleCustomization`/
 * `applySkillChallengeCustomization` already draw — there's no separate
 * "mechanical" field to protect here at all, since a narrative room has no
 * mechanics beyond the single Continue action every archetype shares.
 * `options` replaces wholesale rather than merging (unlike `skillFlavor`/
 * `stageFlavor`'s key-based merge) — its two entries are a matched pair,
 * not independently addressable slots, so a partial override wouldn't mean
 * anything coherent. See module.mjs's api.applyNarrativeCustomization.
 */
export async function applyNarrativeCustomization(
  sceneId,
  roomId,
  {
    name = null,
    summary = null,
    playerDescription = null,
    revealText = null,
    npcName = null,
    npcHook = null,
    options = null,
    suggestedObjective = null,
    effect = null, // #615: untrusted; validated below
  } = {},
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room?.narrative) return state;
  const checked = validateNarrativeEffects(room.narrative.archetype, { effect, options }); // #615
  const narrative = {
    ...room.narrative,
    name: name ?? room.narrative.name,
    summary: summary ?? room.narrative.summary,
    playerDescription:
      cleanPlayerDescription(playerDescription) ??
      room.narrative.playerDescription ??
      null,
    revealText: revealText ?? room.narrative.revealText,
    npcName: npcName ?? room.narrative.npcName,
    npcHook: npcHook ?? room.narrative.npcHook,
    options: checked.options ?? room.narrative.options,
    effect: checked.effect, // #615: the room's own effect (ally), null otherwise
    suggestedObjective: suggestedObjective ?? room.narrative.suggestedObjective,
    customization: { status: "customized" },
  };
  const rooms = { ...state.rooms, [roomId]: { ...room, narrative } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * Attaches `setpiece`'s own name/summary to `roomId` as persisted
 * `room.treasure` state (#89) — a no-op if that room already has one.
 * Mirrors `ensureNarrativeState` exactly, but for treasure's own,
 * deliberately smaller field shape: a treasure setpiece has no mechanical
 * fields at all (no archetype, no revealText/npcName/npcHook/options/
 * suggestedObjective) — the gp amount and item-table draw
 * (grantTreasureReward/claimTreasureFor in ui/dungeon-app.mjs) are computed
 * entirely separately and never read this state at all, by design (this
 * exists purely for flavor text, never for anything a treasure room's real
 * reward depends on). Flags the room `customization: {status: 'pending'}`,
 * read back by `getPendingTreasureCustomization`/`applyTreasureCustomization`
 * below.
 */
export async function ensureTreasureState(
  sceneId,
  roomId,
  { setpiece },
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room || room.treasure) return state;
  const treasure = {
    name: setpiece.name,
    summary: setpiece.summary,
    customization: { status: "pending" },
  };
  const rooms = { ...state.rooms, [roomId]: { ...room, treasure } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * Teardown counterpart to `ensureTreasureState` above (#62 mutation
 * reconciliation) — clears `roomId`'s own `treasure` state back to `null`
 * so a later `ensureTreasureState` call (once a Reward/Ruin mutation
 * changes which logical room occupies this physical slot) attaches the new
 * room's own setpiece content instead of finding the old room's `treasure`
 * still set and treating it as "already attached." A no-op (no persist) if
 * that room has no `treasure` at all, the same no-op shape
 * `ensureTreasureState` itself uses.
 */
export async function clearTreasureState(
  sceneId,
  roomId,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room || !room.treasure) return state;
  const rooms = { ...state.rooms, [roomId]: { ...room, treasure: null } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/**
 * The treasure room whose `treasure.customization.status === 'pending'`
 * (#89), still unresolved — mirrors `getPendingNarrativeCustomization`
 * exactly, adapted for treasure's own smaller state (just name/summary, no
 * archetype-specific extras). A treasure room's resolution goes straight
 * through the shared `markRoomOutcome` path without ever touching
 * `room.treasure` itself — so "already resolved" is read off
 * `state.history` instead, the same check `getPendingNarrativeCustomization`
 * already uses. The *only* read surface `tools/agent-loop`'s poller uses
 * for this.
 */
export function getPendingTreasureCustomization(
  sceneId,
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = Object.values(state.rooms).find(
    (r) =>
      r.treasure?.customization?.status === "pending" &&
      !state.history.some((h) => h.roomId === r.id),
  );
  if (!room) return null;
  const t = room.treasure;
  return {
    sceneId,
    roomId: room.id,
    name: t.name ?? null,
    summary: t.summary ?? null,
    locationTag: room.locationTag,
  };
}

/**
 * Applies an external agent's customized name/summary to `roomId`'s own
 * pending treasure state (#89) — a no-op if that room has no treasure state
 * at all. Only ever touches these two display fields — there is no
 * "mechanical" field to protect here at all, by construction: a treasure
 * room's real reward (gp amount, item-table draw) is computed entirely
 * separately in ui/dungeon-app.mjs's grantTreasureReward/claimTreasureFor
 * and never reads `room.treasure`, so this can never rewrite gameplay
 * values even by accident. See module.mjs's api.applyTreasureCustomization.
 */
export async function applyTreasureCustomization(
  sceneId,
  roomId,
  { name = null, summary = null } = {},
  { settingsRef = defaultSettingsRef() } = {},
) {
  const state = getRunState(sceneId, { settingsRef });
  if (!state) return null;
  const room = state.rooms[roomId];
  if (!room?.treasure) return state;
  const treasure = {
    ...room.treasure,
    name: name ?? room.treasure.name,
    summary: summary ?? room.treasure.summary,
    customization: { status: "customized" },
  };
  const rooms = { ...state.rooms, [roomId]: { ...room, treasure } };
  const newState = { ...state, rooms };
  await persist(sceneId, newState, settingsRef);
  return newState;
}

/** #4194: a finished combat belongs to the run's current room: `dungeonSlot` is non-null and equals the run's `currentRoomId` (ids compared as strings). */
export function combatIsRunsCurrentRoom(dungeonSlot, runState) {
  return dungeonSlot != null && runState != null && runState.currentRoomId != null && String(runState.currentRoomId) === String(dungeonSlot);
}

/**
 * #4194: what `onCombatAutoResolved` does with a resolve result. Resolves the current room only when the combat's room IS the run's current room;
 * a combat of another room, or on a scene with no run, does nothing (no room resolved, no trap XP, no clock, no rest). Returns true when it resolved.
 */
export async function resolveRoomIfCurrent(result, { getRunState: runStateOf, resolveCurrentRoom: resolve }) {
  if (result?.dungeonSlot == null) return false;
  const sceneId = result.scene?.id;
  const state = sceneId != null ? runStateOf(sceneId) : null;
  if (!combatIsRunsCurrentRoom(result.dungeonSlot, state)) return false;
  await resolve(result.outcome === "victory", { scene: result.scene });
  return true;
}
