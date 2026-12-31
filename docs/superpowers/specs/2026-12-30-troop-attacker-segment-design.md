# Flanking by a troop is measured from any segment's centre

**Issue:** #4384. Refs #4384, #2530, #619, #2938, stays open as the tracker.
**Builds on:** `scripts/troop-flankable.mjs` (#2938), `scripts/troop-cover.mjs` (#2530, `COVER_PICK`), `scripts/troop-segments.mjs` (`troopTokens`), the strike path in `scripts/combat-strike-executors.mjs` (~198).
**Status:** Design approved by the owner on 2026-12-30.

## Rules text

Troop Defenses (NPC Core, pf2e 8.7.2 glossary): "You can measure flanking, cover, and the like using the center of any segment." The 2026-12-18 geometry spec says "Flanking and cover are measured from any segment's centre."

## What the module does today

| Case | Status |
|---|---|
| Flanking a troop | Done (#2938, closed): each segment is flankable and measured from its own centre; the owner approved the reading "the segment being attacked" on 2026-12-26. Not reopened. |
| Cover against or from a troop | Done (#2530): `troop-cover.mjs` picks the least-cover pair of segment centres (rules as written). |
| A troop segment as the flank partner | Native: pf2e `Token#isFlanking` counts any allied token, and each segment is its own token. |
| Flanking BY a troop | **Missing.** pf2e measures flanking from one token (`this.isFlanking(target)`), and the strike path rolls from the acting combatant's token, the troop's first segment. A troop whose second segment is opposite an ally gets no flanking bonus though the rules allow it. |

## Design

1. **New pure leaf `scripts/troop-attacker-segment.mjs`.** `pickAttackerSegment(troopTokens, target, {isFlankingFrom, coverRank})` returns the segment the troop attacks from: a segment that flanks the target if any; otherwise the least-cover segment, using `COVER_PICK` as `troop-cover.mjs` does today; otherwise the first segment (today's behaviour). One segment per attack, so flanking and cover come from the same centre.
2. **Where it applies.** The NPC strike path for a troop: the strike roll is made with the chosen segment as the origin token. Non-troops and one-segment troops are untouched. The plan's first task counts every strike call site that rolls from `combatant.token` for a troop and lists those that need the pick; spells and area effects already measure from every segment (#2530).
3. **Not reopened.** Flanking a troop (#2938) and the cover pick (#2530) stay as approved.

## Goals / non-goals

- Goals: a troop's attack gets flanking from any segment's centre, consistent with its cover.
- Non-goals: changing which segment is attacked; area effects; a new flanking rule.

## Calls of mine (owner may overrule)

- One segment supplies both flanking and cover for an attack.
- Flanking is preferred over least cover when both are possible, because flanking gives off-guard (-2 AC).
- The first-segment fallback keeps today's behaviour when neither applies.

## Tests

Live-shaped fixtures with segments as separate tokens. A troop whose second segment is opposite an ally flanks and the target is off-guard. With no flanking segment it attacks from the least-cover segment. A non-troop is unchanged. An ally not opposite any segment grants no flank. A source scan pins that the strike path calls the pick. Live: a scratch troop and a PC on opposite sides of a foe, the troop's second segment opposite; the attack card shows the flanking off-guard.

## Architecture impact

New leaf `scripts/troop-attacker-segment.mjs`, imported by the strike path; `docs/architecture.md` gets it in the troop group.

## Deployment impact

none (module code only).
