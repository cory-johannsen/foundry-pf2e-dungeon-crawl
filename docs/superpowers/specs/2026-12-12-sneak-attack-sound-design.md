# Combat audio: sneak attack sound (#2233)

Refs #2233, stays open as the tracker. Follow-up to #2120 (combat audio, closed as verified).

**Builds on:** #2120's slots and shortlist (`docs/superpowers/specs/2026-12-11-combat-audio-from-installed-packs-design.md`, `scripts/dungeon-sound.mjs`, `scripts/sound-slots.mjs`), the strike sound call in `scripts/dungeon-combat.mjs` (`playStrikeSound`, `strikeSoundContext`) and #1701's off-guard reader on the attack message (`attackSawOffGuard`). No pack audio is copied into this repository (the PSFX licence: no redistribution, no use for AI or machine learning).

## Problem

Sneak attack has no sound of its own. `dungeon-sound.mjs` records that there was no verified way to detect it from a landed strike.

## Findings

- The rogue's Sneak Attack (pf2e 8.7.2, `class-features/sneak-attack`) is a `DamageDice` rule for strike damage with category precision, predicated on `item:tag:sneak-attack` and `target:condition:off-guard`. An `ItemAlteration` adds the `sneak-attack` tag to agile, finesse and non-thrown ranged weapons.
- The module plays strike sounds at the attack roll, before damage is rolled. At that point the attack message's roll options already hold both predicate options when the extra dice will apply, and the module already reads the off-guard half from the attack message (`attackSawOffGuard`, #1701).
- Unverified here: that the pf2e system puts the `item:tag:` option into the attack roll's options. The plan's first step checks it on a live rogue Strike.

## Approaches

1. **A new slot that takes the place of the weapon's normal hit sound, with the existing priorities kept (chosen).**
2. Play it on top of the weapon hit sound. Louder and busier. Rejected.
3. Let it win over the critical sting. A critical is a notable moment of its own, so the shared sting stays. Rejected.

## Design

1. **Detection.** A landed hit is a sneak attack when the attack message's roll options hold both `item:tag:sneak-attack` and `target:condition:off-guard`. The existing off-guard reader supplies one half and a new reader the other; the options may be a Set or an Array in the live message, and both shapes are read. If the live check shows the attack roll does not carry the tag option, the plan reads the damage roll's precision dice instead, and if neither works the slot ships off and the audit says why.
2. **The slot.** A new `strikeSneakAttack` slot in `sound-slots.mjs` with a bundled fallback and a shortlist of folder names only, for the owner to audition by ear in the sound preview: PSFX `weapon-attacks/sword`, `weapon-swooshes/light`, `impacts/slashing`; Game Audio Bundles `gAudioBundle-1/src/Airy Whooshes`, `gAudioBundle-4/src/Whooshes`. A GM override replaces the default as for the other slots.
3. **Priority.** On a landed hit: a blocked hit sounds like a block, then a critical hit gets the shared critical sting, then a sneak attack gets its own sound, then the weapon's normal hit sound. Misses are unchanged.
4. **Who it covers.** Player characters and NPC rogues alike, wherever the module plays strike sounds. An NPC ability named "Sneak Attack" that adds precision damage only in prose carries no weapon tag and stays silent; the audit notes it.
5. **Left out.** Nothing is dropped.

## Testing

The option reader with both options, either alone and neither, with the live shape of the roll options (a Set and an Array). Priority: sneak attack on a normal hit, a critical, a blocked hit and a miss. Slot resolution, override and fallback as for the other slots. Every shortlisted path is a folder name and nothing is copied. After merge the ticket goes to `verification`: a live rogue Strike at an off-guard target, then at a target that is not, with the sound picked by ear in the sound preview first.

## Architecture impact

None expected: edits to the sound files and the strike call site.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart. The packs must be present on the live Foundry for the pack sounds to play, as for the other slots.
