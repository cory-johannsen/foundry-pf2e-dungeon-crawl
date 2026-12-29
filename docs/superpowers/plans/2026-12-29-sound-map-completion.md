# Sound Map Completion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Depends on:** #4195's code (`MAX_POOL_SOUND_SECONDS`, the hit/miss rule, the map cross-slot check, `tools/audit-sound-durations.mjs`; plan `docs/superpowers/plans/2026-12-29-sound-audit-duration-hit-miss.md`). Tasks 1 and 2 do not need it; Task 3's audit step and Task 4's closing checklist do. The ticket carries `blocked` until #4195's code is on `main`, or the dispatcher may release Tasks 1 and 2 earlier by hand.

**Goal:** The tooling that lets the owner map the 77 remaining slots with a checked result: a coverage count in the Sound Preview window, a slot-list export for the sounds repo, and the sounds repo's coverage test. The mapping itself is the owner's work, by ear, in the sounds repo; it is not a worker task.

**Architecture:** In this repo, a pure `slotCoverage(mappedBySlot, slotKeys)` in `scripts/sound-pack-maps.mjs` and one count line per supported module in the preview (display only). A small tool `tools/export-sound-slots.mjs` prints this repo's slot keys as JSON for the sounds repo. In the sounds repo (separate private repository, its own workflow), a `node --test` test validates `sound-map.json` with the same rules and checks it against the slot list and a side file `sound-map.coverage.json`.

**Tech Stack:** ESM `scripts/*.mjs`, vitest here; `node --test` in the sounds repo (`foundry-pf2e-dungeon-crawl-sounds`, module id `pf2e-dungeon-crawl-sounds`).

