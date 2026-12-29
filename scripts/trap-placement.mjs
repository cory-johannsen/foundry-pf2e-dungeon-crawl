/**
 * #4138: where a pf2e trap may be placed. A reviewed, hash-pinned table (data/trap-placement.json) tags every pack trap with the site it needs
 * (a door, a locked door, a corridor, a 2x2 pit, a room, a wall-adjacent cell, anywhere, or never), `selectTrap` (trap-library.mjs) keeps only the
 * traps a site satisfies, and `trapCellFor` turns the tag into the cell and footprint `populateSlotTrap` (dungeon-scene.mjs) spawns on. Pure apart
 * from the shipped-table fetch. A changed pack text (the hash) matches nothing and the trap is not picked, never silently kept on a stale tag.
 * Never imports dungeon-combat.mjs (#2388).
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

export const TRAP_TAGS = Object.freeze(["door", "lockedDoor", "corridor", "pit", "room", "wallAdjacent", "any", "never"]);
/** #4140: what fires a trap: the door opening (`open`), the door opened from outside (`outsideOpen`), a Pick a Lock attempt (`pickLock`), or a party token walking onto its cell (`walk`). */
export const TRAP_TRIGGERS = Object.freeze(["open", "outsideOpen", "pickLock", "walk"]);
/** `minCells` belongs to the corridor tag only. */
const MIN_CELLS_TAGS = new Set(["corridor"]);
/** The door state of a locked door wall (CONST.WALL_DOOR_STATES.LOCKED). */
export const LOCKED_DOOR_STATE = 2;

/** The pack the first 24 reviewed traps come from; its rows are keyed by bare name and carry no `pack`. */
export const BASE_PACK = "pf2e.hazards";
/** #756: the world pack id of a pack directory under the pf2e packs. */
export const packNameOf = (dir) => `pf2e.${dir}`;
/** #756: a row's key: the bare name in the base pack, `pack/name` in any other. */
export const rowKey = (pack, name) => (!pack || pack === BASE_PACK ? name : `${pack}/${name}`);
/** #756: a row with no `status` is on (the base rows); only `off` switches a trap out of selection. */
export const isOn = (row) => !!row && row.status !== "off";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const listOf = (c) => Array.from(c?.contents ?? c ?? []);

/** The text a trap's hash covers: its description plus every action item's name and text (trigger and effect), actions sorted by name so a Collection and a pack array hash alike. */
export function trapDescriptionText(hazardDoc) {
  const actions = listOf(hazardDoc?.items)
    .filter((i) => i?.type === "action")
    .map((i) => `${i.name ?? ""}\n${i.system?.description?.value ?? ""}`)
    .sort();
  return [hazardDoc?.system?.details?.description ?? "", ...actions].join("\n");
}

/** The pinned hash of a hazard document. */
export const trapTextHash = (hazardDoc) => descriptionHash(trapDescriptionText(hazardDoc));

function entryProblems(name, e) {
  const p = [];
  if (!isObj(e)) return [`${name}: entry must be an object`];
  if (!TRAP_TAGS.includes(e.tag)) p.push(`tag must be one of ${TRAP_TAGS.join("/")}`);
  if (!TRAP_TRIGGERS.includes(e.trigger)) p.push(`trigger must be one of ${TRAP_TRIGGERS.join("/")}`);
  if (!/^[0-9a-f]{14}$/.test(String(e.textHash))) p.push("textHash must be 14 hex digits");
  if (e.minCells !== undefined) {
    if (!MIN_CELLS_TAGS.has(e.tag)) p.push("minCells belongs to the corridor tag only");
    else if (!Number.isInteger(e.minCells) || e.minCells < 1) p.push("minCells must be a positive whole number");
  }
  if (typeof e.reviewer !== "string" || e.reviewer.length < 10) p.push("reviewer note required");
  // #756: a row outside the base pack names its own pack and name, and its key is rowKey(pack, name); a base key is the bare name.
  if (name.includes("/") || e.pack !== undefined || e.name !== undefined) {
    if (typeof e.pack !== "string" || typeof e.name !== "string") p.push("pack and name required on a pack-qualified row");
    else if (name !== rowKey(e.pack, e.name)) p.push(`key must be ${rowKey(e.pack, e.name)}`);
  }
  if (e.status !== undefined && e.status !== "on" && e.status !== "off") p.push("status must be on or off");
  if (e.status === "off" && !(typeof e.reason === "string" && e.reason.length > 5)) p.push("an off row needs a reason");
  if (e.status !== "off" && e.reason !== undefined) p.push("an on row has no reason");
  for (const k of Object.keys(e)) if (!["tag", "minCells", "trigger", "textHash", "reviewer", "pack", "name", "status", "reason"].includes(k)) p.push(`${k} is not a field of an entry`);
  return p.map((m) => `${name}: ${m}`);
}

