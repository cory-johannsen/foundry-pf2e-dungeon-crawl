# Troop condition reads still on one segment in dungeon-combat.mjs (#3602)

Refs #3602, #3480, #2388, #3601. Date 2026-12-21.

## What the code shows (`scripts/dungeon-combat.mjs`, frozen under #2388)

PR #3601 (the #3480 conversion of 48 modules to troop-wide condition helpers) was still open when this was written, so `troopHasCondition` was not in `main`. The direct condition reads left in `dungeon-combat.mjs` fall into two groups by what they feed. Line numbers are from this writing; the plan re-greps. The ticket counts 13; 12 were found, and the plan re-greps for the last.

**Reads that only decide something go troop-wide** (RAW: a troop is one creature):

- ~3886: `hasCondition("prone")` before `increaseCondition("prone")` (the kneeling enemy). Prone is not valued, so a whole-troop read only avoids a pointless increase.
- ~8177: the AI's own `conditions` list for a combatant (`actor.conditions` slugs); it becomes the union across segments.
- ~8409: the escalation `whenCarrying` read. It needs the condition item itself (`sourceFamilyOf`, `sourceActorOf` read its flags), so it finds a matching item on any segment.
- ~10211: the Quickened check ("already quickened").
- ~13371, ~13549, ~13581: the `conditionValue` lambdas passed to leaf modules. A value read takes the maximum across segments.

**Reads that feed a write on that same item stay per-actor:**

- ~13319, ~13373, ~13421: the `raiseCondition` read before `increaseCondition`.
- ~13382: the `lowerCondition` loop that decreases.
- ~15745: the Sustain refresh check, which decides whether this segment receives the condition (a segment lacking it must still get it).

## Design (owner approved 2026-12-21)

1. **The rule from the ticket:** a read that only decides something reads the whole troop; a read that feeds an edit, delete or per-segment create of that item stays per-actor.
2. **Extraction, not edits in the frozen file.** New `scripts/combat-condition-reads.mjs` exports four thin readers delegating to #3601's helpers: `troopPresent(actor, slug)`, `selfConditionSlugs(actor)`, `carriedCondition(actor, slug)` (the item, found on any segment) and `conditionValueOf(actor, slug)` (maximum). `dungeon-combat.mjs` changes only by one-line call-throughs at the first-group sites.
3. **A marker on the second group**, `// per-actor: <why>`, so the #3480 scan guard can require it on every remaining direct read in `dungeon-combat.mjs`; the guard otherwise allows nothing there.
4. **Dependency.** The plan starts only after #3601 lands, since it names helpers from that PR; if the helper names change on merge, the plan follows them.
5. **Source-pin tests.** Tests that read `dungeon-combat.mjs` as text pin some of these lines. The plan greps for them and runs them before the PR.

## Tests (live-shaped)

A two-segment troop (`otherSegments` an Array of actors) with a condition on one segment only:

- Quickened on the second segment makes the first segment's "already quickened" check true.
- `selfConditionSlugs` lists the union, once each.
- `carriedCondition` finds a sibling segment's escalation condition with the right source family.
- `conditionValueOf` returns 2 when segments hold frightened 1 and 2.
- A non-troop is unchanged.
- The raise, lower and refresh reads stay per-actor (a segment without the condition still receives it).
- The scan guard fails on an unmarked direct read in `dungeon-combat.mjs`.

## Architecture impact

New `scripts/combat-condition-reads.mjs`, imported by `scripts/dungeon-combat.mjs`, importing `scripts/troop-segments.mjs` and `scripts/combat-primitives.mjs`. Run `update-architecture-docs` in the implementing PR; the cycle check from #3480's plan applies.

## Deployment impact

World reload.
