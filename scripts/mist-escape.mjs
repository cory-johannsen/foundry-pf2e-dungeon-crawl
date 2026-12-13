/**
 * #2127: the Count of Petals' Mist Escape. At 0 HP he uses Turn to Mist, moves toward his coffin and takes no
 * further damage, then returns to his body, Unconscious, at the coffin or after 2 hours. This file holds the
 * pure rules (the coffin, arrival, expiry, the offer, the restricted turn); the Foundry-touching half lives
 * beside the other death reactions. The record is the actor flag `mistEscape`.
 */
import { matchTriggerEntry } from "./npc-trigger-abilities.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

export const MIST_ESCAPE_SECONDS = 7200;
const NAME = /^Mist Escape\b/i;

const flagOf = (token, key) => token?.getFlag?.(MODULE_ID, key) ?? token?.flags?.[MODULE_ID]?.[key];
const cellsOf = (token, grid) => {
  const x0 = Math.round((token.x ?? 0) / grid);
  const y0 = Math.round((token.y ?? 0) / grid);
  return { x0, y0, x1: x0 + Math.max(1, token.width ?? 1) - 1, y1: y0 + Math.max(1, token.height ?? 1) - 1 };
};
/** Squares between two tokens' footprints (0 = overlapping or touching edges is 1). */
function gapSquares(a, b, grid) {
  const A = cellsOf(a, grid);
  const B = cellsOf(b, grid);
  const dx = Math.max(0, B.x0 - A.x1, A.x0 - B.x1);
  const dy = Math.max(0, B.y0 - A.y1, A.y0 - B.y1);
  return Math.max(dx, dy);
}

const sceneTokens = (scene) => Array.from(scene?.tokens?.contents ?? scene?.tokens ?? []);

/**
 * The Count's coffin: the nearest scene token flagged `coffin`, else the nearest whose name contains "coffin"
 * (a flag beats a nearer name match). His own token is never the coffin. Null with none.
 */
export function findCoffin(scene, fromToken, grid = scene?.grid?.size ?? 100) {
  const others = sceneTokens(scene).filter((t) => t && t.id !== fromToken?.id);
  const nearest = (list) => list.map((t) => ({ t, d: gapSquares(fromToken, t, grid) })).sort((a, b) => a.d - b.d)[0]?.t ?? null;
  const flagged = others.filter((t) => flagOf(t, "coffin") === true);
  if (flagged.length) return nearest(flagged);
  return nearest(others.filter((t) => /coffin/i.test(t.name ?? "")));
}

/** True once the token's footprint is on or adjacent to the coffin's. */
export function hasArrived(token, coffin, grid = 100) {
  return !!token && !!coffin && gapSquares(token, coffin, grid) <= 1;
}

export function buildMistEscapeRecord(coffinToken, worldTime) {
  return { coffinTokenId: coffinToken.id, startedWorldTime: worldTime, expiresAtWorldTime: worldTime + MIST_ESCAPE_SECONDS, phase: "active" };
}

export const mistEscapeExpired = (record, worldTime) => Number.isFinite(record?.expiresAtWorldTime) && worldTime >= record.expiresAtWorldTime;

export const mistEscapeRecord = (actor) => actor?.getFlag?.(MODULE_ID, "mistEscape") ?? null;
export const isMistEscapeActive = (actor) => mistEscapeRecord(actor)?.phase === "active";

/**
 * The Mist Escape `actor` could use now, or null: an NPC with the pinned Mist Escape item, no record yet (one
 * use per creature: an "ended" record is never re-offered), and a coffin on the scene. Pure: no writes.
 */
export function mistEscapeOffer(actor, scene, fromToken, table, grid) {
  if (!actor || actor.type !== "npc" || mistEscapeRecord(actor)) return null;
  for (const item of Array.from(actor.items ?? [])) {
    if (item?.type !== "action" || !NAME.test(item.name ?? "")) continue;
    const entry = matchTriggerEntry(table, item);
    if (entry?.trigger !== "reducedToZero" || entry.mistEscape !== true) continue;
    const coffin = findCoffin(scene, fromToken, grid);
    return coffin ? { mistEscape: true, item, entry, coffin } : null;
  }
  return null;
}

/**
 * While the mist escape is active the creature's turn offers only a Stride toward the coffin and ending the
 * turn. Any other list is returned as is.
 */
export function mistEscapeCandidates(list, combat, combatant) {
  if (!isMistEscapeActive(combatant?.actor)) return list;
  const end = list.find((c) => c.type === "endTurn") ?? { id: "endTurn", type: "endTurn", cost: 0, summary: "End turn" };
  const coffin = sceneTokens(combat?.scene).find((t) => t.id === mistEscapeRecord(combatant.actor).coffinTokenId);
  if (!coffin) return [end];
  return [{ id: "stride:mistEscape", type: "stride", posture: "approach", targetId: null, mistEscape: true, cost: 1, summary: `Drift toward the coffin (${coffin.name ?? "coffin"})` }, end];
}
