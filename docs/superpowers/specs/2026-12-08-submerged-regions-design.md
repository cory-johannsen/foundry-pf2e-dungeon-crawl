# Submerged Regions Start Breath-Holding (#1201)

**Issue:** #1201 — underwater scene regions that start creatures holding their breath. Deferred from #1095. Related: #1202 (player-facing air display), #1043 (generating terrain Regions).

**Builds on:** `docs/superpowers/specs/2026-10-09-complete-drowning-rules-design.md` (#1095), `scripts/breath-hooks.mjs` (`restoreAir`), `scripts/breath-math.mjs` (`maxAirRounds`, `extensionFactor`), `scripts/save-outcome-effects.mjs` (`Effect: Remaining Air`), `scripts/terrain.mjs` (`terrainAt`, the Terrain behavior), and the "doesn't breathe" predicate from #1395 in `scripts/npc-ability-parse.mjs`.

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose: a `submerged` flag on the water Terrain behavior; air resets to full on leaving.

## Summary

#1095 models holding your breath, air loss and suffocation for creatures that already hold their breath (for example from a Drown save). This adds a `submerged` setting on the module's water Terrain behavior so that a creature ending its movement in such a Region starts holding its breath automatically, and stops when it ends movement outside.

## Intent and why

In PF2e you hold your breath when submerged; swimming at the surface needs no air. Nothing in the module marks a Region as submerged, so flooded rooms and deep pools cost nobody air unless the GM applies the effect by hand.

## Goals, non-goals, anti-goals

- **Goals:** an optional `submerged` flag; automatic start on entry and stop on leaving; exemptions for creatures that need no air; works on any scene.
- **Non-goals:** generating submerged Regions in dungeons (#1043); a player-facing air display (#1202); ticking air outside combat.
- **Anti-goals:** surface water costing air; removing an air effect the Region did not create; a mid-path position costing air.

## Findings

The module's Terrain behavior has a `water` kind that drives swimming movement but says nothing about air. #1095 provides the air effect and `restoreAir` (it removes the effect and suffocation, and Unconscious unless the creature is at 0 HP). #1349 and #1395 already decide who can't breathe water (aquatic and amphibious creatures can) and who does not breathe at all. #1043, which would generate terrain Regions, is still unspecified.

## Approaches

1. **A `submerged` flag on the water Terrain behavior (chosen).** Existing water Regions are unchanged; works on any scene.
2. Every water Region counts as underwater. Simpler, but makes surface swimmers hold their breath. Rejected.
3. A separate behavior type. Clean but duplicates the terrain query and Region cleanup. Rejected.

On leaving: reuse `restoreAir`, so air resets to full (chosen), over keeping the remaining air or a one-round delay, neither of which PF2e defines.

## Design

1. **Flag.** The module Terrain behavior (`pf2e-dungeon-crawl.terrain`) gains an optional `submerged` boolean, meaningful only with kind `water` and off by default. `terrainAt` reports it. The behavior's data model and config sheet get the field.
2. **When it fires.** The active GM client checks a token's position when its movement ends, when it is created, and when a Region is created, changed or deleted. Mid-path positions are ignored. Elevation is part of the point test.
3. **Entering.** The creature gets `Effect: Remaining Air` through the same function #987 and #1095 use, at `5 + Con modifier` rounds with the Breath Control factor, flagged as created by a submerged Region, with a short chat line. Exempt: aquatic and amphibious creatures; creatures whose own data says they do not breathe (#1395's predicate); a creature that already carries a Remaining Air effect (for example Drown).
4. **Leaving.** The module calls `restoreAir`, so air resets to full. Only effects the Region created are removed, so a Drown effect runs to its own end.

## Error handling and edge cases

- An unreadable Region or terrain result means "not submerged": no air effect is created and none removed.
- Overlapping submerged Regions count as one; the creature leaves only when it is in none.
- A GM-less client does nothing.
- Deleting a submerged Region while creatures are inside it removes their Region-created effects.

## Testing

Entry starts breath-holding and exit stops it; each exemption; a Drown effect is untouched by leaving; only the end-of-move position counts; a non-submerged water Region does nothing; the flag defaults to off and the terrain query reports it; a GM-less client does nothing.

## Architecture impact

A new `scripts/submerged-regions.mjs` likely means a `docs/architecture.md` refresh in the same merge.

## Deployment impact

None.

## Left to the builder

The file name and where the flag's data model and config sheet live; the chat line wording; how Region changes are detected efficiently.
