// Encounter battle-map catalogue, seeded map/Environment choice and per-force
// Environment plan (#1296). Pure module: no Foundry globals, never throws on
// malformed input.
import { ENVIRONMENTS, normalizeEnvironmentList, seededRng } from "./environments.mjs";

/**
 * #1928: the encounter scene's fixed grid in cells. encounter-scene.mjs always builds a 1920 px wide scene of 64 px squares from
 * a 2752x1536 image; this module cannot import that Foundry-bound file, so the derivation is repeated here and a test pins it.
 */
export const ENCOUNTER_GRID_CELLS = { cols: 1920 / 64, rows: Math.floor(((1536 * 1920) / 2752) / 64) };

const isCell = (n) => typeof n === "number" && Number.isFinite(n);

/** One authored zone -> a normalized Zone, or a reason string when it is invalid (never throws). */
function parseZone(z) {
  const { cols, rows } = ENCOUNTER_GRID_CELLS;
  if (!z || typeof z !== "object" || Array.isArray(z)) return "is not an object";
  const note = typeof z.note === "string" && z.note.trim() ? { note: z.note.trim() } : {};
  // #2414: real walls along the outline unless the zone opts out (water, pits: movement stops, sight does not).
  if ("walls" in z && typeof z.walls !== "boolean") return "has a walls value that is not true or false";
  const walls = z.walls !== false;
  const hasPoints = "points" in z;
  const hasRect = ["x", "y", "w", "h"].some((k) => k in z);
  if (hasPoints && hasRect) return "has both a rectangle and polygon points";
  if (!hasPoints && !hasRect) return "has neither a rectangle (x, y, w, h) nor polygon points";
  if (hasPoints) {
    if (!Array.isArray(z.points) || z.points.length < 3) return "has fewer than three polygon points";
    for (const p of z.points) {
      if (!Array.isArray(p) || p.length !== 2 || !isCell(p[0]) || !isCell(p[1])) return "has a polygon point that is not a pair of numbers";
      if (p[0] < 0 || p[0] > cols || p[1] < 0 || p[1] > rows) return `has a polygon point outside the ${cols} by ${rows} grid`;
    }
    return { kind: "polygon", points: z.points.map((p) => [p[0], p[1]]), walls, ...note };
  }
  const { x, y, w, h } = z;
  if (![x, y, w, h].every(isCell)) return "has a rectangle coordinate that is not a number";
  if (!(w > 0) || !(h > 0)) return "has a width or height that is not above 0";
  if (x < 0 || y < 0 || x + w > cols || y + h > rows) return `is outside the ${cols} by ${rows} grid`;
  return { kind: "rect", x, y, w, h, walls, ...note };
}

/** #2740: the terrain an encounter map zone can author. */
export const TERRAIN_ZONE_KINDS = ["difficult", "greater-difficult", "water"];
const WATER_DEPTHS = ["shallow", "deep"];

/** One authored terrain zone -> a normalized zone (`zoneKind` is the terrain, `kind` stays the geometry), or a reason string. Never throws. */
function parseTerrainZone(z) {
  if (!z || typeof z !== "object" || Array.isArray(z)) return "is not an object";
  if ("walls" in z) return "has a walls value (terrain zones never make walls)";
  if (!TERRAIN_ZONE_KINDS.includes(z.kind)) return `has a kind that is not ${TERRAIN_ZONE_KINDS.join(", ")}`;
  if ("depth" in z) {
    if (z.kind !== "water") return "has a depth on a zone that is not water";
    if (!WATER_DEPTHS.includes(z.depth)) return `has a depth that is not ${WATER_DEPTHS.join(" or ")}`;
  }
  const { kind: zoneKind, depth, ...geometry } = z;
  const parsed = parseZone(geometry);
  if (typeof parsed === "string") return parsed;
  const { walls: _walls, ...rest } = parsed;
  return { ...rest, zoneKind, ...(depth ? { depth } : {}) };
}

/**
 * Parse raw catalogue JSON into MapEntry[] plus the problems found (#1928). Drops malformed entries and unknown
 * Environments; a bad forbidden zone drops only that zone (each reported as `map <id>: forbidden zone <index>[ (<note>)]: <reason>`).
 */
