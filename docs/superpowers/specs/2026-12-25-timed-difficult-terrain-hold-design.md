# A basic-burst row that makes timed difficult terrain and holds creatures in it (#3718)

Refs #3718, #3094, #1104, #984, #3647, #3649. Date 2026-12-25.

## What exists today

- `createZone` (`scripts/prose-zones.mjs`, #984) places a timed Region with the module's Terrain behavior for a burst, emanation or cone. It records `expiresAtWorldTime`; `sweepExpiredZones` removes it on the world clock; it is also removed at combat end and when its source is defeated. The terrain params carry a per-mode difficulty level (1 is difficult terrain). #2740 is closed.
- Solidify Mist (#1104, `scripts/area-move.mjs`) is the precedent for the hold. It creates a zone, rolls the save, and on a failure applies Immobilized plus a token flag `solidifyMistHold` with `{ zoneRegionId, escapeDC, sourceId, endsWhen }`. A `deleteRegion` hook frees every creature held by that zone; an Escape candidate rolls against the marker's DC.
- Pack text, Lomori Sprout's Take Root (2 actions, `rage-of-elements-bestiary/lomori-sprout.json`): requires the sprout on the ground; it plants itself; roots erupt in a 5-ft burst within 60 feet, 4d4 bludgeoning (`area-damage`), Reflex DC 20 basic; on a failed save a creature is Immobilized until it Escapes (DC 20). The roots make the area difficult terrain for 1 minute, after which the area is no longer difficult terrain and creatures still immobilized automatically Escape.
- Take Root is a GM card today: the basic-burst rows (#3647, #3649) have neither a zone nor a held-creature rider.

## Design (owner approved 2026-12-25): two optional fields on the reviewed basic-burst row

1. **`zone`** on a row: `{ difficult: true, durationSeconds: 60 }`. Before the saves the executor creates the burst-shaped Region at the burst centre through the existing `createZone` (injected core, no combat-core import), with terrain params meaning plain difficult terrain for every movement mode. **Plan Task 1** reads `terrain.mjs` for the exact per-mode `levels` shape and records it. If the zone cannot be created, nothing is spent and the GM gets the same "resolve it by hand" whisper Solidify Mist posts.
2. **`hold`** in a rider on the failed degrees: `{ hold: "immobilized", escapeDC: 20 }`, in the rider vocabulary of #3649. A creature that really gains Immobilized (not negated, not already held) gets the hold marker bound to the zone's region id with `endsWhen: ["escape", "zoneEnds"]`. A creature already Immobilized by something else gets no marker (as in Solidify Mist), so this effect cannot free it.
3. **Release is the existing hook.** When the zone expires or is removed, `deleteRegion` frees every creature it holds: "automatically Escape". The Escape candidate reads the marker, so the AI can Escape at DC 20 earlier. Its wording takes a `subject` from the marker ("the roots"), so it does not say "the mist".
4. **Take Root's row** (`rangeFeet 60`, burst 5 ft, Reflex DC 20, 4d4 bludgeoning with `area-damage`, `zone`, `hold` on failure and critical failure) is added by the plan from the pack text, hash-pinned like the other rows. `gmNote` keeps the "plants itself" and on-the-ground requirement for the GM.
5. **#3094 (Cleansing Earth).** Its zone half is already served by `createZone`; it needs nothing from this spec. #3094 stays its own ticket.
6. **Left out:** Lomori Sprout's other abilities, and a hold from any source other than a zone.

## Tests (live-shaped)

The real Take Root item on an unlinked Lomori Sprout; Regions as the scene returns them.

- A burst creates one Region with the 1-minute expiry and difficult terrain for land.
- A failed save gives Immobilized and the marker bound to the region; a success gives neither.
- A creature already Immobilized by the mist keeps its marker and gets none.
- Removing the Region frees the held creature; the DC 20 Escape roll also frees it.
- A zone-creation failure spends nothing and whispers.
- Changed Take Root text keeps it a GM card.

## Architecture impact

Extends `scripts/npc-basic-burst.mjs` (validator), `scripts/npc-basic-burst-execute.mjs` (executor) and the Escape candidate wording. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
