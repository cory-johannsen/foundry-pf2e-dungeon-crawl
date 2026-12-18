# Tor Linnorm Pyroclastic Breath smoke rider (#2418)

Refs #2418, #2096, stays open as the tracker. Left out of #2096 (`docs/superpowers/specs/2026-12-12-pyroclastic-breath-candidate-design.md`). Text is from pf2e 8.7.2 (Tor Linnorm).

**Builds on:** #2096's breath candidate (`parseBreathWeaponEffect`, `castBreathWeaponAndApplyDamage`) and the spell-region machinery (`scripts/spell-region.mjs`: `placeSpellRegion`, `sweepExpiredSpellRegions`, `removeCombatSpellRegions`).

## Real text

Pyroclastic Breath (2 actions): a 60-foot cone, 20d6 fire, basic Reflex DC 46, recharge 1d4 rounds. At the start of the linnorm's next turn the cone is covered in thick smoke dealing an additional 10d6 fire to all creatures in the area (basic Reflex DC 46). A creature that spends an entire round in the smoke with open eyes must succeed at a Fortitude DC 44 save or be Blinded for 1 minute. The smoke dissipates after 1 minute (5 rounds in strong wind, sooner in more powerful winds).

## Design

1. **Scope.** One reviewed entry for the Tor Linnorm's Pyroclastic Breath, pinned by `descriptionHash`; a changed text disables it. The first blast is unchanged.
2. **Remember the cone.** When the breath resolves, a smoke record is stored on the scene: the cone's geometry (as drawn for the blast), the source combatant, a start time and an end time of 1 minute of world time (or until the combat ends, the module's rule for 1-minute-or-less areas). It reuses the spell-region machinery so the smoke shows on the map.
3. **The extra blast.** At the start of the linnorm's next turn the module rolls 10d6 fire for every creature inside the smoke and posts a basic Reflex DC 46 save for each, through the same damage roll as the first blast, so resistances, weaknesses and save scaling apply as the system computes. It happens once.
4. **Blinded.** A creature that ends a full round inside the smoke (at the end of its own turn, having been inside since its previous turn started) makes a Fortitude DC 44 save or is Blinded for 1 minute. "Open eyes" is a GM note, because the module cannot see it: the save is rolled for every creature that qualifies by position.
5. **The AI.** No new candidate: the smoke follows the breath. A creature leaving the smoke is a limitation unless an existing hazard-avoidance seam covers it.
6. **Wind.** The strong-wind shortening is a GM note.
7. **Display.** The card names the smoke, its DC and its remaining time.
8. **Left out.** Open or closed eyes, wind, and the smoke blocking line of sight (the text does not say it does).

## Dependencies

#2096 (merged) and the spell-region machinery.

## Owner-review points

Treating "a round in the smoke" as ending a turn inside it, and rolling the Blinded save regardless of eyes, are this spec's calls.

## Testing

The breath stores one smoke record with the cone and the 1-minute end; at the linnorm's next turn start each creature inside takes the second blast with the basic save scaling and one outside takes nothing; the blast happens once; Blinded saves are rolled for creatures that stayed in for a full round and not for those who left; the smoke is removed at 1 minute and at the end of combat. Fixtures carry the live shape of the region and its flag data as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
