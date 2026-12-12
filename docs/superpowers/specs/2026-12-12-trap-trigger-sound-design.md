# Combat audio: trap trigger sound (#2234)

Refs #2234, stays open as the tracker. Follow-up to #2120 (combat audio, closed as verified).

**Builds on:** #2120's slots and shortlist (`docs/superpowers/specs/2026-12-11-combat-audio-from-installed-packs-design.md`, `scripts/dungeon-sound.mjs`, `scripts/sound-slots.mjs`) and `handleTrapTokenMove` in `scripts/trap-combat.mjs`. No pack audio is copied into this repository (the PSFX licence: no redistribution, no use for AI or machine learning).

## Problem

Trap triggers have no sound. The header note in `dungeon-sound.mjs` says traps resolve through a GM-narrated setpiece with no deterministic "triggered" event.

## Findings

- That note is out of date: #755 and #839 made traps automatic. `handleTrapTokenMove` is the one place a trap fires. In its trigger branch it sets the hazard's `trapTriggered` flag, announces the trap in chat and calls `triggerTrap`, which has no other callers.
- A trap with the `trapDisabled` flag skips the announcement and the trigger. Only party members trigger traps (`isPartyActor`), and the hook runs on the active GM client.
- `playSound` broadcasts to every client by default, so one call on the GM side is heard by everyone.
- Candidate folders in the installed packs, by name only: `gAudioBundle-3/src/Mechanism`, `gAudioBundle-4/src/Ui Mechanical`, `gAudioBundle-2/src/Electro Mechanics Toolkit`, `gAudioBundle-2/src/Elements Gears`, `gAudioBundle-1/src/Alarms`. PSFX has no trap folder.

## Approaches

1. **One `trapTrigger` slot (chosen).** Most traps carry no single clear damage type, and one slot is one sound to pick by ear.
2. A slot per trap damage type, as the spell slots have. Multiplies the sounds to audition for little gain. Rejected.

## Design

1. **The hook.** In the trigger branch of `handleTrapTokenMove`, right after the `trapTriggered` flag is set and before the chat announcement and the damage, the module calls a new `playTrapSound()`. It plays only for a live trap: a disabled trap skips the announcement and the trigger today, so it skips the sound too. This is the only path that fires a trap, so one call covers every trap, including ones the module places.
2. **Broadcast and failure.** The call runs on the active GM client and `playSound` broadcasts to all clients, so everyone hears it once. A sound failure is logged and never stops the trap from resolving (`playSlot` already swallows errors).
3. **The slot.** A new `trapTrigger` slot in `sound-slots.mjs` with a bundled fallback and the shortlist above, for the owner to audition by ear in the sound preview. A GM override replaces the default as for the other slots.
4. **The out-of-date note.** The header comment in `dungeon-sound.mjs` that says trap triggers have no clean hook is corrected.
5. **Left out.** Sounds for detecting a trap and for disabling one: filed by the reporter if the owner wants them.

## Testing

A live trap trigger plays the slot once; a disabled trap, a trap already triggered and a detection-only move play nothing. The sound is requested before the announcement. A failing sound never stops the trap. Slot resolution, override and fallback as for the other slots, and every shortlisted path is a folder name with nothing copied. After merge the ticket goes to `verification`: a live party member stepping on a trap, with the sound picked by ear in the sound preview first, and a disabled trap staying silent.

## Architecture impact

None expected: edits to the trap and sound files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart. The packs must be present on the live Foundry for the pack sounds to play.
