/**
 * #4384: which segment of a troop makes a Strike. Troop Defenses (NPC Core, pf2e 8.7.2): "You can measure flanking, cover, and the like using
 * the center of any segment." The attacker chooses, so a segment that flanks the target is preferred (off-guard, -2 AC), then the one with the
 * least cover (`pick`, the same switch as #2530's COVER_PICK), then the first segment (today's behaviour). One segment supplies both for one attack.
 *
 * A leaf: no imports, no Foundry globals. The caller supplies `isFlankingFrom(token, target): boolean` and `coverRankFrom(token, target): number`;
 * a throw, or a non-finite rank, means "no line" for that segment (exactly as pickCoverSegments treats it).
 */

const safe = (fn, ...args) => {
  try {
    return fn(...args);
  } catch {
    return undefined;
  }
};

/** Returns `{ token, reason }`; `reason` is "flanking" | "cover" | "first" | "only". `token` is undefined when there are no segments. */
export function pickAttackerSegment(segmentTokens, target, { isFlankingFrom, coverRankFrom, pick = "leastCover" } = {}) {
  const list = Array.from(segmentTokens ?? []);
  if (list.length === 0) return { token: undefined, reason: "first" };
  if (list.length === 1) return { token: list[0], reason: "only" };
  const flanking = typeof isFlankingFrom === "function" ? list.filter((t) => safe(isFlankingFrom, t, target) === true) : [];
  const pool = flanking.length ? flanking : list;
  let best = null;
  if (typeof coverRankFrom === "function") {
    for (const token of pool) {
      const rank = safe(coverRankFrom, token, target);
      if (!Number.isFinite(rank)) continue;
      if (!best || (pick === "mostCover" ? rank > best.rank : rank < best.rank)) best = { token, rank };
    }
  }
  if (flanking.length) return { token: best?.token ?? flanking[0], reason: "flanking" };
  // no flank: a segment is only "picked for cover" when it differs from simply taking the first
  if (best && best.token !== list[0]) return { token: best.token, reason: "cover" };
  return { token: list[0], reason: "first" };
}
