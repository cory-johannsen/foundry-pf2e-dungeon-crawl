# Offer both templates of a "choice of" ability: Zoaem's Behold! (#4521)

Refs #4521, #4441, #4483. Stays open as the tracker. Owner approved the design 2026-12-31.

## Intent

Behold! offers only the 10-ft emanation, never the 5-ft burst within 60 ft, so it never reaches a foe beyond 10 ft. It is fail-closed (a subset of the rules as written), so an enhancement.

## Finding

The real pack text (`pathfinder-monster-core`, Zoaem): "the zoaem's choice of a @Template[emanation|distance:10] or a @Template[burst|distance:5] within 60 feet", two actions, frequency once per hour, a Will save (DC 17) with incapacitation. `parseSaveAbility` (`scripts/npc-ability-parse.mjs` ~978) takes only the first `@Template`.

## Design

1. When the preamble gives "choice of a @Template[A] or a @Template[B]", the parser records the second template as `alternateShape` (a burst keeps its stated range, through the existing burst-range rule). Only that exact wording opens it, so no other ability's offers change.
2. The candidate builder emits two entries for the one item, one per shape. The burst entry reuses the #4483 burst-centre placement (the picked centre carries `centerId`). The frequency is shared, because it is one ability; the executor applies the shape the chosen entry names.
3. Tests first, live shape: the real item text with its derived frequency; an emanation entry and a burst entry offered together; a foe at 30 ft reachable only by the burst; an ally in the burst's reach (reported, as #4483); no change for an ability with one template.

## Non-goals

No other "choice of" wordings (a planner finding of more is reported, not folded in). No change to the save, degrees or conditions.

## Architecture impact

None expected (the parser and the candidate builder keep their imports); the planner confirms.

## Deployment impact

`scripts/` is installed module code: the release job assigns a version. No restart.
