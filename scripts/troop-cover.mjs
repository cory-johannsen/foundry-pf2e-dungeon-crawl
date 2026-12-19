/**
 * #2530: which segment centres a cover check measures between, for a troop on either side.
 *
 * Pack text (Troop Defenses, pf2e 8.7.2): "You can measure flanking, cover, and the like using the center of any
 * segment." The measuring creature chooses, so against a troop (or from one) it takes the pair of segment centres
 * giving the LEAST cover. That is the rules as written and the owner's accepted reading (relayed by the dispatcher);
 * the spec's looser "best cover" is the one-line switch below.
 *
 * Pure: no Foundry globals. `coverInputFor` (combat-leaves-3.mjs) supplies the Foundry-reading callbacks.
 */

import { troopTokens } from "./troop-segments.mjs";

/** ONE-LINE SWITCH: "leastCover" (rules as written, the attacker picks) or "mostCover" (the spec's "best cover"). */
export const COVER_PICK = "leastCover";

/**
 * The tokens a cover check may measure from/to for one side: a segment view (a caught segment, #2530) is that segment
 * alone; a troop combatant is every segment token; anything else is its own token (a pseudo attacker `{ token }` too).
 */
export function coverTokensOf(side) {
  if (side?.segmentTokenId != null && side.token) return [side.token];
  return troopTokens(side);
}

/**
 * Chooses the segment pair. `inputFor(a, t)` builds the cover input for a token pair; `coverOf(input)` returns the
 * cover bonus rank (a non-finite rank, or a throw, means "no line": such a pair is only chosen when every pair has
 * none). The lowest rank wins ("mostCover": the highest), first pair on ties. With one token on each side it returns
 * that pair without calling `coverOf`.
 */
export function pickCoverSegments(attackerTokens, targetTokens, inputFor, coverOf, pick = COVER_PICK) {
  const attackers = Array.from(attackerTokens ?? []);
  const targets = Array.from(targetTokens ?? []);
  if (attackers.length <= 1 && targets.length <= 1) return { attacker: attackers[0], target: targets[0] };
  let best = null;
  let fallback = null;
  for (const attacker of attackers) {
    for (const target of targets) {
      fallback ??= { attacker, target };
      let rank;
      try {
        rank = coverOf(inputFor(attacker, target));
      } catch {
        rank = Infinity;
      }
      if (!Number.isFinite(rank)) continue;
      const better = !best || (pick === "mostCover" ? rank > best.rank : rank < best.rank);
      if (better) best = { attacker, target, rank };
    }
  }
  return best ? { attacker: best.attacker, target: best.target } : (fallback ?? { attacker: undefined, target: undefined });
}
