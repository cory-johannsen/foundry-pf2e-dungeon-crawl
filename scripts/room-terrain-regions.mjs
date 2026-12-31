// #1043: turns planned terrain zones (room-terrain.mjs) into Region creation data and creates them in one call per room.
// Same registration check as createTerrainZoneRegions (encounter-scene.mjs): a missing behaviour type skips the Regions and logs.
import { planRoomTerrain, planCorridorRubble, doorFaceCells } from "./room-terrain.mjs";
import { buildChasmWallData } from "./encounter-maps.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const TERRAIN_TYPE = `${MODULE_ID}.terrain`;

export const STYLE = {
  rubble: { name: "Rubble", color: "#8a7b63" },
  water: { name: "Water", color: "#2f6fb5" },
  chasm: { name: "Chasm", color: "#2a2230" },
  stone: { name: "Stone", color: "#6d6d78" },
  climbable: { name: "Climbable wall", color: "#a07f4c" },
  ceiling: { name: "Low ceiling", color: "#556070" },
};

/** One rectangle per horizontal run of cells (pixels), so a blob is a handful of shapes rather than a shape per cell. */
export function cellsToRectangles(cells, gridSize) {
  const rows = new Map();
  for (const [x, y] of cells) (rows.get(y) ?? rows.set(y, []).get(y)).push(x);
  const out = [];
  for (const [y, xs] of [...rows].sort((a, b) => a[0] - b[0])) {
    xs.sort((a, b) => a - b);
    let start = xs[0];
    let prev = xs[0];
    const flush = () => out.push({ type: "rectangle", x: start * gridSize, y: y * gridSize, width: (prev - start + 1) * gridSize, height: gridSize, rotation: 0, hole: false });
    for (const x of xs.slice(1)) {
      if (x === prev + 1) { prev = x; continue; }
      flush();
      start = x;
      prev = x;
    }
    flush();
  }
  return out;
}

/** Region data (pixels) for one room's plan; `[]` for an empty plan. Pure. */
export function buildRoomTerrainRegionData(plan, { roomId, gridSize = 100, terrainBehaviorType = TERRAIN_TYPE, moduleId = MODULE_ID } = {}) {
  return (plan?.zones ?? []).map((zone, index) => {
    const style = STYLE[zone.kind] ?? STYLE.rubble;
    const name = `${style.name}: ${roomId}`;
    const system = { kind: zone.kind };
    if (zone.kind === "water") system.submerged = zone.depth === "deep";
    return {
      name, color: style.color, visibility: 2,
      shapes: cellsToRectangles(zone.cells, gridSize),
      behaviors: [{ type: terrainBehaviorType, name, system }],
      flags: { [moduleId]: { generatedTerrain: { roomId, index } } },
    };
  });
}

/** Is the terrain Region behaviour registered? (The same check both creators make before touching the scene.) */
function terrainBehaviorRegistered(registeredTypes) {
  const models = registeredTypes ?? globalThis.CONFIG?.RegionBehavior?.dataModels ?? {};
  return Array.isArray(models) ? models.includes(TERRAIN_TYPE) : !!models[TERRAIN_TYPE];
}

/** #3955: ids of the room's chasm outline walls already on the scene (flag `generatedTerrainWall` with this roomId). */
function oldChasmWallIds(scene, roomId, moduleId = MODULE_ID) {
  return Array.from(scene?.walls ?? [])
    .filter((w) => w?.flags?.[moduleId]?.generatedTerrainWall?.roomId === roomId)
    .map((w) => w.id ?? w._id)
    .filter(Boolean);
}

/**
 * #3955: the chasm outline walls of a room's plan (movement stops, sight does not; kind "chasm" only), replacing the room's
 * old ones first so a re-run never doubles them. Two scene writes (delete, create), each failure logged and swallowed by the
 * caller's own guard. Returns how many walls were created.
 */
async function createChasmWalls(scene, plan, { roomId, gridSize }) {
  const data = (plan?.zones ?? []).flatMap((zone, zoneIndex) => (zone.kind === "chasm" ? buildChasmWallData(zone, { gridSize, moduleId: MODULE_ID, roomId, zoneIndex }) : []));
  if (!data.length) return 0;
  const stale = oldChasmWallIds(scene, roomId);
  if (stale.length) await scene.deleteEmbeddedDocuments("Wall", stale);
  const made = await scene.createEmbeddedDocuments("Wall", data);
  return Array.from(made ?? []).length;
}

/**
 * Plans and creates a room's terrain Regions, plus the outline walls of any chasm zone. `enabled` false (the world setting off,
 * or a run without `terrainVersion`) does nothing. Never throws: a failure is logged and the room is used as built (a wall
 * failure still returns the Region count). Returns how many Regions were created.
 */