/** Validates the shipped table `{ version, traps: { [hazard name]: entry } }`: `{ ok, entries: Map, problems }`. A bad entry is dropped with a problem; the rest load. */
export function validateTrapPlacementTable(raw) {
  const entries = new Map();
  const problems = [];
  if (!isObj(raw) || !isObj(raw.traps)) return { ok: false, entries, problems: ["table must be an object with a traps object"] };
  for (const [name, e] of Object.entries(raw.traps)) {
    const bad = entryProblems(name, e);
    if (bad.length) problems.push(...bad);
    else entries.set(name, e);
  }
  return { ok: problems.length === 0, entries, problems };
}

let TABLE = new Map();
let loaded = false;

/** Loads the shipped table once. Never rejects: a failure logs and leaves the table empty (no site filtering: today's behaviour). */
export async function loadTrapPlacementTable() {
  if (loaded) return;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/trap-placement.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateTrapPlacementTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #4138: skipping trap placement entry ${problem}`);
    TABLE = entries;
    loaded = true;
  } catch (err) {
    console.error(`${MODULE_ID} | #4138: trap placement table unavailable:`, err?.message ?? err);
  }
}

/** The loaded table (name -> entry); empty before `loadTrapPlacementTable` has resolved. */
export const getTrapPlacementTable = () => TABLE;

/** Test seam: replaces the table with a Map (or an array of [name, entry] pairs, or a plain object). */
export function setTrapPlacementTable(entries) {
  TABLE = entries instanceof Map ? entries : new Map(Array.isArray(entries) ? entries : Object.entries(entries ?? {}));
  loaded = TABLE.size > 0;
}

const warnedDrift = new Set();
/** Test seam: forget which drifted traps were already reported. */
export function resetTrapDriftWarnings() {
  warnedDrift.clear();
}

/** #756: the distinct packs of the table's rows, the base pack first. */
export function hazardPacksFromTable(table = TABLE) {
  const packs = [BASE_PACK];
  for (const row of table.values?.() ?? []) if (row.pack && !packs.includes(row.pack)) packs.push(row.pack);
  return packs;
}

/**
 * #4140: what fires the placed hazard `hazardActor` (a live Actor or a pack document): its table entry's `trigger`, `"walk"` for a hazard with no entry, an entry whose text hash no longer
 * matches (a drifted pack text keeps the walking trigger it has always had) or an unreadable actor. Never throws.
 */
export function triggerOf(hazardActor, table = TABLE) {
  try {
    const entry = table.get?.(hazardActor?.name);
    if (!entry || trapTextHash(hazardActor) !== entry.textHash) return "walk";
    return TRAP_TRIGGERS.includes(entry.trigger) ? entry.trigger : "walk";
  } catch {
    return "walk";
  }
}

/**
 * `{ tag, minCells? }` for a hazard `{ name, pack?, hash }`, or null: no row, an `off` row, or `hash` (the `trapTextHash` of the live document) differs from the pin
 * (reported once). The row is keyed by `(pack, name)` (a hazard with no `pack` is in the base pack). A hazard given without a `hash` is matched by name only.
 */
