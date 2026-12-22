// #3251 capability A: the area of a hazard's routine is the module room its token stands in. Pure: the scene and tokens are data, nothing
// here touches Foundry (and never dungeon-combat.mjs, #2388). The room's rect is the one Tile `buildRoomAtGraphNode` (dungeon-scene.mjs)
// writes per built room, flagged `dungeonRoomBuilt: <roomId>`, in pixels (`roomRect` grid cells times the 100 px grid). A TokenDocument's
// x/y are pixels (top-left) and its width/height are grid squares.
const MODULE_ID = "pf2e-dungeon-crawl";
const ROOM_FLAG = "dungeonRoomBuilt";
const HAZARD_FLAG = "hazardCombatant";

const listOf = (c) => Array.from(c?.contents ?? c ?? []);
const flagOf = (doc, key) => doc?.getFlag?.(MODULE_ID, key) ?? doc?.flags?.[MODULE_ID]?.[key];

/** The centre of a token document in pixels. */
function centreOf(token, gridSize) {
  return { x: token.x + ((token.width ?? 1) * gridSize) / 2, y: token.y + ((token.height ?? 1) * gridSize) / 2 };
}

/** The room tile that contains `point`, or null. Rects are half-open, so a point on a shared edge belongs to exactly one room. */
function roomTileAt(scene, point) {
  const rooms = listOf(scene?.tiles)
    .filter((t) => flagOf(t, ROOM_FLAG) != null && [t.x, t.y, t.width, t.height].every(Number.isFinite))
    .sort((a, b) => String(flagOf(a, ROOM_FLAG)).localeCompare(String(flagOf(b, ROOM_FLAG))));
  return rooms.find((t) => point.x >= t.x && point.x < t.x + t.width && point.y >= t.y && point.y < t.y + t.height) ?? null;
}

/** #3451: the module room tile `token`'s centre stands in, or null (the room-tile lookup hazard-parts.mjs binds a hazard's parts with). */
export function roomTileOf(scene, token) {
  if (!token || ![token.x, token.y].every(Number.isFinite)) return null;
  return roomTileAt(scene, centreOf(token, scene?.grid?.size ?? 100));
}

const isLiveCreature = (c) => !!c?.token && !c.isDefeated && c.actor?.type !== "hazard" && flagOf(c, HAZARD_FLAG) !== true;

/**
 * The living, non-hazard combatants whose token centre is in the room the hazard `token` stands in, or null when the scene has no module
 * room at the hazard's centre (the step then stays a GM card). `[]` is a room with nobody in it.
 */
export function hazardAreaFor(scene, token, { combatants = [] } = {}) {
  if (!token || ![token.x, token.y].every(Number.isFinite)) return null;
  const gridSize = scene?.grid?.size ?? 100;
  const room = roomTileAt(scene, centreOf(token, gridSize));
  if (!room) return null;
  return listOf(combatants).filter((c) => {
    if (!isLiveCreature(c) || ![c.token.x, c.token.y].every(Number.isFinite)) return false;
    const p = centreOf(c.token, gridSize);
    return p.x >= room.x && p.x < room.x + room.width && p.y >= room.y && p.y < room.y + room.height;
  });
}
