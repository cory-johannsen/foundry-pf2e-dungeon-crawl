# Lasting fire spell Regions (#1594)

Refs #1594. What the detection added by #1594 (`spellFireRegionSources` in `scripts/fire-sources.mjs`) can and cannot see, and what a live verifier must place by hand. Checked against PF2e 8.7.2 (system source `/srv/foundry/data/Data/systems/pf2e/pf2e.mjs`, system pack `packs/spells`, and the JSON export in `~/pf2e-data/packs/pf2e/spells`).

## How a Region comes to exist

- Only `placeRegionFromItem` (pf2e.mjs, called from the chat card's "place area" button and `SpellPF2e.placeTemplate`) writes a spell Region. It sets `flags.pf2e.origin = { name, slug, traits (the spell's trait list), ...item.getOriginData() }` and `flags.pf2e.areaShape`.
- `getOriginData()` gives `actor` (actor UUID), `uuid` (item UUID), `type` ("spell"), `rollOptions`; the spell override adds `castRank` (and `variant`). So `origin.type`, `traits` and `castRank` are on the Region as the plan assumed.
- Caster DC: not on the Region. The hop is `fromUuidSync(origin.actor)` then `fromUuidSync(origin.uuid)` (or the actor's items by id), then `item.spellcasting.statistic.dc.value`. In the source, `SpellPF2e#spellcasting` returns `actor.spellcasting.get(system.location.value)` (the spellcasting entry) and an entry's `statistic` is the system `Statistic`, whose `dc.value` is the spell DC. The property chain exists in 8.7.2; it has still not been exercised on a live caster (the #1422 gap), so the verifier must confirm it.
- Shapes `shapeDataFromEffectArea` can place: burst and cylinder (circle), cone, cube and square (rectangle), emanation (needs the caster to have an active token on the canvas, else it returns null and no Region is created), line. All the shapes in the list below are placeable (burst, cylinder, emanation, square). No lasting fire spell in the list is a cone or a line.

## AI-cast limit

The module's AI casts resolve targets themselves and never open the chat card's placement flow (`scripts/dungeon-combat.mjs`, the cast helper's doc comment around "PF2e's own area-spell chat card offers an interactive `placeTemplate()` flow ... it bypasses that UI entirely"). So an AI NPC's lasting fire spell leaves no Region and is not detected; it stays on `registerSpellFire`. Detection serves GM- and player-placed areas only. Whether AI casts should place a Region is a separate owner decision.

## Fire-trait spells with an area and a non-instant duration (scan result)

The scan (fire trait, an `area`, a duration that is not instant) gives the same 18 spells in the system pack (copied out of the LevelDB `packs/spells` and read from the copy) and in the JSON export.

| Spell | Rank | Area | Duration |
| --- | --- | --- | --- |
| Ash Cloud | 2 | burst 20 | 1 minute |
| Breath of Drought | 2 | burst 10 | sustained (no value) |
| Burning Blossoms | 8 | cylinder 30 | 1 minute |
| Dehydrate | 1 | burst 5 | 1 minute |
| Earth's Bile | 1 | burst 10 | 1 minute, sustained |
| Elemental Confluence | 6 | burst 10 | 1 minute, sustained |
| Ember Doppelganger | 5 | burst 10 | 1 minute, sustained |
| Explosive Dust | 2 | burst 5 | 1 minute |
| Flame Vortex | 6 | cylinder 5 | 1 minute, sustained |
| Floating Flame | 2 | square 5 | 1 minute, sustained |
| Geyser | 5 | cylinder 10 | 1 round |
| Incendiary Aura | 1 | emanation 10 | 1 minute |
| Incendiary Fog | 5 | burst 20 | 1 minute |
| Pyroclastic Truth | 1 | burst 100 | 1 minute |
| Rainbow Fumarole | 8 | cylinder 20 | 1 minute |
| Searing Rain | 5 | burst 20 | 1 minute |
| Shroud of Flame | 3 | emanation 10 | 1 minute, sustained |
| Wildfire | 1 | burst 10 | 1 minute, sustained |

Notes:

- The plan's earlier five-spell list (Earth's Bile, Incendiary Aura, Pyroclastic Truth, Shroud of Flame, Wildfire) is a subset; the rank shown is the spell's base rank (the placed Region carries the cast rank).
- Detection is trait-based, so any of these counts as a "fire" even where the effect is not literally flame (Geyser, Ash Cloud, Dehydrate, Rainbow Fumarole). That follows the plan's rule (fire trait on a placed spell Region); a verifier can treat it as expected.
- Wall of Fire has the fire trait and a 1 minute duration but no `area` field in 8.7.2 (its wall is described in text), and Fireball is a burst with an empty (instant) duration. Neither places a lasting Region through the area button, so neither is detected.
- Instant area spells are excluded by construction; a Region left on the scene by one (the system does not remove it) would still be read as a fire if it has the fire trait and the spell origin. Expiry of a Region at the end of a duration is not something this change handles.

## What the verifier places by hand

On a scene with a water mephit (Drench) and a real spellcaster:

1. Cast Wildfire (burst 10) or Incendiary Aura (emanation 10) from the caster's sheet and press the chat card's "place area" button. For an emanation, the caster's token must be on the canvas.
2. Confirm the Region carries `flags.pf2e.origin.type === "spell"`, the fire trait and `castRank`, and that the fire appears as a source (a Drench candidate offered with its count) for a mephit within 5 ft of a covered square.
3. Confirm the caster's spell DC reached the source (`casterDc`), i.e. the Drench result shows a real `counteract N vs DC D`, not the "by hand" note. This is the #1422 hop to record on #1594.
4. A successful counteract deletes the Region; a failed one leaves it; a second Drench finds nothing.
5. An AI NPC's lasting fire spell will not appear (see the AI-cast limit); use `registerSpellFire` or a hand-placed Region with the same origin flags for that case.
