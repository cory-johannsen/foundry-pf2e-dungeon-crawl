// #1043: a seeded, pure planner for generated terrain (rubble, water, chasms, stone, climbable chasm walls, ceilings).
// Cell coordinates only (grid cells, absolute); no Foundry global, no scene read. It draws from its OWN PRNG stream
// (`${seed}|${roomId}|terrain`), never the layout's main sequence, so adding terrain cannot shift a room's walls, doors or
// encounters, and the same seed always gives the same terrain. Imports only prng.mjs (a leaf).
import { splitmix32, seedFromString } from "./prng.mjs";

/** Stamped on every NEW run (`terrainVersion`); a run without it, or with the world setting off, gets no generated terrain. */
export const NEW_RUN_TERRAIN_VERSION = 1;

/** Terrain kinds that stop a walker (deep water, a chasm, stone): never on a door, its ring, the centre or a reserved cell, and never disconnecting two doors. */
export const BLOCKING_KINDS = Object.freeze(["chasm", "stone", "water-deep"]);

/** Allowed features per location tag (the room's theme). `ceiling` is a low-ceiling overlay. No lava in v1. Frozen. */
export const TERRAIN_TABLE = Object.freeze({
  aberration: Object.freeze(["rubble", "water", "chasm", "ceiling"]),
  beast: Object.freeze(["rubble", "water", "chasm", "ceiling"]),
  dragon: Object.freeze(["rubble", "chasm", "stone"]),
  undead: Object.freeze(["rubble", "stone"]),
  fiend: Object.freeze(["rubble", "stone"]),
  construct: Object.freeze(["stone", "rubble"]),
  elemental: Object.freeze(["stone", "rubble"]),
  plant: Object.freeze(["water", "rubble"]),
});

/** What each room kind may get: the full table, a passable-only subset, or nothing. */
const KIND_RULES = Object.freeze({
  combat: { allow: null },
  boss: { allow: null },
  treasure: { allow: ["rubble", "stone"] },
  skill_challenge: { allow: ["rubble", "water"], passableOnly: true },
  puzzle: { allow: ["rubble", "water"], passableOnly: true },
  narrative: { allow: ["rubble", "water"], passableOnly: true },
  safe_entry: { none: true },
  safe_rest: { none: true },
});

export const MAX_FLOOR_FRACTION = 0.25;
export const MAX_ZONES = 2;
export const MAX_CORRIDOR_PATCH = 3;

const key = (x, y) => `${x},${y}`;
const pick = (list, rand) => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
const cheb = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

/**
 * Whether every door cell can reach every other through `cells` (4-neighbour moves), `blocked` cells being impassable.
 * `cells` is the room's floor as [[x, y]]; a door that is itself blocked or off the floor is not connected.
 */
export function doorsConnected(cells, doors, blocked = new Set()) {
  const floor = new Set(cells.map(([x, y]) => key(x, y)));
  const ds = (doors ?? []).map((d) => (Array.isArray(d) ? d : [d.gx, d.gy]));
  if (ds.length < 2) return ds.every(([x, y]) => floor.has(key(x, y)) && !blocked.has(key(x, y)));
  const open = (x, y) => floor.has(key(x, y)) && !blocked.has(key(x, y));
  if (!ds.every(([x, y]) => open(x, y))) return false;
  const seen = new Set([key(...ds[0])]);
  const queue = [ds[0]];
  while (queue.length) {
    const [x, y] = queue.pop();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (!open(nx, ny) || seen.has(key(nx, ny))) continue;
      seen.add(key(nx, ny));
      queue.push([nx, ny]);
    }
  }
  return ds.every(([x, y]) => seen.has(key(x, y)));
}

/** A blob: an ellipse-ish set of cells inside `bounds`, `w` x `h`, anchored at (ax, ay). */
function blob(ax, ay, w, h, rand) {
  const cells = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5) / w - 0.5;
      const ny = (y + 0.5) / h - 0.5;
      if (w * h > 4 && nx * nx + ny * ny > 0.3 + rand() * 0.1) continue; // round off the corners of anything bigger than 2x2
      cells.push([ax + x, ay + y]);
    }
  }
  return cells;
}

