# Per-Library Sound Override Files Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The project ships a mapping file per third-party sound pack (`data/sound-overrides/<module id>.json`) that is applied by default whenever that pack is installed and active and ships no map of its own, with the loader, validator, index, 3 s audit and coverage report in place and proved on a made-up `modules/fake-pack` fixture. Each real pack's file follows later as the owner's authored commit.

**Architecture:** `loadSoundPackMaps` (`scripts/sound-pack-maps.mjs`, the #4172 loader) also reads, for each ACTIVE module that is in a static index (`data/sound-overrides/index.json`) and has no `soundMap` flag, that module's project file through the same `validateSoundMap` and `expandSoundMap`. The index module ids add their `modules/<id>/` prefix to the allowed prefixes. `tools/audit-sound-durations.mjs` gains `--overrides` and `--coverage`. A CI test checks the files statically.

**Tech Stack:** ESM `scripts/*.mjs`, `data/` JSON, Node `tools/`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-third-party-sound-override-files-design.md` (#4282, PR #4287). Milestone 1.0.

## Global Constraints

- Files live in this repository and MAY name the packs' files and folders (the packs are open-source; owner decision 2026-12-29). Tests and fixtures still use only `modules/fake-pack` so the loader tests do not depend on a real pack.
- Format: `data/sound-overrides/<module id>.json` = `{ "version": 1, "slots": { "<slotKey>": ["<path or folder under modules/<id>/>", ...] }, "unmapped"?: { "<slotKey>": "<one-line reason>" } }`; the `unmapped` object is read only by the coverage report, never by the loader. `data/sound-overrides/index.json` = `{ "version": 1, "modules": ["<module id>", ...] }`, sorted, and a test pins it equal to the folder's `*.json` names minus `index.json` (a browser cannot list the folder).
- Precedence, lowest to highest: the module's folder-name shortlist, the pack's own map (when it ships one), the project file, the owner's saved overrides (`soundOverrides`, `soundTags`, unchanged and winning). A pack that ships its own `soundMap` flag keeps it: its project file is ignored with one log line (`#4282: <id> ships its own sound map; the project file is ignored`).
- Loaded only for ACTIVE modules; an inactive, missing, malformed or unreadable file contributes nothing and never throws (log line like #4172). Module ids must match `SAFE_ID`; an index id that does not is skipped with a log line and gets no allowed prefix.
- #4195's rules apply: `expandSoundMap` already drops a miss sound that is also on a hit slot; the 3 s cap is checked only by the audit tool (CI cannot: packs are not installed), which exits non-zero for a mapped file over `MAX_POOL_SOUND_SECONDS`; CI checks format, allowed prefix, safe id, hit/miss overlap (static, by folder-free file entries) and that every `slots` key is a real slot key.
- The preview already shows "N of M slots mapped" per loaded source (`slotCoverage`, #4174): a project file shows up there as its module id with no change. No change to the owner's saved overrides or runtime editing of project files.
- `scripts/dungeon-combat.mjs` is not edited (#2388). The loader stays in `sound-pack-maps.mjs`; nothing is read at load (`ready` hook only, module-load test). Foundry 14 only; agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Module collection | `game.modules`: a Collection of modules with `id`, `active`, `flags["pf2e-dungeon-crawl"].soundMap`; `moduleList` accepts a Map, Collection or iterable of modules or `[id, module]` pairs | `sound-pack-maps.mjs` |
| Allowed prefixes | `ALLOWED_PREFIXES` is a fixed array (psfx, gAudioBundle-1..4, own assets, the sounds module); `validateSoundMap`, `isAllowedSoundPath` and the picker's browse check it. It is mutable (the audit tool pushes into it) | `sound-slots.mjs`, `tools/audit-sound-durations.mjs` |
| Project file URL | `modules/pf2e-dungeon-crawl/data/sound-overrides/<id>.json` fetched like a pack's map (`defaultFetchJson`) | `sound-pack-maps.mjs` |
| Cache | `CACHE = { moduleId: { slotKey: [paths] } }`, load order = pack maps first, then project files | `sound-pack-maps.mjs` |
| Pack paths in the picker | a project path is only pickable if its prefix is allowed, so Task 1 registers the prefix | read |

Fixtures: a module collection with `active`/`flags` for `fake-pack` (a `Map` shape and an Array-of-modules shape), a fetcher returning the project file, a `browse` stand-in.

## Review Focus

- A pack with its own `soundMap` flag AND a project file: the pack's map wins, one log line, no project paths in the cache (Task 1).
- An inactive module with a project file adds nothing (Task 1).
- A malformed or unreachable project file contributes nothing and does not stop the other modules loading (Task 1).
- The index and the folder disagree: the test fails, naming the extra or missing id (Task 2).
- A mapped sound over 3 s in a project file: the audit exits non-zero and names the slot (Task 3).

## File Structure

- Modify `scripts/sound-pack-maps.mjs` (`loadSoundPackMaps`, `projectOverrideModules`).
- Create `data/sound-overrides/index.json` (initially `{ "version": 1, "modules": [] }`) and `data/sound-overrides/README.md` is NOT created (docs go in the PR and `docs/`); the fixture `tests/fixtures/sound-overrides/fake-pack.json` is test-only.
- Modify `tools/audit-sound-durations.mjs` and `tools/lib/sound-duration-audit.mjs` (`--overrides`, `--coverage`).
- Modify `package.json` (`"sounds:coverage": "node tools/audit-sound-durations.mjs --coverage"`).
- Tests: `tests/sound-override-files.test.mjs`, `tests/sound-override-loader.test.mjs`, `tests/sound-override-audit.test.mjs`.

### Task 1: The loader and the index

**Files:**
- Modify: `scripts/sound-pack-maps.mjs`
- Create: `data/sound-overrides/index.json`
- Test: `tests/sound-override-loader.test.mjs`

**Interfaces:**
- Produces: `projectOverrideModules(modules, index): [{ id, file }]` (ACTIVE, safe id, in `index.modules`, no own `soundMap` flag); `loadSoundPackMaps({ modules, fetchJson, browse, log, index })` reads the pack maps as before, then the project files (`modules/pf2e-dungeon-crawl/data/sound-overrides/<id>.json`), after fetching `index.json` once (a missing index means none); each project id's prefix `modules/<id>/` is pushed into `ALLOWED_PREFIXES` once before its file is validated.

- [ ] **Step 1: Write the failing tests** (`modules/fake-pack`): an active module in the index with a project file adds its pool (`mappedPool`, `mappedSourceOf` returns its id); an inactive one adds nothing; a module with its own `soundMap` flag ignores the project file and logs the line; a malformed file (bad JSON, wrong version, `slots` not an object) contributes nothing and logs; an index id that is not `SAFE_ID` is skipped with a log and no prefix is added; a failing fetch for one module does not stop the next; folders in a project file expand through the supplied `browse` and obey the hit/miss drop; the precedence order (a saved override still replaces the whole pool through `effectivePool`/the window's rule, unchanged); the prefix is added once and `isAllowedSoundPath` accepts a `fake-pack` path afterwards; with an empty index nothing is fetched and behaviour equals today's.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-override-loader.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** in `sound-pack-maps.mjs`. The project file uses `validateSoundMap` (it ignores the extra `unmapped` key; confirm the validator tolerates unknown top-level keys and add a one-line allowance if it rejects them).
- [ ] **Step 4: Run** the test, `tests/sound-pack-maps*.test.mjs`, `tests/sound-preview-app.test.mjs`, `tests/module-load-safety.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4282): project sound override files for third-party packs`.

### Task 2: The static CI check

**Files:**
- Test: `tests/sound-override-files.test.mjs`

- [ ] **Step 1: Write the test** over every real file in `data/sound-overrides/` (none yet, so it also runs on `tests/fixtures/sound-overrides/fake-pack.json` and on negative fixtures): the index equals the folder's `*.json` names minus `index.json` and is sorted and duplicate-free; each file's name is a `SAFE_ID`; `version: 1`; every `slots` key is a key of `SLOT_DEFAULTS`; every entry's prefix is `modules/<its file's id>/` and passes the safe-shape rules (no `..`, no backslash, no `//`); `unmapped` keys are slot keys, have a non-empty string reason and are not also in `slots`; no file path is on both a hit slot and a miss slot (`isHitSlot`/`isMissSlot`, file entries compared decoded); pools are at most `MAX_POOL_SIZE` entries; negative fixtures fail each rule with a clear message.
- [ ] **Step 2: Run:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-override-files.test.mjs`. Expected: PASS on the fixtures (negative cases assert failure messages); the test is the gate each later per-pack file passes.
- [ ] **Step 3: Commit** `test(#4282): CI checks for the project sound override files`.

### Task 3: The audit tool and the coverage report

**Files:**
- Modify: `tools/audit-sound-durations.mjs`, `tools/lib/sound-duration-audit.mjs`, `package.json`
- Test: `tests/sound-override-audit.test.mjs`

**Interfaces:**
- Produces: `node tools/audit-sound-durations.mjs --packs <modules dir> --overrides` audits every file in `data/sound-overrides/` whose module is installed under `--packs` (the same duration and hit/miss checks as a `--map`, exit 1 on a long, unknown or overlapping file); `--coverage` prints, per project file, `<id>: <mapped> of <total> slots mapped, <n> unmapped on purpose` and lists the slot keys neither mapped nor in `unmapped` (exit 0, informational; `npm run sounds:coverage`); `collectOverrideSlots({ packsDir, file })` exported for the test.

- [ ] **Step 1: Write the failing tests** (a temp `packsDir` with a fake WAV, the Task 1 fixture): a fixture mapping a 3.5 s WAV is reported `long` with its slot and the exit is 1; a clean fixture exits 0; a module not installed is skipped with a line and does not fail; the coverage line counts mapped and `unmapped` correctly and lists the rest; `--overrides` with no files exits 0.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-override-audit.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** reusing `collectSlots`/`diskBrowse`/`auditPools`; add the `package.json` script. File names print only to the console, never to a file.
- [ ] **Step 4: Docs.** In `docs/` (a short section in the existing sound docs or `docs/architecture.md` prose): the file format, the index, the precedence, how to add a pack file (the owner names the pack; one ticket per pack filed by the reporter; `npm run sounds:coverage` and `node tools/audit-sound-durations.mjs --packs <dir> --overrides` before the PR). Run `update-architecture-docs` only if an import edge changed (none expected).
- [ ] **Step 5: Run** the new tests, `tests/sound-duration-audit.test.mjs`, `tests/sound-pool-durations.test.mjs`, the Task 1 and 2 tests and the scan guards, same `flock` command. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4282): audit and coverage for the project sound override files`.

## Gate

- All the test files above pass; the module-load test and scan guards pass.
- **Architecture impact:** none expected (the loader stays in `sound-pack-maps.mjs`; data files and a tool only); Task 3 Step 4 confirms.
- **Deployment impact:** `scripts/` and `data/` change, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4282, stays open"); milestone 1.0.
- **Owner follow-up (not the worker's):** the owner lists the packs; the reporter files one ticket per pack; each pack's file is authored by hand and must pass Task 2's test and Task 3's audit against the installed pack. The infrastructure is verified on the fake fixture; a first real pack file is the live check (ops-verifier: the pack active, "N of M slots mapped" shows, the pool plays; the pack inactive, nothing changes).

## Self-review

- **Spec coverage:** file location and format (Constraints, Task 2); loader for active, flagless modules via a static index (Task 1); precedence and own-map-wins with a log line (Task 1); #4195 rules via `expandSoundMap`, CI static checks, audit for the 3 s cap (Tasks 1-3); coverage and the `unmapped` list (Task 3); preview count unchanged (Constraints); authoring left to the owner (Gate); tests as listed.
- **Decisions beyond the spec:** the index modules' prefixes are added to `ALLOWED_PREFIXES` at load (the list is otherwise fixed and would reject any third-party path; ids come from this repository's own reviewed index and must match `SAFE_ID`); `unmapped` is a top-level key the loader ignores; the index is fetched once per load; `sounds:coverage` is informational and exits 0.
- **Type consistency:** `projectOverrideModules`, `loadSoundPackMaps`, `collectOverrideSlots`, the index and file formats are named the same throughout.
- **Proportion:** three tasks (loader, CI gate, tool and docs).