export function parseCatalogueWithProblems(raw) {
  const maps = [];
  const problems = [];
  if (!Array.isArray(raw)) return { maps, problems };
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const { id, file } = e;
    if (typeof id !== "string" || !id || typeof file !== "string" || !file) continue;
    const environments = normalizeEnvironmentList(e.environments);
    if (!environments) continue;
    const forbiddenZones = [];
    if (e.forbiddenZones !== undefined) {
      if (!Array.isArray(e.forbiddenZones)) problems.push(`map ${id}: forbiddenZones is not an array; ignored`);
      else {
        e.forbiddenZones.forEach((z, index) => {
          const parsed = parseZone(z);
          if (typeof parsed === "string") {
            const note = typeof z?.note === "string" && z.note.trim() ? ` (${z.note.trim()})` : "";
            problems.push(`map ${id}: forbidden zone ${index}${note}: ${parsed}`);
          } else forbiddenZones.push(parsed);
        });
      }
    }
    const terrainZones = [];
    if (e.terrainZones !== undefined) {
      if (!Array.isArray(e.terrainZones)) problems.push(`map ${id}: terrainZones is not an array; ignored`);
      else {
        e.terrainZones.forEach((z, index) => {
          const parsed = parseTerrainZone(z);
          if (typeof parsed === "string") {
            const note = typeof z?.note === "string" && z.note.trim() ? ` (${z.note.trim()})` : "";
            problems.push(`map ${id}: terrain zone ${index}${note}: ${parsed}`); // #2740
          } else terrainZones.push(parsed);
        });
      }
    }
    maps.push({
      id,
      label: typeof e.label === "string" && e.label ? e.label : id,
      file,
      environments,
      axis: e.axis === "horizontal" || e.axis === "vertical" ? e.axis : null,
      forbiddenZones,
      terrainZones,
    });
  }
  return { maps, problems };
}

/** Parse raw catalogue JSON into MapEntry[]; see parseCatalogueWithProblems. */
export function parseCatalogue(raw) {
  return parseCatalogueWithProblems(raw).maps;
}

/**
 * #1928: Region creation data (pixels) for a map's forbidden zones: one Region per zone carrying this module's Terrain
 * behavior at kind "forbidden", so AI movement routes around the solid art (#1843). Pure; `[]` for a map without zones.
 * The zone's own index goes in a module flag so a Region can be traced back to its authored zone.
 */
export function buildForbiddenRegionData(map, { gridSize = 64, behaviorType = "pf2e-dungeon-crawl.terrain", moduleId = "pf2e-dungeon-crawl" } = {}) {
  const zones = Array.isArray(map?.forbiddenZones) ? map.forbiddenZones : [];
  const px = (cells) => cells * gridSize;
  return zones.map((zone, index) => {
    const name = `Forbidden: ${zone.note || map.label || map.id}`;
    const shape = zone.kind === "polygon"
      ? { type: "polygon", points: zone.points.flatMap(([x, y]) => [px(x), px(y)]), hole: false }
      : { type: "rectangle", x: px(zone.x), y: px(zone.y), width: px(zone.w), height: px(zone.h), rotation: 0, hole: false };
    return {
      name,
      color: "#8f3a3a",
      visibility: 2,
      shapes: [shape],
      behaviors: [{ type: behaviorType, name, system: { kind: "forbidden" } }],
      flags: { [moduleId]: { encounterForbiddenZone: { mapId: map.id, index } } },
    };
  });
}

export const TERRAIN_ZONE_STYLE = {
  difficult: { prefix: "Difficult", color: "#b8862b" },
  "greater-difficult": { prefix: "Greater difficult", color: "#a14a1e" },
  water: { prefix: "Water", color: "#2f6fb5" },
};

/**
 * #2740: Region creation data (pixels) for a map's terrain zones. Difficulty is the system's `environmentFeature` behaviour
 * (`system.terrain.difficult` 1 or 2); water is this module's Terrain behaviour at kind "water" (`submerged` for deep), so
 * `terrainAt` and the swim rules read them with no code of their own. Pure; `[]` for a map without zones. Each Region carries
 * `encounterTerrainZone: { mapId, index }` (the index in the authored array).
 */
export function buildTerrainZoneRegionData(map, { gridSize = 64, terrainBehaviorType = "pf2e-dungeon-crawl.terrain", moduleId = "pf2e-dungeon-crawl" } = {}) {
  const zones = Array.isArray(map?.terrainZones) ? map.terrainZones : [];
  const px = (cells) => cells * gridSize;
  return zones.map((zone, index) => {
    const style = TERRAIN_ZONE_STYLE[zone.zoneKind];
    const name = `${style.prefix}: ${zone.note || map.label || map.id}`;
    const shape = zone.kind === "polygon"
      ? { type: "polygon", points: zone.points.flatMap(([x, y]) => [px(x), px(y)]), hole: false }
      : { type: "rectangle", x: px(zone.x), y: px(zone.y), width: px(zone.w), height: px(zone.h), rotation: 0, hole: false };
    const behavior = zone.zoneKind === "water"
      ? { type: terrainBehaviorType, name, system: { kind: "water", submerged: zone.depth === "deep" } }
      : { type: "environmentFeature", name, system: { terrain: { difficult: zone.zoneKind === "greater-difficult" ? 2 : 1 } } };
    return { name, color: style.color, visibility: 2, shapes: [shape], behaviors: [behavior], flags: { [moduleId]: { encounterTerrainZone: { mapId: map.id, index } } } };
  });
}

