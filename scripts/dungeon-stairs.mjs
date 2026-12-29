// #95: interactive stairs between the levels of a multi-level dungeon.
//
// Pure helpers (pickStairsCell, stairsTileData, doorCellsFromWalls, the
// stairs-room lookup) plus the glue that adds the stairs tiles when a level
// is built (addLevelStairs) and moves the whole party between level scenes
// (useStairs). Which levels carry which stairs, and when the down-stairs may
// act, is dungeon-levels.mjs's job.
import { canUseStairs, stairsFor } from "./dungeon-levels.mjs";
import { roomRect } from "./dungeon-layout.mjs";
import { splitmix32, seedFromString } from "./prng.mjs";
import { getRunState, setChildScene } from "./dungeon-runner.mjs";
import { placePartyNearCell } from "./dungeon-scene.mjs";
import { startDungeonRun } from "./ui/dungeon-app.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const GRID_SIZE = 100;

export const STAIRS_ART = {
  down: `modules/${MODULE_ID}/assets/icons/stairs-down.svg`,
  up: `modules/${MODULE_ID}/assets/icons/stairs-up.svg`,
};

const OPPOSITE_DIRECTION = { down: "up", up: "down" };

function adjacentToAny(cell, cells) {
  return cells.some(
    (d) => Math.max(Math.abs(d.gx - cell.gx), Math.abs(d.gy - cell.gy)) <= 1,
  );
}

/**
 * A free cell of `rect` for a stairs tile: not on or adjacent to any door
 * cell, preferring the room's outer ring (out of the way of the fight at the
 * middle). Deterministic for a seed. When no cell qualifies it falls back to
 * the first cell that is at least not a door cell, then to the rect's corner.
 */
export function pickStairsCell(rect, doorCells, seed) {
  const cells = [];
  for (let gy = rect.gy; gy < rect.gy + rect.gh; gy += 1)
    for (let gx = rect.gx; gx < rect.gx + rect.gw; gx += 1) cells.push({ gx, gy });
  const clear = cells.filter((c) => !adjacentToAny(c, doorCells));
  const ring = clear.filter(
    (c) =>
      c.gx === rect.gx || c.gy === rect.gy ||
      c.gx === rect.gx + rect.gw - 1 || c.gy === rect.gy + rect.gh - 1,
  );
  const pool = ring.length ? ring : clear;
  if (pool.length) {
    const rng = splitmix32(seedFromString(`${seed}-stairs`));
    return pool[Math.floor(rng() * pool.length)];
  }
  return (
    cells.find((c) => !doorCells.some((d) => d.gx === c.gx && d.gy === c.gy)) ?? {
      gx: rect.gx,
      gy: rect.gy,
    }
  );
}

/** Tile data for a stairs icon filling one grid cell. */
export function stairsTileData(direction, cell) {
  return {
    name: direction === "down" ? "Stairs down" : "Stairs up",
    texture: { src: STAIRS_ART[direction], anchorX: 0, anchorY: 0 },
    x: cell.gx * GRID_SIZE,
    y: cell.gy * GRID_SIZE,
    width: GRID_SIZE,
    height: GRID_SIZE,
    flags: { [MODULE_ID]: { dungeonStairs: { direction } } },
  };
}

/** The grid cells either side of every door wall (walls carry pixel `c`). */
export function doorCellsFromWalls(walls) {
  const out = [];
  for (const w of walls ?? []) {
    if (!w?.door || !Array.isArray(w.c)) continue;
    const [x1, y1, x2, y2] = w.c;
    const mx = (x1 + x2) / 2 / GRID_SIZE;
    const my = (y1 + y2) / 2 / GRID_SIZE;
    // Vertical wall: the cells to its left/right; horizontal: above/below.
    if (x1 === x2) {
      const gy = Math.floor(my);
      out.push({ gx: Math.floor(mx) - 1, gy }, { gx: Math.floor(mx), gy });
    } else {
      const gx = Math.floor(mx);
      out.push({ gx, gy: Math.floor(my) - 1 }, { gx, gy: Math.floor(my) });
    }
  }
  return out;
}

/** Which room of this level holds a given stairs direction, or null. */
export function stairsRoomId(state, direction) {
  if (!canHaveStairs(state, direction)) return null;
  if (direction === "up") return "room-entry";
  return Object.values(state.rooms ?? {}).find((r) => r.isGoal)?.id ?? null;
}

function canHaveStairs(state, direction) {
  return !!stairsFor(state)[direction];
}

/** The grid cell of a scene's stairs tile in `direction`, or null. */
export function findStairsCell(scene, direction) {
  for (const t of scene?.tiles ?? []) {
    const f = t.flags?.[MODULE_ID]?.dungeonStairs ?? t.getFlag?.(MODULE_ID, "dungeonStairs");
    if (f?.direction === direction)
      return { gx: Math.round(t.x / GRID_SIZE), gy: Math.round(t.y / GRID_SIZE) };
  }
  return null;
}

