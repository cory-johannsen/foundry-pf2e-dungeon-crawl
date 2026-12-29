# Sound audit: nothing over 3 seconds in the assigned pools, no sound on both a hit and a miss list (#4195)

Refs #4195, #3857, #2456, #4172, #4174. Stays open as the tracker. Owner request (2026-12-29): "sounds with a duration exceeding 3 seconds should not be included in the library overrides. No sound should be on both a hit and a miss list." Scope, measuring and the hit/miss rule were confirmed by the owner (the specifier's three recommendations, accepted).

## Scope (owner-confirmed)

Both rules apply to what the module assigns to its event slots: the default pools (`SLOT_DEFAULTS`), the shortlists (`SHORTLIST`, `SHORTLIST_NAME_PATTERNS`) and the sound maps (#4172). A sound the owner picks by hand in the Sound Preview window stays the owner's choice: it is not blocked, but it carries the "long" marker below.

## What the rescan found (origin/main)

- Eight bundled files run over 3 seconds (`card-boon` 5.1 s, `card-calamity` 5.0, `card-loss` 8.1, `card-summon-ally` 6.9, `card-treasure` 4.2, `corpse-female` 5.3, `pit` 3.5, `priest` 3.86). None is in a `SLOT_DEFAULTS` pool, so the bundled pools already pass; the test keeps it that way.
- 131 hit-slot / miss-slot pairs share a shortlist folder (e.g. `strikeHitBludgeoning` and `strikeMiss` both list one melee folder). #2456 already stops hit slots listing whoosh, swoosh and swipe names (`MISS_FAMILY_NAME`, `shortlistFileMatches`), but a miss slot still lists every other file in a shared folder, so the same non-whoosh file is a candidate on both a hit and a miss list.

## Design

1. **The limit.** One constant, `MAX_POOL_SOUND_SECONDS = 3`, in `scripts/sound-duration.mjs` (a leaf, with `formatDuration`), read by the preview, the test and the tool below.
2. **Hit and miss rule (generalising #2456).** In `shortlistFileMatches`, a miss slot (`strikeMiss`, `strikeCriticalMiss`, `spellMiss*`, and the like) lists a file from a folder that any hit slot also shortlists only when its name is in the miss family (`MISS_FAMILY_NAME`). A folder no hit slot shortlists lists all its files for a miss slot, as now. So in a shared folder a file is on the hit lists or the miss lists, never both. A new `isMissSlot` sits beside `isHitSlot`.
3. **Sound maps.** `validateSoundMap` (#4172) gets a cross-slot check after folder expansion: a path under both a hit slot and a miss slot is dropped from the miss slot with a problem line; a miss-family name under a hit slot is dropped as today. (My call: the hit slot keeps it.)
4. **Measuring.** CI has no audio and no packs, so:
   - **CI** measures the files bundled in this repository by reading the audio header (Ogg Vorbis last-page granule position over the sample rate; no decoding) in a test helper, and fails if any file in a `SLOT_DEFAULTS` pool is over the limit.
   - **A local tool**, `tools/audit-sound-durations.mjs`, reads the owner's installed packs (psfx, the gAudioBundles, the sounds module; WAV and Ogg headers) from a path argument or env var, expands the module's shortlists and its `sound-map.json`, and prints each over-limit file per slot and each hit/miss overlap; it exits 1 when it finds any. File names appear only in its local output, never in a committed file (this repository is public).
   - **The sounds repo** (#4174) owns its map: the owner runs the tool against it before a release. The over-limit entries are removed there, or flagged when one is the only choice for a slot (the tool names such slots).
   - **No runtime dropping**: the game cannot measure synchronously, so a mapped sound over the limit is marked, not removed (my call).
5. **The long marker.** The Sound Preview window already measures each sample in the browser (#3857, `fillDurations`). A measured length over the limit gets a "long" marker on the pool rows, candidate lists and Library rows, for default, shortlist, mapped and hand-picked sounds alike. Display only: it never blocks a pick.
6. **Fixing the existing lists.** The plan's first task runs the tool against the owner's packs, records the findings on the ticket (names kept off the repository), and applies the generalised rule of point 2. Any pooled bundled file over the limit would be replaced; none is today.
7. **Tests** (fake names only: `modules/fake-pack`, never a third-party file name):
   - a hit/miss pair over a synthetic shared folder: for every file name in a grid (whoosh, swipe, impact, plain), `shortlistFileMatches(hit)` and `shortlistFileMatches(miss)` are never both true; every real hit slot against every real miss slot;
   - a folder that only miss slots shortlist still lists all its files for them;
   - `validateSoundMap` drops a path shared by a hit and a miss slot;
   - the bundled-pool duration check, with header-parse fixtures (a generated short and long Ogg);
   - `MAX_POOL_SOUND_SECONDS` is the one source of the limit; the marker shows over it and not at it.

## Left out

Dropping long sounds at runtime; blocking a hand pick; measuring pack files in CI (no pack is installed there); renaming or trimming any audio file.

## Approaches considered

(a) Header-read check in CI for bundled files, a local tool for packs, the sounds repo owning its map, a display marker (chosen). (b) A committed duration table (rejected: it would name third-party files in a public repository). (c) Measuring in the game and dropping long sounds from pools (rejected: durations load asynchronously and pools must resolve at once).

## Architecture impact

None expected: a constant in a leaf, a helper in `sound-slots.mjs`, a new tool under `tools/`; the plan checks the import graph.

## Deployment impact

`scripts/`, `tools/` and `tests/` change, so a world reload after the update; no restart.