export function placementFor(hazard, table = TABLE) {
  const key = rowKey(hazard?.pack, hazard?.name);
  const entry = table.get?.(key);
  if (!isOn(entry)) return null;
  if (hazard.hash !== undefined && hazard.hash !== entry.textHash) {
    if (!warnedDrift.has(key)) {
      warnedDrift.add(key);
      console.warn(`${MODULE_ID} | #4138: ${key} text changed since it was reviewed; it is not placed until the table is re-pinned`);
    }
    return null;
  }
  return { tag: entry.tag, ...(entry.minCells !== undefined ? { minCells: entry.minCells } : {}) };
}

/**
 * Whether `site` can hold a trap with `placement` `{ tag, minCells? }`.
 * `site = { kind: "room" | "corridor", doorCells, lockedDoorCells, pitBlocks, wallCells, corridorCells }`: the lists are the cells the tag could use
 * (arrays), `corridorCells` is a count. A tag that needs a list the site lacks is not satisfied.
 */
export function siteSatisfies(placement, site) {
  if (!placement || !site) return false;
  const n = (v) => (Array.isArray(v) ? v.length : 0);
  const room = site.kind === "room";
  switch (placement.tag) {
    case "any": return true;
    case "door": return room && n(site.doorCells) > 0;
    case "lockedDoor": return room && n(site.lockedDoorCells) > 0;
    case "corridor": return site.kind === "corridor" && (site.corridorCells ?? 0) >= (placement.minCells ?? 1);
    case "pit": return room && n(site.pitBlocks) > 0;
    case "room": return room;
    case "wallAdjacent": return room && n(site.wallCells) > 0;
    default: return false; // never, or an unknown tag
  }
}

const pick = (list, rng) => list[Math.floor(rng() * list.length)];

/**
 * The cell and footprint a tag decides, `{ gx, gy, gw, gh }`, or null when the tag leaves the choice to the caller's own cell choice (room, any, corridor).
 * A door trap sits on a door's room-side cell, a pit on a free 2x2 block (top-left cell), a wall-adjacent trap on a cell beside a wall.
 */
export function trapCellFor(placement, site, rng) {
  const one = (c) => ({ gx: c.gx, gy: c.gy, gw: 1, gh: 1, ...(c.wallId !== undefined ? { wallId: c.wallId } : {}) }); // #4140: a door cell keeps its wall id
  switch (placement?.tag) {
    case "door": return site?.doorCells?.length ? one(pick(site.doorCells, rng)) : null;
    case "lockedDoor": return site?.lockedDoorCells?.length ? one(pick(site.lockedDoorCells, rng)) : null;
    case "pit": return site?.pitBlocks?.length ? { ...pick(site.pitBlocks, rng), gw: 2, gh: 2 } : null;
    case "wallAdjacent": return site?.wallCells?.length ? one(pick(site.wallCells, rng)) : null;
    default: return null;
  }
}

/**
 * A room's site from its rect `{ gx, gy, gw, gh }`, its door walls `[{ c: [x1, y1, x2, y2], ds }]` (pixels, the Wall document's own `c`), the occupied cells `["gx,gy"]` and the grid size.
 * A door cell is the room-side cell next to a door wall lying on the rect's border (every door; `lockedDoorCells` are the locked ones, a subset); the wall cells are the free cells of the rect's outer ring.
 */
