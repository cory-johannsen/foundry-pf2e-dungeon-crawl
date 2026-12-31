/**
 * #4435: a troop's reach, range and line of sight are measured from the nearest segment on each end. Troop Defenses (NPC Core, pf2e 8.7.2): "You can measure flanking, cover, and the
 * like using the center of any segment" (the dispatcher's reading, owner may overrule: reach, range and line of sight are "the like"). The module read `combatant.token`, the first
 * segment, for every offer, so a foe adjacent only to a later segment was never offered a Strike. A leaf: imports `troop-segments.mjs` only; the distance and sight tests are injected
 * (`measure(tokenA, tokenB)` in squares, `seesFrom(tokenA, tokenB)`), so no combat core is imported (#2388). A non-troop is a one-segment list, so every function answers exactly what
 * the single-token call answered before. Never throws.
 */
import { troopTokens, troopSegmentActors } from "./troop-segments.mjs";

/**
 * Every segment token of `combatant`, its own first: `combatant.tokens` when it holds several (#2530), else the other segments through `actor.otherSegments` (#3047, live: `tokens` held
 * ONE entry). A non-troop, or a troop with one segment: `[combatant.token]`; no token: `[]`.
 */
export function segmentTokensOf(combatant) {
  try {
    if (combatant?.segmentTokenId != null) return combatant.token ? [combatant.token] : []; // a per-segment VIEW (`segmentViews`) IS one segment: never widened to its troop (#4441 part 3b)
    const tokens = troopTokens(combatant);
    if (tokens.length > 1) return tokens;
    const seen = new Set();
    const out = [];
    for (const { token } of troopSegmentActors(combatant)) {
      if (token?.id == null || seen.has(token.id)) continue;
      seen.add(token.id);
      out.push(token);
    }
    return out.length > 1 ? out : tokens;
  } catch {
    return [];
  }
}

/**
 * The smallest `measure(a, b, gridSize)` over every pair of segments (Infinity when either side has no token). With `seesFrom`, only pairs that SEE each other count when any does, so a
 * caller that also tests `anySegmentSees` gets one consistent answer: a distance that some seeing pair actually has. With no seeing pair it is the plain minimum.
 */
export function nearestSquares(from, to, gridSize, measure, seesFrom = null) {
  let best = Infinity;
  let bestSeen = Infinity;
  for (const a of segmentTokensOf(from)) {
    for (const b of segmentTokensOf(to)) {
      const d = measure(a, b, gridSize);
      if (d < best) best = d;
      if (seesFrom && d < bestSeen && seesFrom(a, b)) bestSeen = d;
    }
  }
  return bestSeen !== Infinity ? bestSeen : best;
}

/** True when some segment of `from` sees some segment of `to` (`seesFrom(tokenA, tokenB)`). */
export function anySegmentSees(from, to, seesFrom) {
  for (const a of segmentTokensOf(from)) {
    for (const b of segmentTokensOf(to)) {
      if (seesFrom(a, b)) return true;
    }
  }
  return false;
}

/**
 * The segment tokens of `from` that are within `squares` (+ `epsilon`) of some segment of `to` AND see it: the only segments a reach-limited attack may be made from.
 * `[]` when none is.
 */
export function segmentsInReach(from, to, { squares, gridSize, measure, seesFrom, epsilon = 0 }) {
  const targets = segmentTokensOf(to);
  return segmentTokensOf(from).filter((a) => targets.some((b) => measure(a, b, gridSize) <= squares + epsilon && seesFrom(a, b)));
}

/**
 * #4450: the segment of the TARGET `to` a Strike from the token `from` is rolled against: the nearest (`measure`, in squares) segment that is within `squares` (+ `epsilon`) and seen by
 * `from` (`seesFrom(from, segment)`); a tie keeps the earlier segment, so the primary wins when nothing is nearer. pf2e reads the target token for `target:distance`, the range increment, cover
 * and flanking, so the primary's token would give a later segment's attacker the primary's distance. Null when no segment qualifies (or either side has no token): the caller keeps its own token.
 */
export function nearestSegmentToken(from, to, { squares = Infinity, gridSize, measure, seesFrom, epsilon = 0 }) {
  try {
    if (!from) return null;
    let best = null;
    let bestDistance = Infinity;
    for (const b of segmentTokensOf(to)) {
      const d = measure(from, b, gridSize);
      if (d <= squares + epsilon && d < bestDistance && seesFrom(from, b)) {
        best = b;
        bestDistance = d;
      }
    }
    return best;
  } catch {
    return null;
  }
}

/**
 * #4441: the token a Strike rolls against: `nearestSegmentToken` (nearest segment within `squares` of `from`; `seesFrom` defaults to "sees", for the flows that never tested sight) or, when none
 * qualifies, the target's own `token` (today's behaviour). A non-troop answers its own token either way.
 */
export function rollTargetToken(from, target, { squares = Infinity, gridSize, measure, seesFrom = () => true, epsilon = 1e-6 } = {}) {
  return nearestSegmentToken(from, target, { squares, gridSize, measure, seesFrom, epsilon }) ?? target?.token ?? null;
}

/**
 * #4441: the closest pair `{ from, to, distance }` of segment tokens (one of `from`'s, one of `to`'s) within `squares` (+ `epsilon`) that SEE each other (`seesFrom(a, b)`); an earlier pair wins a tie, so
 * the primaries win when nothing is nearer. Null when no pair qualifies. For a caller that needs the token a burst is centred on, not only the distance.
 */
export function nearestPair(from, to, { squares = Infinity, gridSize, measure, seesFrom = () => true, epsilon = 0 } = {}) {
  try {
    let best = null;
    for (const a of segmentTokensOf(from)) {
      for (const b of segmentTokensOf(to)) {
        const d = measure(a, b, gridSize);
        if (d <= squares + epsilon && (best === null || d < best.distance) && seesFrom(a, b)) best = { from: a, to: b, distance: d };
      }
    }
    return best;
  } catch {
    return null;
  }
}
