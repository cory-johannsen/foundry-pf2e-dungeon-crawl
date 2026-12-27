// #1043: turns planned terrain zones (room-terrain.mjs) into Region creation data and creates them in one call per room.
// Same registration check as createTerrainZoneRegions (encounter-scene.mjs): a missing behaviour type skips the Regions and logs.
import { planRoomTerrain, doorFaceCells } from "./room-terrain.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const TERRAIN_TYPE = `${MODULE_ID}.terrain`;

const STYLE = {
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

/**
 * Plans and creates a room's terrain Regions. `enabled` false (the world setting off, or a run without `terrainVersion`) does nothing.
 * Never throws: a failure is logged and the room is used as built. Returns how many Regions were created.
 */
export async function createRoomTerrain(scene, { enabled, seed, roomId, kind, theme, rect, faces, hasTrap = false, gridSize = 100, registeredTypes } = {}) {
  try {
    if (!enabled) return 0;
    const plan = planRoomTerrain({ seed, roomId, kind, theme, rect, doors: doorFaceCells(rect, faces), hasTrap });
    const data = buildRoomTerrainRegionData(plan, { roomId, gridSize });
    if (!data.length) return 0;
    const models = registeredTypes ?? globalThis.CONFIG?.RegionBehavior?.dataModels ?? {};
    const has = (type) => (Array.isArray(models) ? models.includes(type) : !!models[type]);
    if (!has(TERRAIN_TYPE)) {
      console.error(`${MODULE_ID} | #1043: room ${roomId}: the ${TERRAIN_TYPE} Region behavior is not registered; its terrain was not created`);
      return 0;
    }
    const made = await scene.createEmbeddedDocuments("Region", data);
    return Array.from(made ?? []).length;
  } catch (err) {
    console.error(`${MODULE_ID} | #1043: room ${roomId}: the terrain Regions could not be created`, err);
    return 0;
  }
}
