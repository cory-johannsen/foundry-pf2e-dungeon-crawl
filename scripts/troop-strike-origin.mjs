/**
 * #4384: the segment a troop's Strike is made from. Troop Defenses (NPC Core, pf2e 8.7.2): "You can measure flanking, cover, and the like using
 * the center of any segment." pf2e's strike `variants[i].roll` has no `token` parameter; it takes the origin token from the rolling actor's own
 * active token (pf2e.mjs ~20374, CheckContext ~14671), and each troop segment is an unlinked token with its OWN synthetic actor and items
 * (troop-segments.mjs). So the picked segment attacks by rolling ITS actor's matching Strike, and the cover roll takes that segment's view as the
 * attacker, so flanking and cover share one centre. Damage and riders stay on the combatant's own Strike and HP pool (the caller keeps using them).
 *
 * `strikeOrigin` never throws and never blocks an attack: any problem returns `{ attacker: combatant, strike }`, today's behaviour.
 * Deps (injected so the Strike executors' import graph is unchanged): `coverInputFor(combat, attacker, target)`, `coverBetween(input)`,
 * `isFlankingFrom(token, target)` (default: pf2e's Token#isFlanking on the segment's placeable).
 */
import { isTroop, troopTokens, troopSegmentActors, segmentViewOf } from "./troop-segments.mjs";
import { pickAttackerSegment } from "./troop-attacker-segment.mjs";
import { COVER_PICK } from "./troop-cover.mjs";
import { coverBetween as realCoverBetween } from "./cover-calc.mjs";

const strikeKey = (a) => a?.item?.slug ?? a?.slug ?? a?.item?.name ?? a?.label ?? a?.name;

/** The segment tokens of a troop: `combatant.tokens` when it holds several (#2530), else the other segments through `actor.otherSegments` (#3047, live). */
function attackerSegmentTokens(combatant) {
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
}

/** The segment actor's own Strike matching `strike` (slug, else item name), or undefined. */
function matchingStrike(segmentActor, strike) {
  const key = strikeKey(strike);
  if (key == null) return undefined;
  return Array.from(segmentActor?.system?.actions ?? []).find((a) => a?.variants && strikeKey(a) === key);
}

/** pf2e's own flanking test from one segment's placeable (false with no canvas / placeable). */
function defaultIsFlankingFrom(strike) {
  return (token, target) => {
    const placeable = token?.object;
    const targetPlaceable = target?.token?.object;
    if (!placeable?.isFlanking || !targetPlaceable) return false;
    const segActor = token.actor;
    const weapon = matchingStrike(segActor, strike)?.item ?? strike?.item;
    let reach;
    try {
      reach = segActor?.getReach?.({ action: "attack", weapon });
    } catch {
      reach = undefined;
    }
    return placeable.isFlanking(targetPlaceable, { reach }) === true;
  };
}

/** Returns `{ attacker, strike }`: the segment view and that segment actor's own Strike, or the combatant and `strike` unchanged. */
export function strikeOrigin(combat, combatant, target, strike, deps = {}) {
  const unchanged = { attacker: combatant, strike };
  try {
    if (!combatant || !isTroop(combatant.actor)) return unchanged;
    const tokens = attackerSegmentTokens(combatant);
    if (tokens.length <= 1) return unchanged;
    const { coverInputFor, coverBetween = realCoverBetween, isFlankingFrom = defaultIsFlankingFrom(strike) } = deps;
    const coverRankFrom = typeof coverInputFor === "function"
      ? (token, tgt) => coverBetween(coverInputFor(combat, segmentViewOf(combatant, token), tgt)).bonus
      : undefined;
    const { token } = pickAttackerSegment(tokens, target, { isFlankingFrom, coverRankFrom, pick: COVER_PICK });
    if (!token || token.id === combatant.token?.id) return unchanged;
    const view = segmentViewOf(combatant, token);
    const own = matchingStrike(token.actor, strike);
    return { attacker: view, strike: own ?? strike };
  } catch {
    return unchanged;
  }
}