/**
 * Add this level's stairs tiles (down in the goal room unless last level, up
 * in the entry room unless level 1) once its rooms and doors are built, so
 * every door cell is known. A no-op for a single-level run.
 */
export async function addLevelStairs(scene, state) {
  const walls = [...(scene.walls ?? [])];
  const doorCells = doorCellsFromWalls(walls);
  const tiles = [];
  for (const direction of ["down", "up"]) {
    const roomId = stairsRoomId(state, direction);
    if (!roomId) continue;
    const pos = state.layoutPositionByRoomId?.[roomId];
    if (!pos) continue;
    const rect = roomRect(state.seed, roomId, pos.rank, pos.col);
    const cell = pickStairsCell(rect, doorCells, `${state.seed}-${roomId}-${direction}`);
    tiles.push(stairsTileData(direction, cell));
  }
  if (tiles.length) await scene.createEmbeddedDocuments("Tile", tiles);
  return tiles;
}

/** Parents whose child level is being built right now (double-click guard). */
const building = new Set();

/** The production deps of `useStairs`; exported (#4177) so the scratch hook can run it with activation and party placement off. */
export function defaultStairsDeps() {
  return {
    getRunState,
    getScene: (id) => game.scenes.get(id),
    startDungeonRun,
    setChildScene,
    placePartyNearCell,
    activateScene: (scene) => scene.activate(),
    partyMembers: () =>
      (game.actors?.party?.members ?? []).filter((m) => m.type === "character"),
    notify: (msg) => ui.notifications?.warn(msg),
    info: (msg) => ui.notifications?.info(msg),
    localize: (key) => game.i18n.localize(key),
  };
}

/**
 * Move the whole party through the stairs on `sceneId` in `direction`.
 * Returns { status: "moved" | "locked" | "missing" | "busy", sceneId? }.
 */
export async function useStairs(sceneId, direction, { deps = defaultStairsDeps() } = {}) {
  const state = deps.getRunState(sceneId);
  if (!state || !canUseStairs(state, direction)) return { status: "locked" };
  const levels = state.levels;

  let destId;
  if (direction === "up") {
    destId = levels.parentSceneId;
    if (!destId || !deps.getScene(destId)) {
      deps.notify?.(deps.localize?.("PF2EDC.Dungeon.Stairs.LevelMissing") ?? "level missing");
      return { status: "missing" };
    }
  } else if (levels.childSceneId) {
    destId = levels.childSceneId;
    if (!deps.getScene(destId)) {
      deps.notify?.(deps.localize?.("PF2EDC.Dungeon.Stairs.LevelMissing") ?? "level missing");
      return { status: "missing" };
    }
  } else {
    if (building.has(sceneId)) return { status: "busy" };
    building.add(sceneId);
    try {
      deps.info?.(deps.localize?.("PF2EDC.Dungeon.Stairs.Generating") ?? "generating");
      const child = await deps.startDungeonRun({
        roomCount: levels.roomCount,
        traits: state.traits,
        excludeTraits: state.excludeTraits,
        previousSceneId: levels.originSceneId,
        hostUserId: state.hostUserId ?? null,
        difficulty: state.difficulty,
        environment: state.environment,
        // #4147: what the plan could not place on this level goes down with the party (the child plans it against its own rooms).
        ...(state.requiredRemainder?.length ? { requiredCreatures: state.requiredRemainder } : {}),
        levelCount: levels.levelCount,
        level: {
          levelIndex: levels.levelIndex + 1,
          parentSceneId: sceneId,
          originSceneId: levels.originSceneId,
        },
      });
      await deps.setChildScene(sceneId, child.id);
      destId = child.id;
    } finally {
      building.delete(sceneId);
    }
  }

  const dest = deps.getScene(destId);
  const destState = deps.getRunState(destId);
  // Arrive beside the matching stairs: descending lands beside the child's
  // up-stairs, ascending beside the parent's down-stairs.
  const arrivalDirection = OPPOSITE_DIRECTION[direction];
  const roomId = stairsRoomId(destState, arrivalDirection);
  const pos = roomId ? destState.layoutPositionByRoomId?.[roomId] : null;
  if (roomId && pos) {
    const rect = roomRect(destState.seed, roomId, pos.rank, pos.col);
    const cell = findStairsCell(dest, arrivalDirection) ?? { gx: rect.gx, gy: rect.gy };
    await deps.placePartyNearCell(dest, rect, cell, deps.partyMembers());
  }
  await deps.activateScene(dest);
  return { status: "moved", sceneId: destId };
}

/** Test seam: forget any in-flight builds. */
export function _resetStairsBuilding() {
  building.clear();
}
