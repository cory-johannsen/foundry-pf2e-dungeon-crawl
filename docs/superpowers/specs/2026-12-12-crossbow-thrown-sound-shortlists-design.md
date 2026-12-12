# Combat audio: crossbow and thrown strike shortlists (#2237)

Refs #2237, stays open as the tracker. Follow-up to #2120 (combat audio, closed as verified).

**Builds on:** #2120's shortlist (`SHORTLIST` in `scripts/sound-slots.mjs`, `docs/superpowers/specs/2026-12-11-combat-audio-from-installed-packs-design.md`). No pack audio is copied into this repository (the PSFX licence: no redistribution, no use for AI or machine learning). No slot, hook or setting changes.

## Problem

`strikeHitCrossbow` and `strikeHitThrown` have no shortlist candidates, so the sound preview offers nothing to audition for them.

## Findings (from folder and file names in the installed packs)

- Crossbow: `gAudioBundle-3/src/Nocked` is an archery pack whose files include crossbow shots and bolt handling (for example `Nocked_Archery_Firing_Loose_Crossbow1_Carbonbolt_...`). Its other files are bows, so the owner auditions the folder by ear.
- Thrown: PSFX's `ranged-weapons` holds only `guns/revolver` and `longbow`. The one Game Audio Bundle folder named for a javelin (`gAudioBundle-1/src/Amc Javelin 1968`) is a car recording, not a thrown weapon. The sensible stand-ins are whooshes: `psfx/weapon-swooshes/light` and `heavy`, `gAudioBundle-4/src/Whooshes`, `gAudioBundle-1/src/Airy Whooshes`.

## Approaches

1. **Offer the closest folders and let the owner audition by ear (chosen).**
2. Leave thrown with no shortlist and ticket it. The owner would have nothing to audition now. Rejected.

## Design

1. **Crossbow.** `strikeHitCrossbow`: `gAudioBundle-3/src/Nocked` and `psfx/ranged-weapons/longbow` (the closest PSFX folder).
2. **Thrown.** `strikeHitThrown`: `psfx/weapon-swooshes/light`, `psfx/weapon-swooshes/heavy`, `gAudioBundle-4/src/Whooshes`, `gAudioBundle-1/src/Airy Whooshes`. The car folder is excluded. If nothing fits, the bundled thrown sound stays.
3. **Folders, not files.** Entries are folder names validated by the existing `isAllowedSoundFolder`. The pack-layout audit (a shortlisted folder exists on a machine with the packs installed, skipped without them) covers the new entries.
4. **Left out.** A dedicated thrown-weapon recording: nothing in the installed packs, and not planned.

## Testing

The two slots have non-empty shortlists; every entry passes `isAllowedSoundFolder`; no entry points at the car folder; the existing pack-layout audit includes them. After merge the ticket goes to `verification`: the owner auditions the folders in the sound preview and assigns the ones they like.

## Architecture impact

None.

## Deployment impact

A `scripts/` change, so a world reload after the update; no restart.
