/**
 * #4384: the segment a troop's Strike is made from. Troop Defenses (NPC Core, pf2e 8.7.2): "You can measure flanking, cover, and the like using
 * the center of any segment." pf2e's strike `variants[i].roll` has no `token` parameter; it takes the origin token from the rolling actor's own
 * active token (pf2e.mjs ~20374, CheckContext ~14671), and each troop segment is an unlinked token with its OWN synthetic actor and items
 * (troop-segments.mjs). So the picked segment attacks by rolling ITS actor's matching Strike, and the cover roll takes that segment's view as the
 * attacker, so flanking and cover share one centre. Damage and riders stay on the combatant's own Strike and HP pool (the caller keeps using them).
 *
 * `strikeOrigin` never throws and never blocks an attack: any problem returns `{ attacker: combatant, strike }`, today's behaviour.
 * `targetToken` (#4450) is `deps.targetTokenFor(attackerToken, target)` or null.
 * Deps (injected so the Strike executors' import graph is unchanged): `coverInputFor(combat, attacker, target)`, `coverBetween(input)`,
 * `isFlankingFrom(token, target)` (default: pf2e's Token#isFlanking on the segment's placeable), `reachingTokens(tokens, target)` (#4435: the segments in reach of the target;
 * only those may attack; omitted = every segment).
 */
import { isTroop, segmentViewOf } from "./troop-segments.mjs";
import { segmentTokensOf } from "./troop-reach.mjs"; // #4435: the one segment enumeration (moved here from this file)
import { pickAttackerSegment } from "./troop-attacker-segment.mjs";
import { COVER_PICK } from "./troop-cover.mjs";
import { coverBetween as realCoverBetween } from "./cover-calc.mjs";

const strikeKey = (a) => a?.item?.slug ?? a?.slug ?? a?.item?.name ?? a?.label ?? a?.name;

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
  const picked = pickOrigin(combat, combatant, target, strike, deps);
  // #4450: the token the roll's target options (distance, range increment, cover, flanking) read: the nearest in-reach segment of a troop TARGET, from the segment that attacks. Null keeps `target.token`.
  let targetToken = null;
  try {
    targetToken = typeof deps.targetTokenFor === "function" ? deps.targetTokenFor(picked.attacker?.token, target) ?? null : null;
  } catch {
    targetToken = null;
  }
  return { ...picked, targetToken };
}

function pickOrigin(combat, combatant, target, strike, deps = {}) {
  const unchanged = { attacker: combatant, strike };
  try {
    if (!combatant || !isTroop(combatant.actor)) return unchanged;
    const all = segmentTokensOf(combatant);
    if (all.length <= 1) return unchanged;
    const { coverInputFor, coverBetween = realCoverBetween, isFlankingFrom = defaultIsFlankingFrom(strike), reachingTokens } = deps;
    // #4435: only a segment that reaches the target (and sees it) may attack: the caller's filter names them; none (a stale pick) keeps today's behaviour
    let tokens = all;
    if (typeof reachingTokens === "function") {
      const ok = new Set(reachingTokens(all, target).map((t) => t?.id));
      tokens = all.filter((t) => ok.has(t.id));
      if (tokens.length === 0) return unchanged;
    }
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
