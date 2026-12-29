/**
 * #4177: TEST/VERIFICATION hook `module.api.testing.{startDungeon, descendDungeon, deleteScratchDungeon}` (GM only). It lets the verifier build a dungeon on a SCRATCH scene,
 * force a named table trap, descend the stairs and delete what it made, without touching the owner's real dungeon, party, actors or combats.
 *
 * Safety comes from what the hook can touch, not from a setting:
 *  - `startDungeon` creates a NEW scene named `zz-scratch <runId>` carrying the scene flag `scratch: { runId, createdAt, actorIds }` (through startDungeonRun's `scratch` option, which
 *    skips exactly the party-facing steps: placePartyInRoom, scene.activate, unpauseIfGmLessRun, focusCameraOnRoom). Caps: <= 3 levels, <= 12 rooms per level, <= 2 scratch dungeons.
 *    It never starts a combat and makes no agent-service (external LLM) call: room customizations stay pending unless `fulfillCustomizations: true` is passed (the verifier needs the owner's OK). The world's actor ids are snapshotted first; the NEW non-party actors with a token in the scratch scene are recorded in `scratch.actorIds`.
 *  - `forceTrap` is DETERMINISTIC (scratch-force-trap.mjs): the first eligible room whose site fits the trap takes it whatever the 1/12 roll says, and the result carries `forced` and
 *    `forcedReason` (it never fails silently); when no room can take it `forced` is false and the reason says why.
 *  - `deleteScratchDungeon` throws unless the scene carries the flag AND the name prefix. It deletes only the recorded actor ids (one with a token on a scene OUTSIDE the chain is kept,
 *    and a character or party actor is never deleted), only combats whose scene is IN the chain, and the chain's scenes (deepest first, only flagged ones of the same run). It never
 *    runs the dungeon teardown or the loose-NPC sweep (they activate the origin scene, heal the party and delete every non-party actor with a token in the scene), activates nothing,
 *    writes no setting, and returns `game.combats.size` before and after (#4145).
 *
 * #4182: `startDungeon({ combatRooms: 0 })` builds a run with ZERO combat rooms (the NoCombatRoom notice); `retryBuild(sceneId, { roomId? })` deletes one combat room's non-trap scratch tokens and re-runs the
 * real room builder against the SAME stored required-enemies plan, returning the pin counts before and after; a delete WAITS for every build or retry still running on its run (an in-flight registry,
 * runId -> promises), and a build that fails still records the actors it made, so none is left behind.
 *
 * Every collaborator is injected by module.mjs (`deps`), so this leaf imports no production module and no combat module (#2388). `game` is read only inside the calls.
 */

const MODULE_ID = "pf2e-dungeon-crawl";
export const SCRATCH_PREFIX = "zz-scratch";
export const MAX_SCRATCH_LEVELS = 3;
export const MAX_SCRATCH_ROOMS = 12;
export const MAX_SCRATCH_DUNGEONS = 2;
const MIN_ROOMS = 2; // the Start form's own minimum

const listOf = (c) => {
  try {
    return Array.from(c?.contents ?? c ?? []);
  } catch {
    return [];
  }
};
const sizeOf = (c) => (typeof c?.size === "number" ? c.size : listOf(c).length);
const flagOf = (doc, key) => {
  try {
    return doc?.flags?.[MODULE_ID]?.[key] ?? doc?.getFlag?.(MODULE_ID, key) ?? undefined;
  } catch {
    return undefined;
  }
};
const scratchFlagOf = (scene) => {
  const f = flagOf(scene, "scratch");
  return f && typeof f === "object" && typeof f.runId === "string" && f.runId ? f : null;
};

/** The scene carries the `scratch` flag (with a runId) AND the `zz-scratch` name prefix. Either alone is not a scratch scene. */
export function isScratchScene(scene) {
  return !!scratchFlagOf(scene) && String(scene?.name ?? "").startsWith(SCRATCH_PREFIX);
}

