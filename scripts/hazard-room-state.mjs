// #3448 capability E: the room state a hazard keeps across rounds (Drowning Pit's water, Lava Flume Tube's lava, Quicksand's sink steps). A leaf:
// imports nothing, never dungeon-combat.mjs (#2388). The state lives in flags of this module on the hazard ACTOR, read with getFlag (or the plain
// `flags` object) and written with setFlag. Nothing here reads an update diff (a v14 unsetFlag is a ForcedDeletion object there) and nothing
// clears a flag: a write replaces the value (the sink steps are an array for that reason, an array is replaced where an object would merge).
//   hazardRoomState  { kind: "water" | "lava", depthFeet, maxFeet, hardenedFeet }   module-owned numbers
//   disabledParts    number                                                          GM-set: one action lost per disabled spout / channel
//   channels         [{ x, y, disabled? }]                                           GM-set: the four lava channel points in pixels
//   sinkSteps        [{ id, step }]                                                  module-owned: each creature token's quicksand step 1-3
const MODULE_ID = "pf2e-dungeon-crawl";
export const ROOM_STATE_FLAG = "hazardRoomState";
export const SINK_STEPS_FLAG = "sinkSteps";
export const ROOM_KINDS = Object.freeze(["water", "lava"]);
export const MAX_SINK_STEP = 3;

const listOf = (c) => Array.from(c?.contents ?? c ?? []);
const isNum = (n) => typeof n === "number" && Number.isFinite(n);

/** A module flag off a hazard actor: the live `getFlag`, else the plain `flags` object. */
export function readHazardFlag(actor, key) {
  if (typeof actor?.getFlag === "function") return actor.getFlag(MODULE_ID, key);
  return actor?.flags?.[MODULE_ID]?.[key];
}

/** The hazard's room state, or null when it has none (or a malformed one). */
export function readRoomState(actor) {
  const s = readHazardFlag(actor, ROOM_STATE_FLAG);
  if (!s || typeof s !== "object" || !ROOM_KINDS.includes(s.kind)) return null;
  if (![s.depthFeet, s.maxFeet, s.hardenedFeet].every(isNum)) return null;
  return { kind: s.kind, depthFeet: s.depthFeet, maxFeet: s.maxFeet, hardenedFeet: s.hardenedFeet };
}

/** Stores the state with one setFlag. */
export async function writeRoomState(actor, state) {
  await actor.setFlag(MODULE_ID, ROOM_STATE_FLAG, { kind: state.kind, depthFeet: state.depthFeet, maxFeet: state.maxFeet, hardenedFeet: state.hardenedFeet });
}

/** The starting state of a reviewed row's `room` block (water 5/30, lava 0/15; nothing hardened). */
export function initialRoomState(row) {
  const { kind, startFeet, maxFeet } = row.room;
  return { kind, depthFeet: startFeet, maxFeet, hardenedFeet: 0 };
}

/** Whether the room is full (depth at the maximum). */
export const isFull = (state) => state.depthFeet >= state.maxFeet;

/** Raises the depth by `feet`, clamped at the maximum. `{ state, full }`; the input is not mutated. */
export function raiseRoom(state, feet) {
  const next = { ...state, depthFeet: Math.min(state.maxFeet, state.depthFeet + feet) };
  return { state: next, full: isFull(next) };
}

/** Last round's lava hardens fully: the live lava above the hardened floor joins `hardenedFeet` ("effectively raising the floor"). */
export function hardenLava(state) {
  return { ...state, hardenedFeet: Math.max(state.hardenedFeet, state.depthFeet) };
}

/** The hazard's actions this turn: `actions` minus one per disabled part, never below 0. A missing or junk count loses nothing. */
export function actionsFor(actions, disabledParts) {
  const lost = isNum(disabledParts) && disabledParts > 0 ? Math.floor(disabledParts) : 0;
  return Math.max(0, actions - lost);
}

/**
 * Whether a creature at `elevationFeet` (feet above the room's original floor; a token's own elevation) is in live lava: above the hardened
 * floor and below the surface. One embedded in the hardened lava (below the floor) is stuck, not in lava; one above the surface is clear.
 */
export function inLava(state, elevationFeet = 0) {
  return state?.kind === "lava" && elevationFeet >= state.hardenedFeet && elevationFeet < state.depthFeet;
}

/** The next quicksand step: 1 waist, 2 neck, 3 under (capped). */
export const nextSinkStep = (step) => Math.min(MAX_SINK_STEP, (isNum(step) && step > 0 ? Math.floor(step) : 0) + 1);

/** The recorded quicksand steps as a Map of creature token id -> step; a malformed entry is dropped. */
export function readSinkSteps(actor) {
  const raw = readHazardFlag(actor, SINK_STEPS_FLAG);
  const out = new Map();
  if (!Array.isArray(raw)) return out;
  for (const e of raw) if (e && typeof e.id === "string" && Number.isInteger(e.step) && e.step >= 1 && e.step <= MAX_SINK_STEP) out.set(e.id, e.step);
  return out;
}

/** Stores the quicksand steps (an array of { id, step }, which a flag write replaces). */
export async function writeSinkSteps(actor, steps) {
  await actor.setFlag(MODULE_ID, SINK_STEPS_FLAG, [...steps].map(([id, step]) => ({ id, step })));
}

/** Whether a hazard token's own footprint can be read: a live TokenDocument has numeric x/y (pixels) and positive width/height (grid squares). */
export function footprintReadable(token) {
  return !!token && [token.x, token.y].every(Number.isFinite) && [token.width, token.height].every((n) => Number.isFinite(n) && n > 0);
}

/**
 * The live creature combatants with any square on the hazard token's own footprint (Quicksand's 15-foot patch). A token's x/y are pixels
 * (top-left) and width/height grid squares; a creature that only touches the patch's edge is not on it. [] when the footprint cannot be read (`footprintReadable`).
 */
export function creaturesInFootprint(scene, hazardToken, combatants = []) {
  if (!footprintReadable(hazardToken)) return [];
  const grid = scene?.grid?.size ?? 100;
  const rect = (t) => ({ x0: t.x, y0: t.y, x1: t.x + (t.width ?? 1) * grid, y1: t.y + (t.height ?? 1) * grid });
  const h = rect(hazardToken);
  return listOf(combatants).filter((c) => {
    if (!c?.token || c.isDefeated || ![c.token.x, c.token.y].every(Number.isFinite)) return false;
    const r = rect(c.token);
    return r.x0 < h.x1 && r.x1 > h.x0 && r.y0 < h.y1 && r.y1 > h.y0;
  });
}
