import { roomTileOf } from "./hazard-area.mjs";

// #3451 capability H: several actors in one hazard (the Malevolent Mannequins). A reviewed row may carry `parts: { count, name }`: the hazard's
// tokens of ONE actor in the anchor's module room are its parts, each acting for 3 of the hazard's actions. Pure and leaf-level: the scene and
// tokens are data; nothing here touches Foundry or dungeon-combat.mjs (#2388). hazard-turn.mjs runs the `perPart` step through `runPerPart`.
// Live shapes: a part is an UNLINKED token (`actorLink` false) whose `token.actor` is a per-token synthetic actor of the same hazard actor
// (`actor.id` equal), so a part's Hit Points are `token.actor.system.attributes.hp.value`, never the base actor's; the module's own token flags are
// read with `getFlag`; the module room is the Tile hazard-area.mjs reads.
const MODULE_ID = "pf2e-dungeon-crawl";
export const PART_DISABLED_FLAG = "hazardPartDisabled";
export const ACTIONS_PER_PART = 3; // the pack text: "Each of the mannequins uses three of the haunt's actions on each turn"

const listOf = (c) => Array.from(c?.contents ?? c ?? []);
const hpOf = (token) => token?.actor?.system?.attributes?.hp?.value;
const isHazardCombatantOf = (c) => (c?.getFlag?.(MODULE_ID, "hazardCombatant") ?? c?.flags?.[MODULE_ID]?.hazardCombatant) === true;

/**
 * The parts of the hazard whose anchor token (the one that carries the combatant) is `anchorToken`: every token of the anchor's actor (same
 * `actor.id`) in the anchor's module room, the anchor first, the rest by token id (a stable order). Whole-or-nothing (#3251): null unless there are
 * exactly `count` of them, so a short table, an extra token (which would be a guess) or a scene without a module room at the anchor stays a GM card;
 * also null when a part's Hit Points cannot be read, and a token that is another hazard combatant's own token is not a part. A part at 0 HP or
 * disabled is still bound (it just costs its actions, `liveParts`); only a deleted token is missing.
 */
export function bindParts(scene, anchorToken, { count, combatants = [] } = {}) {
  if (!Number.isInteger(count) || count < 1 || !anchorToken?.actor) return null;
  const room = roomTileOf(scene, anchorToken);
  const actorId = anchorToken.actor.id;
  if (!room || actorId == null) return null;
  const owned = new Set(listOf(combatants).filter((c) => isHazardCombatantOf(c) && (c.tokenId ?? c.token?.id) !== anchorToken.id).map((c) => c.tokenId ?? c.token?.id));
  const others = listOf(scene?.tokens)
    .filter((t) => t && t.id !== anchorToken.id && t.actor?.id === actorId && !owned.has(t.id) && roomTileOf(scene, t) === room)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const parts = [anchorToken, ...others];
  if (parts.length !== count) return null;
  if (!parts.every((t) => Number.isFinite(hpOf(t)))) return null;
  return parts;
}

/** Whether a part still acts: above 0 Hit Points (its own token actor's) and not marked disabled by the GM (the `hazardPartDisabled` token flag). */
export function isPartLive(token) {
  return hpOf(token) > 0 && !token?.getFlag?.(MODULE_ID, PART_DISABLED_FLAG);
}

export const liveParts = (parts) => listOf(parts).filter(isPartLive);

/** The hazard's actions this turn: 3 per live part (it loses three for every disabled or destroyed one). */
export const actionBudget = (parts, perPart = ACTIONS_PER_PART) => liveParts(parts).length * perPart;

/** The Strike variant index of a part's `strikeNumber`th Strike this turn: 0, then 1, then 2 (the multiple attack penalty stops at -10). */
export function variantFor(strikeNumber) {
  if (!Number.isInteger(strikeNumber) || strikeNumber < 1) throw new Error(`a Strike number is a positive integer, got ${strikeNumber}`);
  return Math.min(strikeNumber - 1, 2);
}
