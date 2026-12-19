# AI Wall of Fire places a Region (#1991)

Refs #1991, #1594, #1590, #1574. Builds on #2115 (`scripts/spell-region.mjs`, `placeSpellRegion`), the zone machinery (`scripts/prose-zones.mjs`: `buildZoneRegionData`, `bestConeFacing`, `pointInPolygon`), #1594 fire-source detection and #1422 darkness readers.

## Problem

#2115 places Regions for AI casts of lasting fire and darkness spells that have a burst, cylinder or emanation area, so Darkness is covered. Wall of Fire (pf2e 8.7.2) has no `system.area` and no target: "a 5-foot-thick wall of flame in a straight line up to 60 feet long and 10 feet high, or a 5-foot-thick, 10-foot-radius ring ... Everything on each side of the wall is Concealed from creatures on the opposite side. Any creature that crosses the wall or is occupying the wall's area at the start of its turn takes 4d6 fire damage" (heightened +1d6). The AI's area-spell path never offers it, so it is never cast and leaves no Region.

## Design

1. **Scope.** Only the straight-line Wall of Fire. The ring and other wall spells are left out (reporter follow-up).
2. **Reviewed row.** A small data table matched by spell slug and text hash (a changed text disables the entry): line length 60 ft, thickness 5 ft, height 10 ft, duration 1 minute, damage 4d6 fire (+1d6 per rank), no save. The row is what makes the AI offer the spell.
3. **Placement.** The line is aligned to one of eight compass directions, from a square within the spell's 120 ft range, chosen to separate the caster from the most enemies and cross the fewest allies, scored like `bestConeFacing` (#1702, same tie-break). Never cast when the line would catch only allies.
4. **Region.** A thin polygon built through `buildZoneRegionData`, carrying the same `flags.pf2e.origin` as #2115's helper plus the module `spellRegion` flag (`castKey`, `expiresAtWorldTime`, `endsWithCombat`), so #1594 and Drench see it unchanged. It ends on duration end, Drench counteract, and combat end (the #2115 short-spell rule). A Region failure is logged and never blocks the cast.
5. **Damage.** (a) Start of turn: a creature whose centre is inside the Region takes the damage. (b) Crossing: a creature whose move crosses the line (pre-move and post-move positions tested against it) takes it once per crossing. There is no save: the pack text (spells/spells/rank-4/wall-of-fire.json, pf2e 8.7.2) reads "Any creature that crosses the wall or is occupying the wall's area at the start of its turn takes 4d6 fire damage" and says nothing of a save, so the damage is flat and goes through the normal damage path (immunity, resistance, weakness). A save would be a house rule and needs the owner's approval; none is specified here.
6. **Concealed.** A card note only; the module has no per-side concealment model.
7. **Elevation.** The wall is 10 ft high; a creature above 10 ft is caught by neither trigger.

## Owner-review points

The compass-aligned line (eight directions) is the module's choice; the rules allow any straight line. The crossing test compares positions before and after a move, so a creature that crosses and returns within one move is not caught.

## Testing

Best-line choice and ally-only rejection; the Region's origin flags read by the fire-source and darkness readers; expiry on duration end, Drench and combat end; start-of-turn occupant hit once, crosser hit once, flyer above 10 ft unhit; heightened +1d6 per rank; a Region failure never blocks the cast; a spell outside the table is unchanged. Fixtures carry the live shape of a spell's area and duration and of a placed Region's flags as well as the compendium shape.

## Architecture impact

One new script and one data table; the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
