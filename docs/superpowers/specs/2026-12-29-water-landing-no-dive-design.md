# Falling into water: no intentional-dive path is needed (#4238)

Refs #4238, #3421, #2220, #2592. Stays open as the tracker. Owner-approved design (2026-12-29).

## The rule (Player Core, "Falling"; `journals/gm-screen.json`, read)

"If you fall into water or a soft substance, calculate damage as though the fall were 20 feet shorter, 30 if you intentionally dove in (up to the depth of the substance)." A dive is a creature choosing to jump in; 20 is the default and 30 the intentional-dive exception.

## Every place the module makes a creature fall (read on origin/main)

- A carried creature released in the air (`dungeon-strike-riders.mjs` ~695, `carry-landing.mjs`): dropped by its captor, never dives.
- A flyer that loses flight (`flyer-fall.mjs` ~95): forced, never dives.
- A forced move over a drop-off (`area-move.mjs`, `resolveForcedMoveHazards`): pushed, never dives. No generator emits drop-off cells yet (the scene flag is manual).
- Called Shot's wings (`called-shot.mjs`): no fall damage at all.
- Flying Strikes (Wailing Dive, Eagle Dive): fly-and-Strike attacks, not falls.

Nothing lets a creature choose to jump or drop down; a token dragged off a ledge is not a module fall and the module has no hook for it. So "a released creature never dives" (the header of `carry-landing.mjs`) is complete today.

## Design

1. **Decision recorded.** No intentional-dive path is added; the 20 ft figure is correct for every fall the module models. `carry-landing.mjs`'s header stays accurate; the plan adds a short note to the fall section of `docs/architecture.md` if one exists.
2. **A pinned test.** Every module fall path that uses the water reduction applies exactly `WATER_SOFT_LANDING_FEET` (20) and none takes a `dove` argument. A future voluntary-descent action that wants 30 fails the pin and has to be specced. The test names the fall paths above so an added path is noticed.
3. **A named future extension (no code now).** A voluntary descent would carry an explicit `dove: true` into the landing reduction (30, up to the water depth; the module does not model depth, so every water Region would count as at least 30 ft deep for a dive).
4. **Left out.** A dive action; water depth.
5. **Finding for a separate ticket (filed by the reporter, not here).** The forced-move drop-off path applies Cat Fall's reduction but not the water reduction, so a creature pushed off a drop-off into water takes the full fall damage. Low priority: drop-offs are not generated.

## Architecture impact

None (a comment, a doc note and a test).

## Deployment impact

None: `tests/` and docs only.
