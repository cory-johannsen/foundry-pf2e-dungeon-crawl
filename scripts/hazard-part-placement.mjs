import { freeSpotInRect, footprint } from "./placement.mjs";
import { roomTileOf } from "./hazard-area.mjs";
import { rowIsStateful } from "./hazard-parts.mjs";
import { PART_STATE_FLAG } from "./hazard-part-state.mjs";

// #3688: a parts hazard (Malevolent Mannequins, Telekinetic Swarm Trap) gets its FULL set of part tokens from its one world actor, placed in its module
// room. `bindParts` (hazard-parts.mjs) is whole-or-nothing: exactly `count` tokens of the anchor's actor in the anchor's room, so the module has to
// make them. Pure leaf (#2388): the scene and tokens are data; creation goes through `scene.createEmbeddedDocuments("Token")`. Nothing here touches
// dungeon-combat.mjs. #3690 builds no activation-time spawn: no hazard needs one, and this is the function to call if one ever does.
// Live shapes (UNVERIFIED-LIVE until the Task 1 read is on #3688): a part is an UNLINKED token made from the world actor (`actor.getTokenDocument`),
// whose `token.actor` is a synthetic actor with the SAME `actor.id`; the module room is the Tile `roomTileOf` reads, in pixels.
const MODULE_ID = "pf2e-dungeon-crawl";
const listOf = (c) => Array.from(c?.contents ?? c ?? []);
const isHazardCombatantOf = (c) => (c?.getFlag?.(MODULE_ID, "hazardCombatant") ?? c?.flags?.[MODULE_ID]?.hazardCombatant) === true;
const flagOf = (doc, key) => doc?.getFlag?.(MODULE_ID, key) ?? doc?.flags?.[MODULE_ID]?.[key];

/** The anchor's module room in grid cells `{ gx, gy, gw, gh }`, or null (no module room at the anchor, or an unreadable grid). */
export function roomRectOf(scene, anchorToken) {
  const room = roomTileOf(scene, anchorToken);
  const grid = scene?.grid?.size;
  if (!room || !(grid > 0)) return null;
  const rect = { gx: Math.round(room.x / grid), gy: Math.round(room.y / grid), gw: Math.round(room.width / grid), gh: Math.round(room.height / grid) };
  return rect.gw > 0 && rect.gh > 0 ? rect : null;
}

/** The tokens `bindParts` would count as the hazard's parts: the anchor and every token of its actor in its room that is not another hazard's own combatant token. */
function partTokensIn(scene, anchorToken, combatants) {
  const room = roomTileOf(scene, anchorToken);
  const actorId = anchorToken?.actor?.id;
  if (!room || actorId == null) return null;
  const owned = new Set(listOf(combatants).filter((c) => isHazardCombatantOf(c) && (c.tokenId ?? c.token?.id) !== anchorToken.id).map((c) => c.tokenId ?? c.token?.id));
  return [anchorToken, ...listOf(scene?.tokens).filter((t) => t && t.id !== anchorToken.id && t.actor?.id === actorId && !owned.has(t.id) && roomTileOf(scene, t) === room)];
}

/** How many part tokens the hazard is short of its row's `parts.count`: 0 when it has none to add, the set is whole, too many (an extra would be a guess, #3251) or nothing is readable. */
export function missingPartCount(scene, anchorToken, row, combatants = []) {
  const count = row?.parts?.count;
  if (!Number.isInteger(count) || count < 1) return 0;
  const have = partTokensIn(scene, anchorToken, combatants)?.length ?? 0;
  return have >= 1 && have < count ? count - have : 0;
}

/** Whether a wall segment passes through the INTERIOR of the grid cell at pixel (cx, cy) of size g (a wall along the cell's edge does not block it). */
function wallInCell(wall, cx, cy, g) {
  const c = wall?.c ?? wall?.document?.c;
  if (!Array.isArray(c) || c.length < 4 || !c.every(Number.isFinite)) return false;
  const [x1, y1, x2, y2] = c;
  const xmin = Math.min(x1, x2), xmax = Math.max(x1, x2), ymin = Math.min(y1, y2), ymax = Math.max(y1, y2);
  if (x1 === x2) return x1 > cx && x1 < cx + g && ymin < cy + g && ymax > cy;
  if (y1 === y2) return y1 > cy && y1 < cy + g && xmin < cx + g && xmax > cx;
  return xmin < cx + g && xmax > cx && ymin < cy + g && ymax > cy;
}

/**
 * Creates the missing part tokens of the hazard whose anchor is `anchorToken`, from the anchor's own world actor (`deps.baseActorOf(anchor)`, default
 * `game.actors.get(anchor.actorId)`) so `actor.id` is shared and `bindParts` accepts them as they stand. Each copies the anchor's size, disposition,
 * hidden flag and `dungeonSlot`/`trapHazard` flags, takes the row's `parts.name`, and (a stateful row, #3581) is born with `hazardPartState.home` at
 * its cell. Cells come from `freeSpotInRect` over the room (a deterministic ring search from its centre, so the same room places the same way) with
 * every token, wall and the anchor occupied. All or nothing: no free cell for every missing token creates none. Never throws.
 * `{ created: string[], total }` (`created` empty when the set is whole or too big), or null (no room, no actor, no free cell, a create that failed).
 */