export function buildRoomSite({ rect, doorWalls = [], occupied = [], gridSize = 100 }) {
  const taken = new Set(occupied);
  const free = (gx, gy) => !taken.has(`${gx},${gy}`);
  const right = rect.gx + rect.gw;
  const bottom = rect.gy + rect.gh;
  const doorCells = [];
  const lockedDoorCells = [];
  const seen = new Set();
  for (const w of doorWalls) {
    const [x1, y1, x2, y2] = Array.from(w.c ?? [], (v) => v / gridSize);
    let cell = null;
    if (y1 === y2) { // horizontal wall: a north or south border
      const gx = Math.floor(Math.min(x1, x2));
      if (gx >= rect.gx && gx < right) cell = y1 === rect.gy ? { gx, gy: rect.gy } : y1 === bottom ? { gx, gy: bottom - 1 } : null;
    } else if (x1 === x2) { // vertical wall: a west or east border
      const gy = Math.floor(Math.min(y1, y2));
      if (gy >= rect.gy && gy < bottom) cell = x1 === rect.gx ? { gx: rect.gx, gy } : x1 === right ? { gx: right - 1, gy } : null;
    }
    if (!cell || !free(cell.gx, cell.gy)) continue;
    const key = `${cell.gx},${cell.gy}`;
    if (seen.has(key)) continue;
    seen.add(key);
    doorCells.push({ ...cell, ...(w.id !== undefined ? { wallId: w.id } : {}) }); // #4140: the wall id rides on the cell so the placed trap can be linked to its door. generated doors are mostly locked until the room resolves (live: 20 of 21), so a `door` trap takes any door
    if (w.ds === LOCKED_DOOR_STATE) lockedDoorCells.push(doorCells[doorCells.length - 1]);
  }
  const wallCells = [];
  for (let gy = rect.gy; gy < bottom; gy++) {
    for (let gx = rect.gx; gx < right; gx++) {
      if ((gx === rect.gx || gx === right - 1 || gy === rect.gy || gy === bottom - 1) && free(gx, gy)) wallCells.push({ gx, gy });
    }
  }
  const pitBlocks = [];
  for (let gy = rect.gy; gy + 1 < bottom; gy++) {
    for (let gx = rect.gx; gx + 1 < right; gx++) {
      if (free(gx, gy) && free(gx + 1, gy) && free(gx, gy + 1) && free(gx + 1, gy + 1)) pitBlocks.push({ gx, gy });
    }
  }
  return { kind: "room", doorCells, lockedDoorCells, pitBlocks, wallCells };
}

/** A corridor edge's site: the number of cells a trap may use. */
export const buildCorridorSite = (corridorCells) => ({ kind: "corridor", corridorCells });

/**
 * The module's door walls of a scene as `{ c, ds, id }` (walls is a Collection live, an array in tests): every Wall carrying `dungeonDoorToRoomId` (a connection's gate door, on the SOURCE room's exit border and
 * built with the child) or `dungeonRevealDoorForSlot` (the same connection's entrance, on the TARGET room's own border and built with it). A room's trap site needs the second kind: when a room is
 * populated its own children are not built yet, so the reveal door is the only door on its border (#4138: the gate-only read gave a real room no door cell at all, live).
 */
export function doorWallsOf(walls) {
  const flagOf = (w, k) => w.getFlag?.(MODULE_ID, k) ?? w.flags?.[MODULE_ID]?.[k];
  return listOf(walls)
    .filter((w) => (flagOf(w, "dungeonDoorToRoomId") != null || flagOf(w, "dungeonRevealDoorForSlot") != null) && w.c)
    .map((w) => ({ c: Array.from(w.c), ds: w.ds, ...(w.id !== undefined ? { id: w.id } : {}) }));
}

/** The grid cells (`"gx,gy"`) the scene's tokens stand on; a token with no finite position is ignored. */
export function occupiedCellsOf(tokens, gridSize = 100) {
  const out = [];
  for (const t of listOf(tokens)) {
    if (![t.x, t.y].every(Number.isFinite)) continue;
    const gx = Math.floor(t.x / gridSize);
    const gy = Math.floor(t.y / gridSize);
    for (let dx = 0; dx < (t.width ?? 1); dx++) for (let dy = 0; dy < (t.height ?? 1); dy++) out.push(`${gx + dx},${gy + dy}`);
  }
  return out;
}
