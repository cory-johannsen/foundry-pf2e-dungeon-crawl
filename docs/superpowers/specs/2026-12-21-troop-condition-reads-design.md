# Troop condition reads cover every segment (#3480)

Refs #3480, #3445, #3479, #3402, #2530, #3290. Date 2026-12-21.

## Problem

A condition is an item on one segment's actor; pf2e copies no item between segments, and a segment's actor exposes its siblings as `actor.otherSegments` (an Array, `[]` for a non-troop). The module's writes now reach every segment (#3445, #3479), but its reads still see one: `actorHasCondition` (`scripts/combat-primitives.mjs:1481`) has no troop handling, about 16 direct `actor.hasCondition(` calls read their own actor, and `actor.conditions` slug reads do the same. #3477 fixed only `actorIsDeafened` (#3402). The ticket names `scripts/ally-reaction-grants.mjs:176` and `scripts/sound-mimicry.mjs:163`; both read through the `core.actorHasCondition` dependency their tests stub.

Dispatcher ruling: a troop is one creature; the segments are only how pf2e lays it on the grid.

## Design (owner approved 2026-12-21)

1. **Aggregation.** A presence read is true when any segment actor of the troop has the condition. A value read (frightened 2, stupefied 1) takes the maximum across segments. A non-troop actor reads only its own conditions, unchanged. Every condition follows the same rule (prone, off-guard, restrained, deafened and the rest); none is per-segment.
2. **Where it lives.** `actorHasCondition(actor, slug)` becomes troop-aware inside `combat-primitives.mjs`, using `isTroop` and `otherSegments` through a leaf helper from `scripts/troop-segments.mjs`. A sibling `actorConditionValue(actor, slug)` returns the maximum. `actorIsDeafened` becomes a one-line wrapper over `actorHasCondition(actor, "deafened")`, so no second copy exists.
3. **Call sites.** The two named sites are fixed by step 2. The direct `.hasCondition(` calls and `actor.conditions` slug reads in `scripts/` are converted to the helper, one line each. The plan lists every one in a table (site, condition, converted, or "per-actor on purpose" with the reason).
4. **A whole-scripts scan guard** (like #3290's) fails on a direct `.hasCondition(`, `.getCondition(` or `actor.conditions` slug read outside `combat-primitives.mjs`, `troop-segments.mjs` and a short reviewed allow-list.
5. **Left out.** Roll-option conditions (off-guard from flanking is a pf2e roll option, not an item) read through pf2e and are unchanged; a segment's own position stays per segment (#2530).

## Tests (live-shaped)

Each site category runs through the real helper, not a stub of `core.actorHasCondition` alone:

- A two-segment troop: Prone on the second segment reads as prone from the first segment's actor, and the reverse.
- Frightened 1 on one segment and frightened 2 on another read as 2.
- A non-troop and a troop with `otherSegments: []` are unchanged.
- The Sound Mimicry deafened filter and Bark Orders `allyDeafened` use the real helper.
- The scan guard fails on a direct read.

## Architecture impact

`scripts/combat-primitives.mjs` imports `scripts/troop-segments.mjs`; the plan checks for an import cycle and runs `update-architecture-docs`.

## Deployment impact

World reload.