export async function placeHazardParts(scene, anchorToken, row, { combatants = [], deps = {} } = {}) {
  try {
    const tokens = partTokensIn(scene, anchorToken, combatants);
    const rect = roomRectOf(scene, anchorToken);
    if (!tokens || !rect) return null;
    const missing = missingPartCount(scene, anchorToken, row, combatants);
    if (!missing) return { created: [], total: tokens.length };
    const base = (deps.baseActorOf ?? ((t) => globalThis.game?.actors?.get?.(t.actorId)))(anchorToken);
    if (typeof base?.getTokenDocument !== "function") return null;
    const g = scene.grid.size;
    const gw = Math.max(1, Math.round(anchorToken.width ?? 1));
    const gh = Math.max(1, Math.round(anchorToken.height ?? 1));
    const walls = listOf(scene?.walls);
    const occupied = listOf(scene?.tokens).filter((t) => Number.isFinite(t?.x) && Number.isFinite(t?.y)).map((t) => footprint(t, g));
    for (let cx = rect.gx; cx < rect.gx + rect.gw; cx += 1) for (let cy = rect.gy; cy < rect.gy + rect.gh; cy += 1) if (walls.some((w) => wallInCell(w, cx * g, cy * g, g))) occupied.push({ gx: cx, gy: cy, gw: 1, gh: 1 });
    const spots = [];
    for (let i = 0; i < missing; i += 1) {
      const spot = freeSpotInRect({ occupied, rect, gw, gh });
      if (!spot) {
        console.warn(`${MODULE_ID} | #3688: no free cell for part ${tokens.length + i + 1} of ${row.parts.count} of ${row.parts.name}; none were placed`);
        return null;
      }
      occupied.push(spot);
      spots.push(spot);
    }
    const slot = flagOf(anchorToken, "dungeonSlot");
    const stateful = rowIsStateful(row);
    const data = [];
    for (const spot of spots) {
      const x = spot.gx * g, y = spot.gy * g;
      const obj = (await base.getTokenDocument({ x, y })).toObject();
      const own = { ...(obj.flags?.[MODULE_ID] ?? {}), ...(slot !== undefined ? { dungeonSlot: slot } : {}), trapHazard: flagOf(anchorToken, "trapHazard") ?? true, ...(stateful ? { [PART_STATE_FLAG]: { extraDice: 0, targetId: null, home: { x, y } } } : {}) };
      data.push({ ...obj, x, y, name: row.parts.name, width: anchorToken.width ?? obj.width, height: anchorToken.height ?? obj.height, disposition: anchorToken.disposition ?? obj.disposition, hidden: anchorToken.hidden ?? obj.hidden, flags: { ...(obj.flags ?? {}), [MODULE_ID]: own } });
    }
    const made = listOf(await scene.createEmbeddedDocuments("Token", data));
    return { created: made.map((t) => t.id), total: tokens.length + made.length };
  } catch (err) {
    console.warn(`${MODULE_ID} | #3688: placing the hazard's parts failed:`, err?.message ?? err);
    return null;
  }
}

/**
 * One hazard combatant for the whole set: the combatant of ANOTHER token of the anchor's actor in the anchor's module room, or null. A second part token
 * that triggers a join must not become a second combatant (the hazard has one initiative; its parts are one hazard).
 */
export function siblingPartCombatant(scene, anchorToken, combatants = []) {
  const room = roomTileOf(scene, anchorToken);
  const actorId = anchorToken?.actor?.id;
  if (!room || actorId == null) return null;
  return listOf(combatants).find((c) => {
    if (!isHazardCombatantOf(c)) return false;
    const id = c.tokenId ?? c.token?.id;
    if (id == null || id === anchorToken.id) return false;
    const t = c.token ?? listOf(scene?.tokens).find((x) => x.id === id);
    return t?.actor?.id === actorId && roomTileOf(scene, t) === room;
  }) ?? null;
}

/** The plain-words card reason when the hazard's part tokens are not the row's exact count ("2 of 3 mannequin tokens found: ..."), or null when the count is right or unreadable. */
export function partCountReason(scene, anchorToken, row, combatants = []) {
  const count = row?.parts?.count;
  const have = partTokensIn(scene, anchorToken, combatants)?.length;
  if (!Number.isInteger(count) || !Number.isInteger(have) || have === count) return null;
  return `${have} of ${count} ${String(row.parts.name).toLowerCase()} tokens found: ${have < count ? "place the missing ones" : "delete the extra ones"} (the hazard's parts are exactly ${count} tokens of its actor in its room)`;
}