const assertGM = () => {
  if (!globalThis.game?.user?.isGM) throw new Error("module.api.testing is for the GM only");
};
const intIn = (value, min, max, label) => {
  const n = typeof value === "number" ? value : Number.NaN;
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${label} must be a whole number from ${min} to ${max} (got ${String(value)})`);
  return n;
};
/** `combatRooms` is `0` (a run with no combat room) or left out; anything else is refused before a thing is built. */
const noCombatRoomsOf = (value) => {
  if (value === undefined) return false;
  if (value === 0) return true;
  throw new Error(`combatRooms must be 0 (a run with no combat room) or left out (got ${String(value)})`);
};
const packOf = (actor) => {
  const m = /^Compendium\.([^.]+\.[^.]+)\./.exec(String(actor?._stats?.compendiumSource ?? actor?.flags?.core?.sourceId ?? ""));
  return m ? m[1] : undefined;
};
const isCombatSlotToken = (t, roomId) => flagOf(t, "dungeonSlot") === roomId && !flagOf(t, "trapHazard");
const sceneIdOfCombat = (combat) => combat?.scene?.id ?? combat?.sceneId ?? null;

export function createScratchDungeonApi(deps) {
  let inFlight = 0; // builds started and not yet finished: counted with the scenes so two racing calls cannot exceed the cap

  const running = new Map(); // runId -> Set of promises of builds/retries still running
  const deleting = new Set(); // runIds whose delete has begun: no new build starts on them
  /** Runs `fn` as an in-flight job of `runId`, so a delete waits for it. */
  async function track(runId, fn) {
    if (deleting.has(runId)) throw new Error(`scratch run ${runId} is being deleted: nothing may be built on it`);
    const job = Promise.resolve().then(fn);
    const set = running.get(runId) ?? new Set();
    running.set(runId, set);
    set.add(job);
    try {
      return await job;
    } finally {
      set.delete(job);
      if (!set.size) running.delete(runId);
    }
  }
  const settled = (runId) => Promise.allSettled([...(running.get(runId) ?? [])]);

  const scratchScenes = () => listOf(game.scenes).filter(isScratchScene);
  const presentRunIds = () => new Set(scratchScenes().map((s) => scratchFlagOf(s).runId));

  /** Records the new non-party actors that have a token in `scene` (not in `before`) on the scene's own `scratch.actorIds`. */
  async function recordActors(scene, before) {
    const flag = scratchFlagOf(scene);
    if (!flag) return;
    const known = new Set(flag.actorIds ?? []);
    for (const token of listOf(scene.tokens)) {
      const id = token?.actorId ?? token?.actor?.id;
      if (!id || before.has(id) || known.has(id)) continue;
      const actor = game.actors?.get?.(id);
      if (!actor || actor.type === "character" || actor.type === "party") continue;
      known.add(id);
    }
    await scene.setFlag(MODULE_ID, "scratch", { ...flag, actorIds: [...known] });
  }

  /** Records the new actors of EVERY scene of the run (a failed or partial build too). Never throws: a record that cannot be written must not hide the build's own error. */
  async function recordRun(runId, before) {
    for (const scene of scratchScenes().filter((s) => scratchFlagOf(s).runId === runId)) {
      try {
        await recordActors(scene, before);
      } catch {
        /* the flag write failed: the delete's heuristics are the verifier's fallback */
      }
    }
  }

  const actorIdsNow = () => new Set(listOf(game.actors).map((a) => a.id));

  function trapsOf(scene) {
    const out = [];
    for (const token of listOf(scene.tokens)) {
      if (!flagOf(token, "trapHazard")) continue;
      const actor = token.actor ?? game.actors?.get?.(token.actorId);
      const name = actor?.name ?? token.name ?? null;
      const placement = deps.placementFor?.({ name, pack: packOf(actor) }) ?? null;
      const wall = flagOf(token, "trapDoorWallId");
      out.push({
        slot: flagOf(token, "dungeonSlot") ?? null,
        name,
        placement: placement?.tag ?? null,
        trigger: deps.triggerOf?.(actor) ?? "walk",
        trapDoorWallId: wall ?? null,
      });
    }
    return out;
  }

  /** #4177: `{ forced, forcedReason }` when the run forces a trap (never silent: a trap that could not land says why), else nothing. */
  function forcedFields(scene, forceTrap) {
    if (!forceTrap) return {};
    return deps.forcedReportOf(scene, forceTrap, deps.placementFor?.({ name: forceTrap.name, pack: forceTrap.pack }) ?? null);
  }

  async function startDungeon(opts = {}) {
    assertGM();
    const levelCount = intIn(opts.levelCount ?? 1, 1, MAX_SCRATCH_LEVELS, "levelCount");
    const roomCount = intIn(opts.roomCount ?? 4, MIN_ROOMS, MAX_SCRATCH_ROOMS, "roomCount");
    const noCombatRooms = noCombatRoomsOf(opts.combatRooms);
    if (presentRunIds().size + inFlight >= MAX_SCRATCH_DUNGEONS) throw new Error(`at most ${MAX_SCRATCH_DUNGEONS} scratch dungeons may exist at once: delete one first`);
    inFlight += 1; // counted before the first await
    try {
      let forceTrap = null;
      if (opts.forceTrap !== undefined && opts.forceTrap !== null) {
        const name = opts.forceTrap?.name;
        if (typeof name !== "string" || !name) throw new Error("forceTrap needs a name");
        await deps.loadTrapPlacementTable();
        if (!deps.placementFor({ name, pack: opts.forceTrap.pack })) throw new Error(`forceTrap "${name}" has no on row in the trap placement table (or the table did not load)`);
        forceTrap = { name, ...(opts.forceTrap.pack ? { pack: opts.forceTrap.pack } : {}) };
      }
      const runId = String(deps.randomID?.() ?? globalThis.foundry?.utils?.randomID?.(8));
      const combatsBefore = sizeOf(game.combats);
      const before = actorIdsNow();
      return await track(runId, async () => {
        let scene = null;
        try {
          scene = await deps.startDungeonRun({
            roomCount,
            traits: [],
            excludeTraits: [],
            previousSceneId: null,
            hostUserId: null,
            difficulty: opts.difficulty ?? "moderate",
            environment: opts.environment ?? null,
            levelCount,
            requiredCreatures: Array.isArray(opts.requiredEnemies) ? opts.requiredEnemies : [],
            ...(opts.seed ? { seed: String(opts.seed) } : {}),
            scratch: { runId, forceTrap, fulfillCustomizations: opts.fulfillCustomizations === true, ...(noCombatRooms ? { noCombatRooms: true } : {}) },
          });
        } finally {
          await recordRun(runId, before); // also after a failed build: the actors it made before failing are recorded, so a delete removes them
        }
        return {
          sceneId: scene.id,
          runId,
          seed: deps.getRunState(scene.id)?.seed ?? null,
          levels: levelCount,
          combatRooms: Object.values(deps.getRunState(scene.id)?.rooms ?? {}).filter((r) => r?.kind === "combat").length,
          traps: trapsOf(scene),
          ...forcedFields(scene, forceTrap),
          combatsBefore,
          combatsAfter: sizeOf(game.combats),
        };
      });
    } finally {
      inFlight -= 1;
    }
  }

  async function descendDungeon(sceneId) {
    assertGM();
    const scene = game.scenes?.get?.(sceneId);
    if (!scene || !isScratchScene(scene)) throw new Error(`${String(sceneId)} is not a scratch dungeon scene`);
    const runId = scratchFlagOf(scene).runId;
    return track(runId, async () => {
      const state = deps.getRunState(sceneId);
      if (!state) throw new Error(`scratch scene ${sceneId} has no run`);
      const hadChild = !!state.levels?.childSceneId && !!game.scenes.get(state.levels.childSceneId);
      if (state.levels && !state.levels.goalResolved) await deps.replaceRunState(sceneId, deps.withGoalResolved(state)); // no XP or loot: the flag alone opens the stairs
      const before = actorIdsNow();
      const stairs = deps.defaultStairsDeps();
      const scratch = state.scratch ?? { runId, forceTrap: null, fulfillCustomizations: false };
      let result;
      try {
        result = await deps.useStairs(sceneId, "down", {
          deps: {
            ...stairs,
            activateScene: async () => {}, // the party is not moved
            placePartyNearCell: async () => {},
            startDungeonRun: (args) => stairs.startDungeonRun({ ...args, scratch: { runId: scratch.runId, forceTrap: scratch.forceTrap ?? null, fulfillCustomizations: scratch.fulfillCustomizations === true, ...(scratch.noCombatRooms === true ? { noCombatRooms: true } : {}) } }),
          },
        });
      } finally {
        if (!hadChild) await recordRun(runId, before); // also after a failed build (#4182)
      }
      if (result?.status !== "moved") return { sceneId: null, requiredRemainder: state.requiredRemainder ?? [], status: result?.status ?? "locked" };
      return {
        sceneId: result.sceneId,
        requiredRemainder: state.requiredRemainder ?? [],
        childRequiredRemainder: deps.getRunState(result.sceneId)?.requiredRemainder ?? [],
        ...(game.scenes.get(result.sceneId) ? forcedFields(game.scenes.get(result.sceneId), deps.getRunState(result.sceneId)?.scratch?.forceTrap ?? null) : {}),
        status: hadChild ? "exists" : "built",
      };
    });
  }

  /** Counts the pinned creatures standing in `roomId`'s encounter, by pin name (a token's actor name, or its compendium id), as `{ name: n }`. */
  function pinCountsIn(scene, roomId, pins) {
    const out = Object.fromEntries(pins.map((p) => [p.name, 0]));
    for (const token of listOf(scene.tokens)) {
      if (!isCombatSlotToken(token, roomId)) continue;
      const actor = token.actor ?? game.actors?.get?.(token.actorId);
      const source = String(actor?._stats?.compendiumSource ?? actor?.flags?.core?.sourceId ?? "");
      for (const p of pins) if (actor?.name === p.name || source.endsWith(`.${p.id}`)) out[p.name] += 1;
    }
    return out;
  }

  /**
   * #4182: re-runs the real room builder for ONE combat room of a scratch run against the SAME stored plan (`state.requiredByRoom`), after deleting that room's own non-trap tokens
   * (recorded) so the builder's "slot not populated" branch is reached, the one a failed encounter build, and the combat-recovery button, take. Door unlocking is off.
   */
  async function retryBuild(sceneId, opts = {}) {
    assertGM();
    const scene = game.scenes?.get?.(sceneId);
    if (!scene || !isScratchScene(scene)) throw new Error(`${String(sceneId)} is not a scratch dungeon scene (it needs the scratch flag AND the ${SCRATCH_PREFIX} name prefix): nothing was changed`);
    const runId = scratchFlagOf(scene).runId;
    return track(runId, async () => {
      const state = deps.getRunState(sceneId);
      if (!state?.rooms) throw new Error(`scratch scene ${sceneId} has no run`);
      const planned = state.requiredByRoom ?? {};
      const roomId = opts.roomId ?? Object.keys(planned).find((id) => state.rooms[id]?.kind === "combat");
      const room = roomId ? state.rooms[roomId] : null;
      if (!room) throw new Error(`room ${String(roomId)} is not in the run of ${sceneId}`);
      if (room.kind !== "combat") throw new Error(`room ${roomId} is not a combat room (${String(room.kind)})`);
      const pos = state.layoutPositionByRoomId?.[roomId];
      if (!pos) throw new Error(`room ${roomId} has no layout position`);
      const pins = planned[roomId] ?? [];
      const planJson = JSON.stringify(state.requiredByRoom ?? null);
      const combatsBefore = sizeOf(game.combats);
      const beforeActors = actorIdsNow();
      const stale = listOf(scene.tokens).filter((t) => isCombatSlotToken(t, roomId)).map((t) => t.id);
      const beforePins = pinCountsIn(scene, roomId, pins);
      if (stale.length) await scene.deleteEmbeddedDocuments("Token", stale);
      try {
        await deps.buildRoom(scene, state, room, {
          rank: pos.rank,
          col: pos.col,
          childIds: state.edges?.[roomId] ?? [],
          hiddenChildId: state.hiddenEdges?.[roomId]?.[0] ?? null,
          unlock: false,
        });
      } finally {
        await recordRun(runId, beforeActors); // also after a failed rebuild
      }
      const after = deps.getRunState(sceneId);
      return {
        roomId,
        planned: pins,
        deletedTokens: stale,
        before: { pins: beforePins, tokens: stale.length },
        after: { pins: pinCountsIn(scene, roomId, pins), tokens: listOf(scene.tokens).filter((t) => isCombatSlotToken(t, roomId)).length },
        planUnchanged: JSON.stringify(after?.requiredByRoom ?? null) === planJson,
        combatsBefore,
        combatsAfter: sizeOf(game.combats),
      };
    });
  }

  async function deleteScratchDungeon(sceneId) {
    assertGM();
    const root = game.scenes?.get?.(sceneId);
    if (!root || !isScratchScene(root)) throw new Error(`${String(sceneId)} is not a scratch dungeon scene (it needs the scratch flag AND the ${SCRATCH_PREFIX} name prefix): nothing was deleted`);
    const runId = scratchFlagOf(root).runId;
    // #4182: a build or retry still running on this run would create actors after (or while) the delete reads the record: WAIT for it (it records what it made, also when it fails), and let nothing new start
    deleting.add(runId);
    try {
      await settled(runId);
      return await deleteChain(root, runId);
    } finally {
      deleting.delete(runId);
    }
  }

  async function deleteChain(root, runId) {
    const sceneId = root.id;
    const allRuns = deps.getAllRunStates() ?? {};
    const linked = deps.chainWithOrphans(deps.levelChain((id) => allRuns[id] ?? null, sceneId), allRuns);
    // the chain: linked scenes, then any other scratch scene of the same run; only flagged ones with the same runId are ever deleted
    const ids = [...new Set([...linked, sceneId, ...scratchScenes().filter((s) => scratchFlagOf(s).runId === runId).map((s) => s.id)])];
    const chain = ids.map((id) => game.scenes.get(id)).filter((s) => s && isScratchScene(s) && scratchFlagOf(s).runId === runId);
    const chainIds = new Set(chain.map((s) => s.id));
    const combatsBefore = sizeOf(game.combats);
    const result = { deletedScenes: [], deletedActors: [], keptActors: [], deletedCombats: [], errors: [], combatsBefore, combatsAfter: combatsBefore };
    const attempt = async (what, fn) => {
      try {
        await fn();
        return true;
      } catch (err) {
        result.errors.push(`${what}: ${err?.message ?? err}`);
        return false;
      }
    };

    // 1. prune every chain run entry first, so the deleteScene hook finds nothing to sweep
    for (const scene of chain) await attempt(`abandon ${scene.id}`, () => deps.abandonRun({ sceneId: scene.id }));

    // 2. only the recorded actors; one with a token on a scene outside the chain is kept
    const recorded = [...new Set(chain.flatMap((s) => scratchFlagOf(s).actorIds ?? []))];
    const outsideTokenActors = new Set();
    for (const scene of listOf(game.scenes)) {
      if (chainIds.has(scene.id)) continue;
      for (const token of listOf(scene.tokens)) if (token?.actorId) outsideTokenActors.add(token.actorId);
    }
    for (const id of recorded) {
      const actor = game.actors?.get?.(id);
      if (!actor) continue; // already gone
      if (actor.type === "character" || actor.type === "party" || outsideTokenActors.has(id)) {
        result.keptActors.push(id);
        continue;
      }
      if (await attempt(`actor ${id}`, () => actor.delete())) result.deletedActors.push(id);
    }

    // 3. only the combats whose scene is in the chain
    for (const combat of listOf(game.combats)) {
      if (!chainIds.has(sceneIdOfCombat(combat))) continue;
      if (await attempt(`combat ${combat.id}`, () => combat.delete())) result.deletedCombats.push(combat.id);
    }

    // 4. the scenes, deepest first
    for (const scene of [...chain].reverse()) {
      if (await attempt(`scene ${scene.id}`, () => scene.delete())) result.deletedScenes.push(scene.id);
    }
    result.combatsAfter = sizeOf(game.combats);
    return result;
  }

  return { startDungeon, descendDungeon, retryBuild, deleteScratchDungeon };
}