/** Cells of `zone` that touch a cell outside it (4-neighbour): a chasm's climbable wall. */
function edgeCells(cells) {
  const set = new Set(cells.map(([x, y]) => key(x, y)));
  return cells.filter(([x, y]) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => !set.has(key(x + dx, y + dy))));
}

/**
 * The terrain zones for one room: `{ zones: [{ kind, cells: [[x, y]], depth? }] }`. `kind` is a Terrain behaviour kind
 * ("rubble", "water" with `depth` "shallow" | "deep", "chasm", "stone", "climbable", "ceiling").
 * `rect` { gx, gy, gw, gh }; `doors` the room cells next to its openings ([{gx, gy}]); `reserved` cells that must stay walkable
 * (party start, feature, treasure, trap, encounter slots when known). `hasTrap`: a room that may host a hazard gets none (a hazard
 * can own its terrain through room state, #3448, and it is chosen after the room is built).
 */
export function planRoomTerrain({ seed, roomId, kind, theme, rect, doors = [], reserved = [], hasTrap = false } = {}) {
  const none = { zones: [] };
  const rule = KIND_RULES[kind];
  const table = TERRAIN_TABLE[theme];
  if (!rule || rule.none || hasTrap || !table || !rect) return none;
  const allowed = rule.allow ? table.filter((k) => rule.allow.includes(k)) : [...table];
  if (!allowed.length) return none;
  const rand = splitmix32(seedFromString(`${seed}|${roomId}|terrain`));
  const floor = [];
  for (let y = rect.gy; y < rect.gy + rect.gh; y++) for (let x = rect.gx; x < rect.gx + rect.gw; x++) floor.push([x, y]);
  const floorSet = new Set(floor.map(([x, y]) => key(x, y)));
  const budget = Math.floor(floor.length * MAX_FLOOR_FRACTION);
  const doorCells = doors.map((d) => (Array.isArray(d) ? d : [d.gx, d.gy]));
  const centre = [rect.gx + Math.floor(rect.gw / 2), rect.gy + Math.floor(rect.gh / 2)];
  const centreRadius = rect.gw <= 6 ? 1 : 2;
  const reservedCells = reserved.map((r) => (Array.isArray(r) ? r : [r.gx, r.gy]));
  const forbidden = new Set(); // cells a BLOCKING zone may never touch: a door and its ring, a reserved cell, the centre block
  for (const [x, y] of floor) {
    if (doorCells.some((d) => cheb(d, [x, y]) <= 1) || reservedCells.some((r) => cheb(r, [x, y]) === 0) || cheb(centre, [x, y]) <= centreRadius) forbidden.add(key(x, y));
  }
  const roll = rand();
  const wanted = roll < 0.35 ? 0 : roll < 0.8 ? 1 : MAX_ZONES;
  const zones = [];
  const blockedSet = new Set();
  let used = 0;
  const taken = new Set();
  for (let z = 0; z < wanted; z++) {
    const kinds = allowed.filter((k) => !zones.some((o) => o.kind === k)); // two zones are two different kinds
    if (!kinds.length) break;
    const chosen = pick(kinds, rand);
    const share = Math.max(2, Math.floor((budget - used) / (wanted - z)));
    const room = budget - used;
    if (room < 2) break;
    // water is deep (blocking) or shallow (passable) by roll; a ceiling overlays a wide part of the room
    const deep = chosen === "water" && !rule.passableOnly && rand() < 0.5;
    const blocking = chosen === "chasm" || chosen === "stone" || deep;
    let w = 2 + Math.floor(rand() * Math.min(4, Math.ceil(Math.sqrt(share)) + 1));
    let h = 2 + Math.floor(rand() * Math.min(4, Math.ceil(Math.sqrt(share)) + 1));
    let placed = null;
    for (let attempt = 0; attempt < 12 && !placed; attempt++) {
      // shrink after a few failed tries
      if (attempt >= 4 && attempt % 2 === 0) {
        if (w > 2) w--;
        else if (h > 2) h--;
      }
      const ax = rect.gx + Math.floor(rand() * Math.max(1, rect.gw - w + 1));
      const ay = rect.gy + Math.floor(rand() * Math.max(1, rect.gh - h + 1));
      const cells = blob(ax, ay, w, h, rand).filter(([x, y]) => floorSet.has(key(x, y)) && !taken.has(key(x, y)));
      if (cells.length < 2 || cells.length > room) continue;
      if (blocking) {
        if (cells.some(([x, y]) => forbidden.has(key(x, y)))) continue;
        const next = new Set([...blockedSet, ...cells.map(([x, y]) => key(x, y))]);
        if (doorCells.length && !doorsConnected(floor, doorCells, next)) continue;
      }
      placed = cells;
    }
    if (!placed) continue; // shrink-then-drop: no placement fit, so this zone is dropped
    used += placed.length;
    for (const [x, y] of placed) taken.add(key(x, y));
    if (blocking) for (const [x, y] of placed) blockedSet.add(key(x, y));
    const zone = { kind: chosen === "water" ? "water" : chosen, cells: placed };
    if (chosen === "water") zone.depth = deep ? "deep" : "shallow";
    zones.push(zone);
    if (chosen === "chasm") zones.push({ kind: "climbable", cells: edgeCells(placed), companionOf: "chasm" });
  }
  return { zones };
}

