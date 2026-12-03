/**
 * #1156: the ostovite's bone chariot and its Scuttle Away reaction.
 *
 * Rules as written (Monster Core 2, p. 245; the pf2e pack item "Bone Chariot"):
 *   - The ostovite's base statistics, particularly its immunities, assume it
 *     is inside its bone chariot. The chariot is destroyed when the ostovite
 *     is reduced to LESS THAN HALF its Hit Points, or immediately after it
 *     takes damage from a critical hit.
 *   - Damage that can specifically affect the ostovite controlling the
 *     chariot even while inside (the item's own example: the spell spirit
 *     blast) does not destroy the chariot and bypasses its immunities.
 *   - Without the chariot the ostovite loses its immunities and its bone
 *     spike Strike, is reduced to Tiny, and gains weakness 5 to mental and
 *     physical damage as well as damage with the holy trait.
 *   - Scuttle Away (reaction), trigger "the ostovite's bone chariot is
 *     destroyed": the ostovite Steps or Strides.
 *
 * This file is the Foundry-free half: the reviewed-definition match, the
 * chariot state, the pure destruction rule, the rider-bypass table lookup,
 * the Strike gate, and Scuttle Away's cell enumeration/scoring. The
 * Foundry-facing transition and damage detector are in later sections /
 * wired by dungeon-combat.mjs and module.mjs.
 */

import { descriptionHash } from "./npc-prose-table.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";

/** Flag on the actor: `{ round, cause }` once the chariot is destroyed. */
export const CHARIOT_DESTROYED_FLAG = "chariotDestroyed";
/** Flag on an item (the Bone Spike): its Strike needs the chariot. */
export const CHARIOT_ONLY_FLAG = "chariotOnly";

/** Scuttle Away cell scoring weights (fixed, per the spec). */
export const COVER_BONUS = 2;
export const ADJACENT_PENALTY = 3;
export const HAZARD_PENALTY = 4;
/** A Stride must beat the best Step by this much to be worth the move. */
export const STRIDE_MARGIN = 2;

const sluggify = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// --- definition match and state ------------------------------------------

/**
 * The reviewed definition `actor` matches, or null. An ostovite is an actor
 * whose slug (falling back to its name) is the definition's AND whose own
 * Bone Chariot item still reads as the text the entry was reviewed against
 * (drift disables the feature, the #959/#1019/npc-ability-overrides pattern).
 */
export function ostoviteDefinition(actor, table) {
  if (!actor || !Array.isArray(table?.definitions)) return null;
  const slug = actor.slug ?? actor.system?.slug ?? sluggify(actor.name);
  const source = actor.sourceId ?? actor._stats?.compendiumSource ?? "";
  for (const def of table.definitions) {
    const bySource = def.compendiumActorId && String(source).endsWith(`.Actor.${def.compendiumActorId}`);
    if (!bySource && slug !== def.slug && sluggify(actor.name) !== def.slug) continue;
    const items = Array.from(actor.items ?? []);
    const chariot = items.find((i) => i?.name === def.chariotItem.name);
    if (!chariot) continue;
    if (descriptionHash(chariot.system?.description?.value) !== def.chariotItem.descriptionHash) continue;
    return def;
  }
  return null;
}

export function isOstovite(actor, table) {
  return ostoviteDefinition(actor, table) !== null;
}

/** "intact" | "destroyed" | "notOstovite". Healing never restores the chariot. */
export function chariotState(actor, table) {
  if (!isOstovite(actor, table)) return "notOstovite";
  return actor.getFlag?.(MODULE_ID, CHARIOT_DESTROYED_FLAG) ? "destroyed" : "intact";
}

// --- destruction rule ------------------------------------------------------

/**
 * Whether one HP change destroys the chariot (spec rules, in order):
 * already destroyed / targeted rider / unreadable numbers -> no; a critical
 * hit that reduced HP -> "critical"; HP crossing below half -> "belowHalf".
 * Half is `maxHp / 2` unrounded and "less than half" is strict.
 */
export function chariotDestroyedBy({ hpBefore, hpAfter, maxHp, critical = false, targetedRider = false, alreadyDestroyed = false } = {}) {
  if (alreadyDestroyed || targetedRider) return { destroyed: false };
  if (!isNum(hpBefore) || !isNum(hpAfter) || !isNum(maxHp) || maxHp <= 0) return { destroyed: false };
  if (critical && hpAfter < hpBefore) return { destroyed: true, cause: "critical" };
  const half = maxHp / 2;
  if (hpAfter < half && hpBefore >= half) return { destroyed: true, cause: "belowHalf" };
  return { destroyed: false };
}

/**
 * Whether the damage message names the controlling ostovite itself (the
 * reviewed table `{ entries: [{ rollOption?, itemSlug?, note }] }`): a match
 * on the message's `flags.pf2e.context.options` or its origin item slug.
 */
export function isRiderTargeted(message, table) {
  const entries = table?.entries;
  if (!Array.isArray(entries) || !entries.length) return false;
  const pf2e = message?.flags?.pf2e;
  if (!pf2e) return false;
  const options = new Set([...(pf2e.context?.options ?? []), ...(pf2e.origin?.rollOptions ?? [])]);
  const originSlug = pf2e.origin?.slug ?? null;
  return entries.some(
    (e) =>
      (e.rollOption && options.has(e.rollOption)) ||
      (e.itemSlug && (originSlug === e.itemSlug || options.has(`item:slug:${e.itemSlug}`))),
  );
}

