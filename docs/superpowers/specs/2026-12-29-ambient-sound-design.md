# Ambient sound for dungeons and encounters from the sound library (#4281)

Refs #4281, #4165, #4172, #4174, #4195. Stays open as the tracker. Owner-approved design (2026-12-29). This repository is public: this spec, its tests and code name slot keys and library folder names only, never third-party file names; the real map lives only in the private sounds repository.

## Intent

A looping ambient bed for the whole dungeon, matched to its environment, plus an encounter layer that fades in during combat. GM-controlled. Nothing plays when the library is absent.

## Decided with the owner

- **One bed per dungeon plus an encounter layer** (not per-room beds): the bed runs from the start of the run to its end; a different layer fades in for the length of a combat.
- **GM-only control** (an Ambient toggle and a volume slider).
- **Nothing plays without the library.**
- **The mapping is an owner-editable table** like the sound map (#4174).

## What exists (read)

`scripts/audio.mjs` `playSound` is a one-shot, non-looping `AudioHelper.play`. No code uses Foundry playlists or loops. A dungeon has one of 11 environments from its seed (`scripts/environments.mjs`: forest, swamp, desert, urban, mountain, arctic, plains, cave, underground-ruin, underwater, planar). The sounds module (`pf2e-dungeon-crawl-sounds`) has an `ambience` group with the folders `elements`, `fire`, `nature`, `water` and `weather`, and a Foundry playlist pack. `sound-pack-maps.mjs` (`validateSoundMap`, `mappedPool`, `expandSoundMap`) is the precedent for a map.

## Design

1. **Playback (my call).** Foundry's playlist system, not `playSound`: playlists loop, fade, sync late joiners and play on the core "ambient" volume channel, so a player lowers their own ambient volume in Foundry's audio settings and the module needs no broadcast code. The module manages one world playlist, "Dungeon Crawl Ambience", holding the bed and the encounter layer for the current run, cleaned up when the run ends.
2. **Triggers.** Run starts: the bed fades in, looping. A module combat begins in the run's scene: the encounter layer fades in over the bed. Combat ends: the layer fades out; the bed carries on. The run ends or the party leaves the dungeon scene: the bed fades out and the playlist is removed. A reload or late join restores through the playlist's playing state. Real-play scenes only; scratch scenes play nothing.
3. **The map (my call).** An owner-editable file in the sounds repository (not this public repository) maps each of the 11 environments and an `encounter` key to a library folder; a pool of several files is chosen from by the run's seed so a run keeps its bed. Initial proposal, for the owner to edit: forest and plains to `nature`; swamp, underwater, cave and underground-ruin to `water`; mountain, arctic, desert and urban to `weather`; planar to `elements`; the encounter layer to `fire`. An environment with no mapping, or a folder with nothing in it, plays no bed. `validateSoundMap` extends to the ambient map: a key must be an environment or `encounter`, a value a folder under the allowed prefixes.
4. **Control.** The dungeon app panel gets an Ambient toggle and a volume slider, GM only, persisted in the run state for that run. Players use the core audio settings for their own volume.
5. **Without the library.** The sounds module not installed or not active: no playlist is created and no error shown; the panel control is hidden or disabled with the reason "the sound library isn't installed".
6. **Caps (my call).** The 3-second cap on event pools (#4195) does not apply to ambient loops; they are a separate long-sound map. Ambient volume has its own default, lower than `SOUND_VOLUME`.
7. **Left out:** per-room beds, music, a track list UI, per-creature or per-boss layers.

## Tests

The map validator; environment resolution from a seed; the trigger table (run start, combat start, combat end, run end); a missing library plays nothing and creates no playlist; a scratch scene plays nothing; the GM-only toggle and volume. Fixtures use the live playlist shape (`Playlist`, `PlaylistSound`, `playing`, `fade`) and `modules/fake-pack` folder names only. Live check: a run checked read-only by the ops-verifier. Plan task 1 confirms Foundry 14's playlist fade and loop fields against its API docs through the web-fetch agent.

## Approaches considered

(a) Foundry playlists (chosen: loop, fade, sync, ambient channel). (b) The module's own looping `AudioHelper` player (rejected: needs its own broadcast, late-join sync and stop tracking). (c) Per-room beds (rejected: the library has no such sounds and the mapping would multiply).

## Architecture impact

A new leaf `scripts/ambient-sound.mjs`; the plan runs `update-architecture-docs`.

## Deployment impact

`scripts/` and `templates/` change, so a world reload after the update; the sounds repository needs its own update for the ambient map file, which is a separate ticket (the reporter files it).