/**
 * #2414: Wall creation data (pixels) for a map's forbidden zones: one segment per outline edge (a rectangle four, a polygon one
 * per point pair, closed) for every zone whose `walls` is not false, so sight and movement stop at solid art as well as the
 * Terrain Region steering the AI. Same shape as dungeon-scene.mjs's wallDoc (numeric CONST.WALL_* enums, read at call time:
 * this module stays Foundry-free, so a missing CONST falls back to Foundry's NORMAL/NONE/CLOSED values 20/20/0/0).
 * Pure; `[]` for a map without zones. Each wall carries its zone's index in a module flag.
 */
export function buildZoneWallData(map, { gridSize = 64, moduleId = "pf2e-dungeon-crawl" } = {}) {
  const zones = Array.isArray(map?.forbiddenZones) ? map.forbiddenZones : [];
  const C = globalThis.CONST;
  const move = C?.WALL_MOVEMENT_TYPES?.NORMAL ?? 20;
  const sight = C?.WALL_SENSE_TYPES?.NORMAL ?? 20;
  const door = C?.WALL_DOOR_TYPES?.NONE ?? 0;
  const ds = C?.WALL_DOOR_STATES?.CLOSED ?? 0;
  const out = [];
  zones.forEach((zone, index) => {
    if (zone.walls === false) return;
    const corners = zone.kind === "polygon"
      ? zone.points
      : [[zone.x, zone.y], [zone.x + zone.w, zone.y], [zone.x + zone.w, zone.y + zone.h], [zone.x, zone.y + zone.h]];
    corners.forEach(([x1, y1], i) => {
      const [x2, y2] = corners[(i + 1) % corners.length];
      out.push({
        c: [x1 * gridSize, y1 * gridSize, x2 * gridSize, y2 * gridSize],
        move, sight, door, ds,
        flags: { [moduleId]: { encounterZoneWall: { mapId: map.id, index } } },
      });
    });
  });
  return out;
}

/**
 * #3955: Wall creation data (pixels) for one generated chasm zone: one wall per MERGED outline edge. The outline is the
 * boundary of the zone's cell set (a cell edge with no zone cell on the other side, so a hole in the zone gets its own
 * outline too); collinear runs are joined into one wall, so a rectangular chasm is four walls. Movement stops (NORMAL);
 * sight, light and sound pass (NONE: a chasm is an open drop, unlike buildZoneWallData's solid-art walls); no door.
 * `zone.cells` are `[gx, gy]` pairs (planner output) or `{ gx, gy }`. Enums are Foundry 14's CONST.EDGE_SENSE_TYPES /
 * WALL_MOVEMENT_TYPES / WALL_DOOR_TYPES / WALL_DOOR_STATES, read at call time (this module stays Foundry-free, so a missing
 * CONST falls back to their values 20 / 0 / 0 / 0). Pure; `[]` for a zone with no cells. Each wall carries
 * `{ roomId, zoneIndex }` in the module's `generatedTerrainWall` flag so a re-run can find and replace them.
 */
export function buildChasmWallData(zone, { gridSize = 100, moduleId = "pf2e-dungeon-crawl", roomId = null, zoneIndex = 0 } = {}) {
  const cells = (Array.isArray(zone?.cells) ? zone.cells : []).map((c) => (Array.isArray(c) ? c : [c.gx, c.gy]));
  if (!cells.length) return [];
  const set = new Set(cells.map(([x, y]) => `${x},${y}`));
  const has = (x, y) => set.has(`${x},${y}`);
  const C = globalThis.CONST;
  const move = C?.WALL_MOVEMENT_TYPES?.NORMAL ?? 20;
  const none = C?.EDGE_SENSE_TYPES?.NONE ?? 0;
  const door = C?.WALL_DOOR_TYPES?.NONE ?? 0;
  const ds = C?.WALL_DOOR_STATES?.CLOSED ?? 0;
  // unit boundary edges grouped by their line: horizontal "y" -> [x starts], vertical "x" -> [y starts]
  const horizontal = new Map();
  const vertical = new Map();
  const add = (map, line, at) => (map.get(line) ?? map.set(line, []).get(line)).push(at);
  for (const [x, y] of cells) {
    if (!has(x, y - 1)) add(horizontal, y, x);
    if (!has(x, y + 1)) add(horizontal, y + 1, x);
    if (!has(x - 1, y)) add(vertical, x, y);
    if (!has(x + 1, y)) add(vertical, x + 1, y);
  }
  const out = [];
  const runs = (map, emit) => {
    for (const [line, starts] of [...map].sort((a, b) => a[0] - b[0])) {
      starts.sort((a, b) => a - b);
      let from = starts[0];
      let prev = starts[0];
      for (const at of starts.slice(1)) {
        if (at === prev + 1) { prev = at; continue; }
        emit(line, from, prev + 1);
        from = at;
        prev = at;
      }
      emit(line, from, prev + 1);
    }
  };
  const wall = (x1, y1, x2, y2) => ({
    c: [x1 * gridSize, y1 * gridSize, x2 * gridSize, y2 * gridSize],
    move, sight: none, light: none, sound: none, door, ds,
    flags: { [moduleId]: { generatedTerrainWall: { roomId, zoneIndex } } },
  });
  runs(horizontal, (y, x1, x2) => out.push(wall(x1, y, x2, y)));
  runs(vertical, (x, y1, y2) => out.push(wall(x, y1, x, y2)));
  return out;
}