**Spec:** `docs/superpowers/specs/2026-12-29-sound-map-completion-design.md` (#4174, PR #4229).

## Global Constraints

- This repository is public: nothing committed here names a sample file or lists the real map; slot keys and folder names only; fixtures use made-up `modules/fake-pack` names. The real map and its coverage file live only in the sounds repo.
- The loader format (`sound-map.json` `{ version: 1, slots }`) is final and unchanged. `sound-map.coverage.json` is a side file the module never reads: `{ version: 1, unmappedOnPurpose: { "<slotKey>": "<one-line reason>" } }`.
- The preview count: `N of M slots mapped` per supported module (`supportedModules`, `mappedPool`), counting slots with a non-empty mapped pool out of every slot key of `SLOT_DEFAULTS` (97 today). Display only: no change to pools, overrides or layers; nothing shown when no supported module is loaded.
- `#4195`'s rules apply to the map: nothing over `MAX_POOL_SOUND_SECONDS` (3 s) and no path under both a hit and a miss slot; slot pools at most 40 paths after expansion; file entries by default, a folder entry only when every file in it fits the slot.
- The acid slots (`spellHitAcid`, `spellMissAcid`) are listed as unmapped on purpose (no acid folder in the library, #4165). Agents never bump `module.json`. `scripts/dungeon-combat.mjs` is not edited (#2388).
- The sounds repo is not on GitHub: use its own remote and workflow (a worktree there, not `gh`); if the worker has no write path, Task 3 is handed to the owner as a patch and the ticket stays `blocked` on it.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| `mappedPool(slotKey)` / cache | `CACHE = { moduleId: { slotKey: [full path] } }` after `expandSoundMap`; `mappedPool` flattens across modules | `scripts/sound-pack-maps.mjs` |
| `supportedModules(game.modules)` | `[{ id, mapFile }]` for ACTIVE modules with the flag | same file |
| `SLOT_DEFAULTS` keys | the 97 slot keys (`sound-slots.mjs`) | source; the sounds repo's first pass maps 20 of them |
| Sounds repo layout | `assets/`, `module.json`, `tests/module.test.mjs` (`node --test`), `tools/build-*.mjs`; the working clone may be behind the owner's merged `sound-map-v1`: pull its remote first | read of `~/src/foundry-pf2e-dungeon-crawl-sounds` |

Fixtures: a CACHE of two modules, one empty, one with 3 mapped slots; a game with no supported module.

## Review Focus

- No supported module active: no count line and no error (Task 1).
- A slot with an empty array in the cache is not counted as mapped (Task 1).
- A slot key added to `SLOT_DEFAULTS` and forgotten in the sounds repo fails its test (Task 3).
- A slot both in the map and on the unmapped-on-purpose list fails (Task 3).
- The exported slot list carries only keys (no paths), so it is safe to copy to the private repo (Task 2).

## File Structure

- Modify `scripts/sound-pack-maps.mjs`: `slotCoverage`.
- Modify `scripts/ui/sound-preview-app.mjs`, `templates/sound-preview.hbs`, `lang/en.json`: the count line.
- Create `tools/export-sound-slots.mjs`.
- Sounds repo: `tests/sound-map.test.mjs`, `sound-map.coverage.json`, `tools/slot-list.json` (refreshed copy).
- Tests here: `tests/sound-pack-maps-coverage.test.mjs`, `tests/export-sound-slots.test.mjs`.

### Task 1: The coverage count in the window

**Files:**
- Modify: `scripts/sound-pack-maps.mjs`, `scripts/ui/sound-preview-app.mjs`, `templates/sound-preview.hbs`, `lang/en.json`
- Test: `tests/sound-pack-maps-coverage.test.mjs`

**Interfaces:**
- Produces: `slotCoverage(cache, slotKeys): [{ moduleId, mapped: number, total: number }]` (one entry per module in `cache`, `mapped` = slot keys in `slotKeys` whose pool is a non-empty array, `total` = `slotKeys.length`); `_prepareContext` gains `mapCoverage: [{ moduleId, text }]` with `text` from the lang key `PF2EDC.SoundPreview.MapCoverage` (`"{module}: {mapped} of {total} slots mapped"`).

- [ ] **Step 1: Write the failing tests:** `slotCoverage` counts non-empty pools only, ignores slot keys not in `slotKeys`, returns `[]` for an empty cache, handles two modules; the window context carries `mapCoverage` with `20 of 97` style text for a fixture cache and `[]` with none (`setSoundPackMapsForTests`); the template renders each entry; the lang key exists.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-pack-maps-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** `slotCoverage` reads the cache through a new exported getter `mappedCache()` (a copy), no cache mutation. The window adds the line once above the slot list.
- [ ] **Step 4: Run** the new test, `tests/sound-pack-maps*.test.mjs`, `tests/sound-preview-app.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4174): the preview shows how many slots a sound module maps`.

### Task 2: Export the slot list

**Files:**
- Create: `tools/export-sound-slots.mjs`
- Test: `tests/export-sound-slots.test.mjs`

**Interfaces:**
- Produces: `node tools/export-sound-slots.mjs` prints `{ "version": 1, "slots": ["<slotKey>", ...] }` (sorted keys of `SLOT_DEFAULTS`) to stdout; exported `slotList()` for the test.

- [ ] **Step 1: Write the failing test:** `slotList()` equals the sorted `Object.keys(SLOT_DEFAULTS)`, has no `/` in any entry (keys only), and the CLI output parses as that JSON.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/export-sound-slots.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the tool (`import { SLOT_DEFAULTS } from "../scripts/sound-slots.mjs"`).
- [ ] **Step 4: Run** the test. Expected: PASS. **Step 5: Commit** `feat(#4174): export the sound slot keys for the sounds repo`.

### Task 3: The sounds repo's coverage test (separate repository)

**Files (in `foundry-pf2e-dungeon-crawl-sounds`, in its own worktree off its updated main):**
- Create: `tests/sound-map.test.mjs`, `sound-map.coverage.json`, `tools/slot-list.json` (the output of Task 2's tool, refreshed by the owner or a worker when this repo adds a slot)

- [ ] **Step 1: Update the clone and read the merged map** (`git pull` on its remote); confirm `sound-map.json`, the `flags["pf2e-dungeon-crawl"].soundMap` manifest entry and its first pass (20 slots) exist. If not, stop: the ticket stays `blocked` on the owner's merge.
- [ ] **Step 2: Write the test (`node --test`):** (a) `sound-map.json` passes the loader's rules (version 1, known slot keys from `tools/slot-list.json`, relative file or folder entries that exist under `assets/`, pools at most 40 after folder expansion); (b) every slot key is in the map or in `sound-map.coverage.json.unmappedOnPurpose`, never both, and each reason is non-empty; (c) every key in either file is in the slot list; (d) no mapped sound over 3 s (WAV and Ogg header read; port the header reader from this repo's `tools/lib/audio-duration.mjs` once #4195 lands, as a copy with a comment naming it); (e) no path under both a hit slot and a miss slot (the hit/miss slot classification copied from the slot list's naming: `strikeHit*`, `spellHit*`, `strikeCriticalHit`, `strikeSneakAttack`, `strikeBlocked`, `reactionShieldBlock`, `reactionReactiveStrike` are hit; `strikeMiss`, `strikeCriticalMiss`, `spellMiss*` are miss). Initial `sound-map.coverage.json`: the two acid slots with the reason "no acid folder in the library (#4165)"; the test is expected to FAIL on the other unmapped slots until the owner maps them: commit it with the unmapped slots listed under a `pending` key the test reports but tolerates, and the owner empties `pending` as batches land (the test fails when `pending` is non-empty only if run with `COVERAGE_FINAL=1`).
- [ ] **Step 3: Run** `node --test` in the sounds repo. Expected: PASS (with `pending` tolerated) and FAIL with `COVERAGE_FINAL=1` until the map is complete.
- [ ] **Step 4: Commit and push in the sounds repo's own workflow.** No file name appears in a commit message or in this repository.

### Task 4: Closing #4172 (the owner's and the ops-verifier's checklist, not a worker task)

- [ ] **Step 1:** The owner maps the slots in batches (one sounds-repo change each): (1) `doorLock`, `doorUnlock`, `trapTrigger`, `creatureDeath`, `reactionUsed`, `reactionReactiveStrike`, `strikeHitCrossbow`, `strikeHitThrown`, `strikeCriticalMiss`, `strikeSneakAttack`; (2) the 8 cast slots; (3) the spell hit/miss slots (acid excepted); (4) the 43 condition slots by family.
- [ ] **Step 2:** After each batch the sounds repo test and `tools/audit-sound-durations.mjs` (#4195) are clean.
- [ ] **Step 3:** When `pending` is empty and `COVERAGE_FINAL=1 node --test` passes, the ops-verifier checks live: the window's count equals the map's slot count and the console has no #4172 problem line. The owner closes #4172.

## Gate

- Tasks 1 and 2 tests pass here; the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) and `tests/module-load-safety.test.mjs` pass through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.
- **Architecture impact:** none expected (one function in an existing leaf, a getter, a tool that imports `sound-slots.mjs`); confirm the import graph and run `update-architecture-docs` only if an edge is added.
- **Deployment impact:** `scripts/`, `tools/` and `tests/` here change, so a world reload after the update; the sounds repo changes need that module's own update; no restart.
- No `module.json` change here and no closing keyword ("Refs #4174, stays open"); #4172 stays at `verification` until Task 4 is done.

## Self-review

- **Spec coverage:** batch order and acid exclusion (Task 3 file, Task 4); coverage test in the sounds repo with the side file and the slot-list copy (Tasks 2, 3); the count line (Task 1); #4195's rules (Task 3 (d)(e), Task 4 Step 2); closing criteria (Task 4); public-repo rule (constraints, Task 2 test); loader format unchanged (constraints).
- **Decisions beyond the spec:** the slot list is a generated copy (`tools/slot-list.json`) refreshed from this repo's tool, chosen over a cross-repo import; the interim `pending` key keeps the test green while batches land and fails under `COVERAGE_FINAL=1`; Tasks 3 and 4 are in or about another repository, so the ticket may need the owner's hand if the worker has no write access there; the dependency on #4195's code is partial (Task 3 (d)(e), Task 4).
- **Type consistency:** `slotCoverage`, `mapCoverage`, `slotList`, `sound-map.coverage.json` and its `unmappedOnPurpose`/`pending` keys are named the same throughout.
- **Proportion:** four tasks; two code tasks here, one in the sounds repo, one checklist.