/**
 * Rubble for one corridor edge: at most one patch of up to MAX_CORRIDOR_PATCH cells on a straight segment, never on a door or
 * transit cell. `segments` [{ x1, y1, x2, y2 }] in grid cells (axis-aligned, inclusive end cells); `doors` and `transit` are
 * [{gx, gy}] cells to keep clear. Rubble is passable (difficult terrain), so a corridor can never be cut.
 */
export function planCorridorRubble({ seed, edgeId, segments = [], doors = [], transit = [] } = {}) {
  const rand = splitmix32(seedFromString(`${seed}|${edgeId}|terrain-corridor`));
  if (rand() >= 0.25) return { zones: [] };
  const avoid = new Set([...doors, ...transit].map((c) => (Array.isArray(c) ? key(c[0], c[1]) : key(c.gx, c.gy))));
  const straight = segments
    .map((s) => ({ ...s, cells: segmentCells(s) }))
    .filter((s) => s.cells.length >= 5);
  if (!straight.length) return { zones: [] };
  const seg = pick(straight, rand);
  const len = 1 + Math.floor(rand() * MAX_CORRIDOR_PATCH);
  const start = 1 + Math.floor(rand() * Math.max(1, seg.cells.length - len - 1)); // never the segment's end cells
  const cells = seg.cells.slice(start, start + len).filter(([x, y]) => !avoid.has(key(x, y)));
  return cells.length ? { zones: [{ kind: "rubble", cells }] } : { zones: [] };
}

function segmentCells({ x1, y1, x2, y2 }) {
  const out = [];
  if (y1 === y2) for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) out.push([x, y1]);
  else if (x1 === x2) for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) out.push([x1, y]);
  return out;
}

/**
 * Cells on the border of `rect` along the given faces ("north" | "south" | "east" | "west"): the conservative stand-in for a
 * room's doors. A face that carries any opening counts as open along its whole length, so the planner keeps every cell of it
 * connected and keeps blocking terrain two cells off it (named limit: small rooms with doors on two faces rarely get chasms).
 */
export function doorFaceCells(rect, faces = []) {
  const out = new Map();
  const add = (x, y) => out.set(key(x, y), { gx: x, gy: y });
  for (const face of faces) {
    if (face === "north" || face === "south") {
      const y = face === "north" ? rect.gy : rect.gy + rect.gh - 1;
      for (let x = rect.gx; x < rect.gx + rect.gw; x++) add(x, y);
    } else if (face === "east" || face === "west") {
      const x = face === "west" ? rect.gx : rect.gx + rect.gw - 1;
      for (let y = rect.gy; y < rect.gy + rect.gh; y++) add(x, y);
    }
  }
  return [...out.values()];
}