export function mapsForEnvironment(catalogue, env) {
  return (Array.isArray(catalogue) ? catalogue : []).filter((m) => m.environments.includes(env));
}

/** Environments that have at least one map, in ENVIRONMENTS order. */
export function environmentsWithMaps(catalogue) {
  return ENVIRONMENTS.filter((e) => mapsForEnvironment(catalogue, e).length > 0);
}

function pick(list, rng) {
  return list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
}

/** Choose a scene map and its Environment; null when nothing qualifies. Deterministic per seed. */
export function chooseSceneMap({ catalogue, environments, mapId, seed } = {}) {
  const cat = Array.isArray(catalogue) ? catalogue : [];
  const envs = normalizeEnvironmentList(environments) ?? [];
  const rng = seededRng(seed ?? "");
  if (mapId) {
    const map = cat.find((m) => m.id === mapId);
    if (!map) return null;
    const shared = map.environments.filter((e) => envs.includes(e));
    return { map, environment: pick(shared.length ? shared : map.environments, rng) };
  }
  const withMaps = envs.filter((e) => mapsForEnvironment(cat, e).length > 0);
  if (!withMaps.length) return null;
  const environment = pick(withMaps, rng);
  return { map: pick(mapsForEnvironment(cat, environment), rng), environment };
}

/** Per-force Environment filter lists; null means no filter.
 * The first force without an override gets [sceneEnvironment]; the rest get the ticked list. */
export function planForceEnvironments({ tickedEnvironments, sceneEnvironment, forceOverrides } = {}) {
  const ticked = normalizeEnvironmentList(tickedEnvironments);
  const overrides = Array.isArray(forceOverrides) ? forceOverrides : [];
  let sceneAssigned = !sceneEnvironment;
  return overrides.map((o) => {
    const own = normalizeEnvironmentList(o);
    if (own) return own;
    if (!sceneAssigned) {
      sceneAssigned = true;
      return [sceneEnvironment];
    }
    return ticked ? [...ticked] : null;
  });
}

export const EDGES = ["top", "bottom", "left", "right"];
const OPPOSITE = { top: "bottom", bottom: "top", left: "right", right: "left" };

/** The edge facing `edge`; unknown input falls back to "right". */
export function oppositeEdge(edge) {
  return OPPOSITE[edge] ?? "right";
}

/** Seeded party edge (restricted by map axis); the enemy takes the opposite edge. */
export function chooseEdges({ seed, axis } = {}) {
  const allowed = axis === "horizontal" ? ["left", "right"]
    : axis === "vertical" ? ["top", "bottom"]
    : EDGES;
  const party = allowed[Math.floor(seededRng(`edges:${seed ?? ""}`)() * allowed.length)] ?? allowed[0];
  return { party, enemy: oppositeEdge(party) };
}

/** Pixel rectangle along `edge`, depthSquares deep, inset from the scene border. */
export function edgeStrip({ edge, sceneWidth, sceneHeight, gridSize, depthSquares = 3, insetSquares = 1 } = {}) {
  const g = gridSize > 0 ? gridSize : 64;
  const w = sceneWidth > 0 ? sceneWidth : 0;
  const h = sceneHeight > 0 ? sceneHeight : 0;
  const inset = insetSquares * g;
  const depth = depthSquares * g;
  const spanX = Math.max(0, w - 2 * inset);
  const spanY = Math.max(0, h - 2 * inset);
  switch (edge) {
    case "left": return { x: inset, y: inset, width: depth, height: spanY };
    case "top": return { x: inset, y: inset, width: spanX, height: depth };
    case "bottom": return { x: inset, y: Math.max(0, h - inset - depth), width: spanX, height: depth };
    case "right":
    default: return { x: Math.max(0, w - inset - depth), y: inset, width: depth, height: spanY };
  }
}
