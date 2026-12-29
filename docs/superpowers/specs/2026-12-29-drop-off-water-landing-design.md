# Forced-move drop-off into water: apply the water landing reduction (#4243)

Refs #4243, #4238, #2592, #3421. Stays open as the tracker. Owner-approved design (2026-12-29).

## Problem

In `resolveForcedMoveHazards` (`scripts/area-move.mjs` ~474) the `fallReduction(target)` dep returns only Cat Fall's `{ reduction, landsOnFeet }` (#2592). The reduction slot is designed to add a water landing too (its header: "Cat Fall, a water landing: they add"), but nothing fills it, so a creature pushed off a drop-off into water takes full fall damage although the carry-release and flyer-fall paths shorten a fall into water by 20 ft (`softLandingReduction`, `scripts/carry-landing.mjs`).

## Rule (Player Core "Falling", read for #4238)

"If you fall into water or a soft substance, calculate damage as though the fall were 20 feet shorter, 30 if you intentionally dove in." A forced move is never an intentional dive, so 20 ft always applies.

## Design

1. A new dep `landingReduction(target, cell, feet)`: `softLandingReduction(kinds)` for the terrain kinds at the drop-off's landing cell (`landingKinds` from `carry-landing.mjs`, at the lowered elevation): 20 for a water Region, 0 otherwise.
2. `resolveForcedMoveHazards` adds it to Cat Fall's `reduction`, never below 0. `landsOnFeet` is unchanged.
3. `fallPhrase` names each source that applied, e.g. `falls 30 ft, treated as 10 ft by Cat Fall and the water landing`. With no water the Cat Fall text is unchanged.
4. A missing or throwing dep means a normal fall, as for `fallReduction`.
5. Left out: water depth; generating drop-offs (they still come only from the manual scene flag).

## Tests

Water at the landing cell reduces the fall by 20 and adds to Cat Fall; no water gives 0; a short fall into water is no damage; the note names both sources; `kinds` as a Set and as an Array (live and compendium shape); a throwing dep is a normal fall; the carry-landing and flyer-fall results are unchanged.

## Architecture impact

None expected (`area-move.mjs` may import `carry-landing.mjs`; the plan checks the import graph and runs `update-architecture-docs` if it does).

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