/** The Strikes only the chariot provides (reviewed: the ostovite's bone spike). */
export const CHARIOT_ONLY_STRIKE_SLUGS = Object.freeze(["bone-spike"]);

/**
 * Whether a Strike may be used given the chariot state. A Strike carrying the
 * `chariotOnly` mark (or the reviewed slug, in case the mark was never
 * written) is unavailable once the chariot is destroyed.
 */
export function strikeAvailable(strike, state) {
  if (state !== "destroyed") return true;
  const item = strike?.item;
  if (!item) return true;
  if (item.getFlag?.(MODULE_ID, CHARIOT_ONLY_FLAG) === true) return false;
  if (item.flags?.[MODULE_ID]?.[CHARIOT_ONLY_FLAG] === true) return false;
  const slug = item.slug ?? sluggify(item.name);
  return !CHARIOT_ONLY_STRIKE_SLUGS.includes(slug);
}

// --- Scuttle Away: cells and scoring --------------------------------------

const cheb = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));

/** Chebyshev gap in squares between two footprints (adjacent = 1, overlap = 0). */
function gapSquares(a, b) {
  const gx = Math.max(0, a.gx - (b.gx + (b.gw ?? 1) - 1), b.gx - (a.gx + (a.gw ?? 1) - 1));
  const gy = Math.max(0, a.gy - (b.gy + (b.gh ?? 1) - 1), b.gy - (a.gy + (a.gh ?? 1) - 1));
  return Math.max(gx, gy);
}

/**
 * Every legal Step and Stride destination from `origin`. `walkable(cell)`
 * (injected; it owns walls, occupancy, bounds and terrain) returns null or
 * `{ cost, steps }` -- the cheapest route's movement cost in squares and its
 * cell list. A Step is exactly one ordinary square (5 ft); a Stride is any
 * other reachable cell whose route costs at most the Speed. Cells are
 * visited in a fixed (gy, gx) order so the result is deterministic.
 */
export function scuttleCandidates({ origin, speedFeet, gridDistanceFt = 5, walkable }) {
  const speedSquares = Math.floor((Number(speedFeet) || 0) / gridDistanceFt);
  const step = [];
  const stride = [];
  const radius = Math.max(1, speedSquares);
  for (let gy = origin.gy - radius; gy <= origin.gy + radius; gy += 1) {
    for (let gx = origin.gx - radius; gx <= origin.gx + radius; gx += 1) {
      const cell = { gx, gy };
      if (cheb(cell, origin) === 0) continue;
      const route = walkable(cell);
      if (!route || !Array.isArray(route.steps) || !route.steps.length) continue;
      if (route.steps.length === 1 && route.cost <= 1) {
        step.push({ cell, mode: "step", cost: route.cost, steps: route.steps });
      } else if (route.cost <= speedSquares) {
        stride.push({ cell, mode: "stride", cost: route.cost, steps: route.steps });
      }
    }
  }
  return { step, stride };
}

/**
 * The cell's desirability: distance (squares) to the nearest opponent, plus
 * COVER_BONUS when EVERY opponent is blocked from it (`coverFn(cell, opp)`),
 * minus ADJACENT_PENALTY per adjacent opponent, minus HAZARD_PENALTY on a
 * hazard cell (`hazardFn(cell)`). `footprint` is the mover's `{gw, gh}`.
 */
export function scoreScuttleCell(cell, { opponents = [], coverFn = null, hazardFn = null, footprint = { gw: 1, gh: 1 } } = {}) {
  const mine = { gx: cell.gx, gy: cell.gy, gw: footprint.gw ?? 1, gh: footprint.gh ?? 1 };
  let score = 0;
  if (opponents.length) {
    const gaps = opponents.map((o) => gapSquares(mine, o));
    score += Math.min(...gaps);
    score -= ADJACENT_PENALTY * gaps.filter((g) => g <= 1).length;
    if (coverFn && opponents.every((o) => coverFn(cell, o))) score += COVER_BONUS;
  }
  if (hazardFn?.(cell)) score -= HAZARD_PENALTY;
  return score;
}

/**
 * The destination: the best-scoring Stride cell only if it beats the best
 * Step cell by at least STRIDE_MARGIN, else the best Step cell (or the best
 * Stride when no Step exists). Ties break on score, then lower route cost,
 * then lower gy, then lower gx, whatever the input order. Null when there is
 * no legal cell. `scoreOf(cell)` is the caller's scoring function.
 */
export function pickScuttleCell({ step = [], stride = [] }, scoreOf) {
  const best = (list) => {
    let top = null;
    for (const c of list) {
      const scored = { ...c, score: scoreOf(c.cell) };
      if (!top || compare(scored, top) < 0) top = scored;
    }
    return top;
  };
  const compare = (a, b) =>
    b.score - a.score || (a.cost ?? 0) - (b.cost ?? 0) || a.cell.gy - b.cell.gy || a.cell.gx - b.cell.gx;
  const bestStep = best(step);
  const bestStride = best(stride);
  if (!bestStep) return bestStride;
  if (bestStride && bestStride.score - bestStep.score >= STRIDE_MARGIN) return bestStride;
  return bestStep;
}
