# Sound Audit: 3 s Limit and Hit/Miss Overlap Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nothing the module assigns to an event slot is over 3 seconds, no sound is on both a hit list and a miss list, and the Sound Preview window marks long sounds.

**Architecture:** `MAX_POOL_SOUND_SECONDS` lives in the leaf `scripts/sound-duration.mjs`. `shortlistFileMatches` (`scripts/sound-slots.mjs`) generalises #2456 so a miss slot lists a file from a hit-shared folder only when its name is in the miss family. `validateSoundMap` (`scripts/sound-pack-maps.mjs`) drops a path found under both a hit and a miss slot from the miss slot. A Node-only header reader (`tools/lib/audio-duration.mjs`) backs a CI test of the bundled pools and a local tool `tools/audit-sound-durations.mjs` for the owner's installed packs. `fillDurations` adds a "long" marker.

**Tech Stack:** ESM `scripts/*.mjs`, Node `tools/`, vitest. Ogg Vorbis (last-page granule over sample rate) and WAV header parsing, no decoding.

**Spec:** `docs/superpowers/specs/2026-12-29-sound-audit-duration-hit-miss-design.md` (#4195, PR #4226).

## Global Constraints

- `export const MAX_POOL_SOUND_SECONDS = 3` in `scripts/sound-duration.mjs` (a leaf with no imports), the one source of the limit for the window, the test and the tool. "Over" means strictly greater than 3 s: exactly 3 is not long.
- Hit/miss rule: `isMissSlot(slotKey)` beside `isHitSlot` (`strikeMiss`, `strikeCriticalMiss`, `spellMiss*`, and the other miss-named slots found in Task 2 Step 1; `reactionUsed` is neither). For a miss slot, `shortlistFileMatches` returns false for a file whose folder any hit slot shortlists unless `MISS_FAMILY_NAME` matches the name; a folder no hit slot shortlists lists all its files for a miss slot as today. The hit-slot rule (#2456) is unchanged. Display filter only: saved overrides never consult it.
- `validateSoundMap`: after folder expansion a path under both a hit slot and a miss slot is dropped from the MISS slot with a problem line (the hit slot keeps it); a miss-family name under a hit slot is dropped as today.
- CI checks only files bundled in this repository (`assets/sounds/`) that a `SLOT_DEFAULTS` pool names; none is over today (eight bundled files over 3 s exist but are in no pool). No runtime dropping: a long mapped sound is marked, not removed. The marker is display only and never blocks a pick.
- Repo is public: committed files contain no third-party file names; tests use `modules/fake-pack`. The local tool prints names only to the console and writes no file. Header fixtures are generated in the test (a tiny synthetic Ogg and WAV), not copied audio.
- `scripts/dungeon-combat.mjs` is not edited (#2388). Foundry 14 only; agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| `SLOT_DEFAULTS` | `{ slot: ["modules/pf2e-dungeon-crawl/assets/sounds/<name>.ogg", ...] }` or a single path; bundled files live under `assets/sounds/` | `sound-slots.mjs`, `ls assets/sounds` |
| `SHORTLIST` | `{ slot: ["<folder path>", ...] }`, folder entries (a PSFX, gAudioBundle or sounds-library prefix), no file names | `sound-slots.mjs` |
| `validateSoundMap` result | `{ slots: { slot: [full path] }, problems: [string], fatal }` after `safeRelative`/allowed-path checks | `sound-pack-maps.mjs` |
| Ogg Vorbis | pages start `OggS`; the last page's granule position (bytes 6-13, little-endian int64) divided by the sample rate from the Vorbis identification header (packet 1, bytes 12-15 after the `\x01vorbis` marker) is the length in seconds | Ogg framing; the test builds a header fixture |
| WAV | `RIFF`/`fmt `/`data` chunks: length = data bytes / byteRate | RIFF format |

Task 1's tests build tiny valid headers (a short and a long file); the tool is pointed at the owner's packs only locally.

## Review Focus

- A file of exactly 3.000 s is not flagged; 3.001 s is (Task 1).
- A truncated or non-Ogg file yields "unknown" (null), never throws, and is reported as unknown rather than passing silently (Task 1, 4).
- A miss slot over a folder no hit slot uses still lists all its files; over a shared folder it lists only whoosh/swoosh/swipe names (Task 2).
- A path under both a hit and a miss slot in a map is kept on the hit slot only (Task 3).
- The long marker shows over 3 s and not at 3 s and never removes a row (Task 4).

## File Structure

- Modify `scripts/sound-duration.mjs`: `MAX_POOL_SOUND_SECONDS`; `fillDurations` marker.
- Create `tools/lib/audio-duration.mjs`: `oggDurationSeconds(buffer)`, `wavDurationSeconds(buffer)`, `audioDurationSeconds(path, buffer)`.
- Create `tools/lib/sound-duration-audit.mjs`: pure `auditPools`.
- Create `tools/audit-sound-durations.mjs`: the local CLI.
- Modify `scripts/sound-slots.mjs` (`isMissSlot`, `shortlistFileMatches`) and `scripts/sound-pack-maps.mjs` (`validateSoundMap`).
- Modify `templates/*.hbs`/`partials` only if the marker needs an element (prefer a CSS class on the existing duration `<small>`), `styles/dungeon.css`, `lang/en.json`.
- Tests: `tests/sound-pool-durations.test.mjs`, `tests/sound-hit-miss.test.mjs`, `tests/sound-duration-audit.test.mjs`, update `tests/sound-duration.test.mjs` / `tests/sound-pack-maps*.test.mjs`.

### Task 1: The limit, the header reader and the bundled-pool test

**Files:**
- Modify: `scripts/sound-duration.mjs`
- Create: `tools/lib/audio-duration.mjs`
- Test: `tests/sound-pool-durations.test.mjs`

**Interfaces:**
- Produces: `MAX_POOL_SOUND_SECONDS` (3); `oggDurationSeconds(buf: Uint8Array): number | null`; `wavDurationSeconds(buf): number | null`; `audioDurationSeconds(fileName, buf): number | null` (by extension `.ogg`/`.wav`, else null).

- [ ] **Step 1: Write the failing tests** (`tests/sound-pool-durations.test.mjs`):
  - Header parsing from generated fixtures: a helper builds a minimal Ogg Vorbis stream (identification page with sample rate 44100, a last page with granule 132300 = 3.0 s and one with 132301) and a WAV (header plus N data bytes); `oggDurationSeconds` and `wavDurationSeconds` return the expected seconds; truncated, empty and non-audio buffers give null; an Ogg with no last page gives null.
  - `3.000 s is not over the limit, 3.001 s is`.
  - `MAX_POOL_SOUND_SECONDS` is exported from `scripts/sound-duration.mjs` and equals 3.
  - The bundled-pool check: collect every path in `SLOT_DEFAULTS` (strings and arrays) starting `modules/pf2e-dungeon-crawl/assets/sounds/`, map to `assets/sounds/<name>`, read each file with `readFileSync`, and assert `audioDurationSeconds` is a number and at most `MAX_POOL_SOUND_SECONDS` (print the offending slot and file on failure); assert every such file exists.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-pool-durations.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the constant and the two parsers (read the last `OggS` page by scanning backwards for the capture pattern; sample rate from the Vorbis identification header; use `DataView`, no dependencies). If the bundled-pool test finds a file over 3 s, replace that slot's default with another bundled file the plan names in the PR (none is expected).
- [ ] **Step 4: Run** the test plus `tests/sound-duration.test.mjs`, `tests/sound-slots*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4195): pool sound length limit and the header reader`.

### Task 2: Hit/miss rule in the shortlists

**Files:**
- Modify: `scripts/sound-slots.mjs`
- Test: `tests/sound-hit-miss.test.mjs`

**Interfaces:**
- Consumes: `isHitSlot`, `MISS_FAMILY_NAME`, `SHORTLIST`.
- Produces: `isMissSlot(slotKey): boolean`; `shortlistFileMatches(slotKey, path)` extended.

- [ ] **Step 1: List the miss slots** (read-only): `grep -n "Miss" scripts/sound-slots.mjs` and the slot keys of `SLOT_DEFAULTS`; write the list into the `isMissSlot` test so a new miss slot is noticed.
- [ ] **Step 2: Write the failing tests:** for a synthetic shared folder (a `SHORTLIST` stand-in via the real exports where possible, otherwise injected through a small `hitFolders` seam) and every name in a grid (whoosh, swoosh, swipe, impact, plain, bundle-style names): `shortlistFileMatches(hit, p)` and `shortlistFileMatches(miss, p)` are never both true; every REAL hit slot against every REAL miss slot (from `SLOT_DEFAULTS` keys) for the same grid in each real shared folder; a folder only miss slots shortlist lists all files for them; `isMissSlot` true for the listed slots and false for hit slots and `reactionUsed`; the hit rule of #2456 still holds.
- [ ] **Step 3: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-hit-miss.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** `isMissSlot` and the miss branch in `shortlistFileMatches`: compute once (lazily) the set of folders any hit slot shortlists (`SHORTLIST` entries of `isHitSlot` slots); for a miss slot and a non-matching name, return false when the path is under one of those folders (prefix plus `/`). Keep the bundle-pattern logic after it.
- [ ] **Step 5: Run** the test, `tests/sound-slots*.test.mjs`, `tests/sound-library.test.mjs`, `tests/sound-preview-app.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4195): a hit and a miss list never share a file`.

### Task 3: Cross-slot check in sound maps

**Files:**
- Modify: `scripts/sound-pack-maps.mjs` (`validateSoundMap`)
- Test: `tests/sound-pack-maps-hit-miss.test.mjs`

- [ ] **Step 1: Write the failing tests** (`modules/fake-pack` only): a path listed under `strikeHitBludgeoning` and `strikeMiss` is kept on the hit slot and dropped from the miss slot with a problem line naming both slots; a path only under a miss slot is kept; a miss-family name under a hit slot is dropped as today; a folder entry is judged after expansion (use `expandSoundMap` with a fake `browse`); decoded-path comparison (`%20` vs space) treats them as one path.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-pack-maps-hit-miss.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the check where the expanded slots are assembled (after `expandSoundMap`; `validateSoundMap` itself handles explicit file entries): build the set of decoded paths under hit slots, drop matching paths from miss slots, emit `slot "<miss>": "<path>" is also on hit slot "<hit>"; dropped`. Keep `validateSoundMap`'s return shape.
- [ ] **Step 4: Run** the test and `tests/sound-pack-maps*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4195): sound maps keep a sound on one side of hit and miss`.

### Task 4: The local audit tool, the long marker, docs

**Files:**
- Create: `tools/lib/sound-duration-audit.mjs`, `tools/audit-sound-durations.mjs`
- Modify: `scripts/sound-duration.mjs` (`fillDurations`), `styles/dungeon.css`, `lang/en.json`, `docs/architecture.md` (only if an import edge is added)
- Test: `tests/sound-duration-audit.test.mjs`, update `tests/sound-duration.test.mjs`

**Interfaces:**
- Produces: `auditPools({ slots, durationOf, limit = MAX_POOL_SOUND_SECONDS }): { long: [{ slot, path, seconds }], unknown: [{ slot, path }], overlaps: [{ path, hit, miss }] }` where `slots` is `{ slot: [path] }` already expanded; CLI `node tools/audit-sound-durations.mjs --packs <dir> [--map <sound-map.json>] [--module <id>]` (also env `SOUND_PACKS_DIR`), exit 1 when `long`, `unknown` or `overlaps` is non-empty.

- [ ] **Step 1: Write the failing tests:** `auditPools` with a fake `durationOf`: a 3.5 s file is long, exactly 3 s is not, a null duration is `unknown`, a path under a hit and a miss slot is an overlap; a slot with only one choice that is long is named (`onlyChoice: true`). `fillDurations` marker: with a fake `Audio` returning 3.5 the element gets the `pf2edc-sound-preview__long` class and its title/ARIA text from `PF2EDC.SoundPreview.Long`; 3.0 gets no class; unknown stays empty; nothing is removed. `lang/en.json` has the key.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-duration-audit.test.mjs tests/sound-duration.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** The CLI maps a module path `modules/<id>/<rel>` to `<packs dir>/<id>/<rel>`, expands `SLOT_DEFAULTS`, `SHORTLIST` folders (listing files on disk, applying `shortlistFileMatches`) and the optional `sound-map.json` (`validateSoundMap` plus a disk-based expansion), measures with `audioDurationSeconds`, prints one line per finding with the slot and path to stdout only, and exits 1 on findings. In `fillDurations` add the class when a measured length is over the limit (import the constant in the same file). CSS: a visible accent for `.pf2edc-sound-preview__long`. Lang: `PF2EDC.SoundPreview.Long`.
- [ ] **Step 4: Run the tool once, locally, against the owner's packs** (`--packs` the installed modules directory) and post the findings (slot and counts; file names stay off the repository and out of the PR text) as a ticket comment; apply nothing from them beyond Task 2's rule. Expected: a list the owner can act on in the sounds repo (#4174).
- [ ] **Step 5: Docs.** If `sound-duration.mjs` gained an import or `tools/` gained an import into `scripts/`, run `update-architecture-docs` (prose and `GROUPS`); otherwise record "no import change" in the PR.
- [ ] **Step 6: Run** the new and updated tests, `tests/sound-preview-app.test.mjs`, `tests/sound-library.test.mjs`, `tests/module-load-safety.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through the same `flock` command. Expected: PASS.
- [ ] **Step 7: Commit** `feat(#4195): long-sound marker and the local sound audit tool`.

## Gate

- All the test files above pass, and the scan guards pass.
- **Architecture impact:** none expected (a constant in a leaf, a helper in `sound-slots.mjs`, a tool under `tools/`); Task 4 Step 5 confirms or runs `update-architecture-docs`.
- **Deployment impact:** `scripts/`, `tools/` and `tests/` change, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4195, stays open").
- **Owner follow-up (not the worker's):** the findings comment lists long files and overlaps in the installed packs; the sounds repo's own `sound-map.json` is fixed there (#4174) and the tool is re-run before a release.

## Self-review

- **Spec coverage:** limit constant (Task 1); hit/miss generalisation with `isMissSlot` (Task 2); map cross-slot check (Task 3); CI header check for bundled pools and the local tool (Tasks 1, 4); long marker (Task 4); fixing existing lists via the tool's first run (Task 4 Step 4); tests listed in the spec (Tasks 1-4).
- **Decisions beyond the spec:** "shared folder" means a path under a folder (prefix plus `/`) that any hit slot shortlists, computed once lazily; `onlyChoice` is reported by the tool so a long sole option is named; the marker is a CSS class and title on the existing duration element, not a new template element; the map overlap check runs where the expanded slots are assembled.
- **Type consistency:** `MAX_POOL_SOUND_SECONDS`, `audioDurationSeconds`, `isMissSlot`, `auditPools` and the `pf2edc-sound-preview__long` class are named the same in every task.
- **Proportion:** four tasks (limit and reader, shortlist rule, map check, tool and marker).