export async function createRoomTerrain(scene, { enabled, seed, roomId, kind, theme, rect, faces, hasTrap = false, gridSize = 100, registeredTypes } = {}) {
  try {
    if (!enabled) return 0;
    const plan = planRoomTerrain({ seed, roomId, kind, theme, rect, doors: doorFaceCells(rect, faces), hasTrap });
    const data = buildRoomTerrainRegionData(plan, { roomId, gridSize });
    if (!data.length) return 0;
    if (!terrainBehaviorRegistered(registeredTypes)) {
      console.error(`${MODULE_ID} | #1043: room ${roomId}: the ${TERRAIN_TYPE} Region behavior is not registered; its terrain was not created`);
      return 0;
    }
    const made = await scene.createEmbeddedDocuments("Region", data);
    const count = Array.from(made ?? []).length;
    try {
      await createChasmWalls(scene, plan, { roomId, gridSize });
    } catch (err) {
      console.error(`${MODULE_ID} | #3955: room ${roomId}: the chasm outline walls could not be created`, err);
    }
    return count;
  } catch (err) {
    console.error(`${MODULE_ID} | #1043: room ${roomId}: the terrain Regions could not be created`, err);
    return 0;
  }
}

/**
 * #3955: plans and creates one corridor edge's rubble Region (25% chance, at most one patch, straight runs of 5+ cells, never a
 * door or transit cell). `segments` are what `planCorridorRubble` accepts: `[{ x1, y1, x2, y2 }]` in grid cells, inclusive ends
 * (`corridorRubbleInputs` converts a `buildEdgeCorridor` result). Same gate, one create call and registration check as
 * `createRoomTerrain`; never throws. Returns how many Regions were created.
 */
export async function createCorridorTerrain(scene, { enabled, seed, edgeId, segments, doors, transit, gridSize = 100, registeredTypes } = {}) {
  try {
    if (!enabled) return 0;
    const plan = planCorridorRubble({ seed, edgeId, segments, doors, transit });
    const data = buildRoomTerrainRegionData(plan, { roomId: edgeId, gridSize });
    if (!data.length) return 0;
    if (!terrainBehaviorRegistered(registeredTypes)) {
      console.error(`${MODULE_ID} | #3955: edge ${edgeId}: the ${TERRAIN_TYPE} Region behavior is not registered; its rubble was not created`);
      return 0;
    }
    const made = await scene.createEmbeddedDocuments("Region", data);
    return Array.from(made ?? []).length;
  } catch (err) {
    console.error(`${MODULE_ID} | #3955: edge ${edgeId}: the corridor rubble could not be created`, err);
    return 0;
  }
}

/** One `buildEdgeCorridor` segment `{ gx, gy, gw, gh }` (fractional anchors allowed) as the whole-cell run its floor tiles occupy
 * (`corridorTilesForSegments`: floor the anchor, vertical when gh >= gw, ceil(length) cells), in `planCorridorRubble`'s shape. */
function segmentRun({ gx, gy, gw, gh }) {
  const vertical = gh >= gw;
  const x = Math.floor(gx);
  const y = Math.floor(gy);
  const length = Math.max(1, Math.ceil(vertical ? gh : gw));
  return vertical ? { x1: x, y1: y, x2: x, y2: y + length - 1 } : { x1: x, y1: y, x2: x + length - 1, y2: y };
}

function runCells({ x1, y1, x2, y2 }) {
  const out = [];
  for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) out.push({ gx: x, gy: y });
  return out;
}

/** The cells on either side of a door wall `{ x1, y1, x2, y2 }` (grid units, axis-aligned): its door cell and the room cell behind it. */
function wallTouchCells({ x1, y1, x2, y2 } = {}) {
  if (![x1, y1, x2, y2].every(Number.isFinite)) return [];
  const span = (u, v) => { const lo = Math.floor(Math.min(u, v)); return [lo, Math.max(Math.ceil(Math.max(u, v)), lo + 1)]; };
  const out = [];
  if (y1 === y2) { const [lo, hi] = span(x1, x2); for (let x = lo; x < hi; x++) out.push({ gx: x, gy: y1 - 1 }, { gx: x, gy: y1 }); }
  else { const [lo, hi] = span(y1, y2); for (let y = lo; y < hi; y++) out.push({ gx: x1 - 1, gy: y }, { gx: x1, gy: y }); }
  return out;
}

/**
 * #3955: `createCorridorTerrain`'s `segments`/`doors`/`transit` from a `buildEdgeCorridor` result: the main legs as cell runs,
 * every transit crossing's cells and both door walls' neighbouring cells as cells to keep clear. Pure.
 */
export function corridorRubbleInputs({ corridorSegments = [], transitCells = [], doorWall, revealDoorWall } = {}) {
  return {
    segments: corridorSegments.map(segmentRun),
    doors: [doorWall, revealDoorWall].flatMap((w) => wallTouchCells(w)),
    transit: transitCells.flatMap((c) => (c.corridorSegments ?? []).flatMap((s) => runCells(segmentRun(s)))),
  };
}
