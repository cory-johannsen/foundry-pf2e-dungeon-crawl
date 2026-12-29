# Sound pack maps: a supported sound module adds its mapped sounds to the slot pools (#4172)

Refs #4172, #4165, #2120, #2474. Stays open as the tracker. Owner direction (2026-12-29): not a table in the default slots; a mapping that is recognized when a supported sound module is installed, so installing the module adds the mapped sounds to the pools for the events, with overrides still allowed.

## Problem

`SLOT_DEFAULTS` holds only each slot's bundled file; pack sounds play only through an owner override (`soundOverrides`), and #4165 only shortlisted the library's folders in the picker. The owner wants a supported sound module's sounds in the slot pools as soon as it is installed. The repository is public, so it must not name third-party files.

## Design

1. **The mapping ships with the sound module.** The module carries `sound-map.json` and declares it in its `module.json`: `flags["pf2e-dungeon-crawl"].soundMap = "sound-map.json"`. The owner authors it by hand in the sounds repo (`pf2e-dungeon-crawl-sounds`). This repository holds no third-party file name.
2. **Format** (version 1): `{ "version": 1, "slots": { "<slotKey>": ["<path in the module>", ...] } }`. An entry is a file or a folder; a folder is expanded at load by browsing (the picker's `collectFiles` rules: audio files only, down to `MAX_BROWSE_DEPTH`, at most `MAX_CANDIDATES_PER_FOLDER` per folder). A slot pool holds at most `MAX_POOL_SIZE` (40) paths after expansion; a longer one keeps the first 40 in file order and logs a problem.
3. **Validation** (`validateSoundMap`, pure, mirrors `validateOverrides`): unknown slot keys, paths outside `modules/<id>/`, `..`, bad extensions and non-lists are dropped with a problem line; a wrong `version` or a non-object is fatal and ignored. Paths are stored as full game paths `modules/<id>/<path>` and must pass `isAllowedSoundPath`.
4. **Recognition.** New leaf `scripts/sound-pack-maps.mjs`. At `ready` it reads each active module that declares the flag and whose `modules/<id>/` prefix is in `ALLOWED_PREFIXES` (so supporting a further sound module is one line there plus its own map), fetches its map, validates and expands it, and caches `{ slotKey: [paths] }` per module. A failed fetch or browse skips that module with a log line, never throws; an inactive or absent module contributes nothing, so with no supported module installed behaviour is exactly today's.
5. **Combining** (the owner's wording, "adds"): the effective default pool of a slot is its `SLOT_DEFAULTS` pool plus the mapped paths of every supported module, de-duplicated. The bundled file stays in the pool (my call, flagged: a slot then sometimes plays the bundled sound; the owner can override a slot to change that). Slots that start empty (named reactions #2236, conditions #2235, spell-cast categories #2974) get only the mapped sounds, so the fallback slot plays only while no mapped sound exists. Two supported modules mapping one slot are unioned.
6. **Overrides win.** A saved `soundOverrides` pool and layers (#3922) replace the pool exactly as today. `resolveSlot` gets the effective default pool through an injected `mapped(slotKey)` and keeps its existence check on mapped files (a deleted file falls to the next, then the bundled fallback). `playSlot`'s "all bundled, play at once" shortcut applies only when the slot has no mapped sounds.
7. **Preview and index.** The preview window's default pool rows include mapped sounds, marked with the module they came from; `derivedMarks` (`sound-marks.mjs`) reports them under `default`. `SLOT_DEFAULTS`, `SHORTLIST` and #4165's folder shortlist are untouched.
8. **Tests** use a made-up `modules/fake-pack` map: validation (each drop case, fatal cases, the cap), folder expansion with an injected `browse`, union and de-duplication, an empty-default slot, an override replacing the pool, a missing file falling through, an inactive module contributing nothing, and live-shape fixtures (`game.modules.get(id).flags` and `.active`).

## Left out (the reporter files them if wanted)

Writing the actual `sound-map.json` and the `module.json` flag in the sounds repo (the owner's mapping); a per-file review window in game; mapping modules that do not ship a map.

## Approaches considered

(a) Map shipped by the sound module, read at `ready` (chosen: no third-party names here, installing the module is enough, the owner edits one file). (b) A committed per-file table in this repo (rejected by the owner, and it names third-party files). (c) Folder rules committed here (rejected: names folders per pack and is coarser). (d) Writing mapped sounds into `soundOverrides` (rejected: it would replace the pool and persist after uninstalling).

## Architecture impact

One new leaf, `sound-pack-maps.mjs`, imported by `dungeon-sound.mjs`; the plan runs `update-architecture-docs`.

## Deployment impact

World reload (module scripts only).
