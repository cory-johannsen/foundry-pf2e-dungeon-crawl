# Ambient Sound for Dungeons and Encounters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A looping ambient bed for each dungeon run, matched to its environment, plus an encounter layer that fades in during a module combat, controlled by the GM (toggle and volume) and playing nothing without the sound library.

**Architecture:** A new leaf `scripts/ambient-sound.mjs` holds the pure rules (map validation, environment resolution from the seed, the trigger table, the playlist plan) and takes its Foundry collaborators as arguments. The module manages ONE world playlist, "Dungeon Crawl Ambience", whose sounds are the bed and the encounter layer for the current run. An ambient map (environment key -> library folder, plus `encounter`) lives in the private sounds repository and is declared by that module's manifest flag `flags["pf2e-dungeon-crawl"].ambientMap`, read like #4172's `soundMap`. The dungeon panel gets a GM-only toggle and volume slider stored in run state.

**Tech Stack:** ESM `scripts/*.mjs`, Foundry 14 `Playlist`/`PlaylistSound`, Handlebars, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-ambient-sound-design.md` (#4281, PR #4283). Milestone 1.1.

## Global Constraints

- Public repository: code, tests, docs and fixtures name slot keys, environment names and library FOLDER names only, never third-party file names; fixtures use `modules/fake-pack/...`. The real ambient map lives only in the private sounds repository (a separate ticket the reporter files; this plan's Task 5 hands it the contents).
- Playback is a Foundry playlist (loops, fades, late-join sync, core "ambient" channel), not `playSound`. One managed playlist named "Dungeon Crawl Ambience" (flag `flags.pf2e-dungeon-crawl.ambient = true`), created lazily, holding at most two sounds (`bed`, `encounter`); the module touches only a playlist carrying that flag.
- Triggers: run starts -> bed fades in, looping; a module combat begins in the run's scene -> the encounter layer fades in over the bed; that combat ends -> the layer fades out, the bed continues; the run ends, is abandoned, or the party leaves the dungeon scene -> the bed fades out and the playlist's sounds are removed. A reload or late join restores through the playlist's `playing` state (nothing is re-triggered). Real-play scenes only: a scratch scene (`isScratchScene`, `scratch-rewards.mjs` `isRealPlayScene`) plays nothing and creates no playlist.
- Map: environment keys are exactly `ENVIRONMENTS` (`scripts/environments.mjs`: forest, swamp, desert, urban, mountain, arctic, plains, cave, underground-ruin, underwater, planar) plus `encounter`; a value is a library folder under the allowed prefixes (`isAllowedSoundFolder`) or an array of folders; the file is chosen from the expanded folder by the run's seed (`splitmix32(seedFromString(seed + ":ambient:" + env))`) so a run keeps its bed; an unmapped environment or an empty folder plays no bed; no encounter mapping means no layer. Initial proposal for the sounds-repo file (the owner edits it): forest and plains `nature`; swamp, underwater, cave, underground-ruin `water`; mountain, arctic, desert, urban `weather`; planar `elements`; encounter `fire`.
- Control: a GM-only Ambient toggle and volume slider in the dungeon app panel, persisted in run state (`state.ambient = { enabled: true, volume: 0.4 }`, default volume lower than `SOUND_VOLUME` 0.7; clamp 0-1); players use Foundry's own audio settings. Without the library (the sounds module absent or inactive, or no ambient map) no playlist is created, no error is shown, and the panel control is hidden or disabled with the reason "the sound library isn't installed".
- The 3-second event-pool cap (#4195) does not apply to ambient loops. Not in scope: per-room beds, music, a track list UI, per-creature layers. `scripts/dungeon-combat.mjs` is not edited (#2388); new `module.mjs` hooks go through `safeRegister` and read no `game` at load (module-load test). Foundry 14 only; agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| `Playlist` | document in `game.playlists`; `sounds` (Collection of `PlaylistSound`), `playing`, `mode`, `flags`; `playlist.playSound(sound)`, `stopSound`, `stopAll()` | Task 1 confirms against the Foundry 14 API |
| `PlaylistSound` | `{ name, path, repeat: boolean, volume: 0-1, fade: ms, playing }` | Task 1 |
| Run state | `getRunState(sceneId)` (`seed`, `environment`, `completed`, `levels?`); `state.environment` is the final resolved name | `dungeon-runner.mjs` `createRun` |
| Supported modules | `supportedModules(game.modules)` returns `[{ id, mapFile }]` from `flags["pf2e-dungeon-crawl"].soundMap`; the ambient map follows the same fetch path | `sound-pack-maps.mjs` |
| Combat | `createCombat` / `deleteCombat` hooks; `isModuleCombat(combat)`; `combat.scene` | module code |

Fixtures use `Playlist`/`PlaylistSound` stand-ins with those fields (`playing`, `fade`, `repeat`).

## Review Focus

- No sounds module: no playlist created, no console error, panel control disabled with the reason (Tasks 2, 4).
- A scratch scene: nothing plays and no playlist exists (Task 3).
- Two combats back to back, or a combat deleted twice: the layer fades out once and never leaves a stuck sound (Task 3).
- A reload mid-run: the bed is not restarted from zero and no duplicate sound is added (Task 3).
- A player client does nothing: only the active GM client manages the playlist (Task 3).

## File Structure

- Create `scripts/ambient-sound.mjs` (leaf; imports `environments.mjs`, `prng.mjs`, `sound-slots.mjs` for `isAllowedSoundFolder`): `validateAmbientMap`, `pickAmbient`, `planAmbient`, `ambientTriggerFor`, `clampVolume`.
- Modify `scripts/sound-pack-maps.mjs` (read the ambient map beside the sound map: `ambientMapFor(environment)`).
- Create `scripts/ambient-runtime.mjs` (Foundry glue, GM client only): `startAmbient`, `combatAmbient`, `stopAmbient`, `restoreAmbient`.
- Modify `scripts/module.mjs` (hook registrations), `scripts/ui/dungeon-app.mjs`, `templates/dungeon-tracker.hbs`, `lang/en.json`, `styles/dungeon.css`, `docs/architecture.md` and `GROUPS`.
- Tests: `tests/ambient-sound.test.mjs`, `tests/ambient-runtime.test.mjs`, `tests/ambient-panel.test.mjs`.

### Task 1: Confirm the Foundry 14 playlist API (read-only)

- [ ] **Step 1:** Through the `web-fetch` agent, read the Foundry 14 API pages for `Playlist`, `PlaylistSound` and `PlaylistSound#fade`/`repeat`/`volume`, and the `Playlist.playSound`, `stopSound` and `stopAll` methods and the playlist `mode`/`channel` fields. Record on #4281: the exact field names and units (is `fade` milliseconds; is looping `repeat`; does a sound's `channel` default to the playlist's, and is "ambient" the right value; does the core volume slider for that channel apply), and whether a fade out on `stopSound` is automatic from `fade`. If any differs from the table above, Tasks 3-4 use the confirmed names. Cite the pages in the PR.

### Task 2: The pure leaf and the map

**Files:**
- Create: `scripts/ambient-sound.mjs`
- Modify: `scripts/sound-pack-maps.mjs`
- Test: `tests/ambient-sound.test.mjs`

**Interfaces:**
- Produces: `validateAmbientMap(raw, moduleId): { map, problems, fatal }` (`{ version: 1, ambient: { <environment|"encounter">: folder | [folder] } }`; unknown key, non-folder, disallowed prefix and traversal are problems and dropped); `pickAmbient(map, environment, seed, files): { bed: path|null, encounter: path|null }` (seeded, `files` the expanded folder contents the caller browsed); `planAmbient({ bed, encounter, volume, enabled }): { sounds: [{ key: "bed"|"encounter", path, repeat: true, volume, fade }] }`; `ambientTriggerFor(event): "startBed"|"startLayer"|"stopLayer"|"stopAll"|null` for `runStart`, `combatStart`, `combatEnd`, `runEnd`, `sceneLeft`; `clampVolume(v): 0-1` (NaN -> default 0.4). The ambient map is read from the same supported-module manifest path as the sound map via a second flag `ambientMap` (`ambientMapFor(environment)` in `sound-pack-maps.mjs` returns folders for the environment from the loaded cache, `[]` when none).

- [ ] **Step 1: Write the failing tests** (`modules/fake-pack` folder names only): the validator accepts all 11 environments plus `encounter`, rejects an unknown key, a path outside the allowed prefixes, `..` traversal, a non-array/string value, and a wrong version (fatal); the pick is deterministic for a seed and environment and differs across seeds when the folder has several files; an empty folder or unmapped environment gives `bed: null`; no `encounter` key gives `encounter: null`; the plan sets `repeat: true` and clamps volume; the trigger table maps each event to its action and unknown events to null; `ambientMapFor` reads the cache and returns `[]` with no supported module; a module without the `ambientMap` flag loads its sound map unchanged.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/ambient-sound.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the leaf and the loader extension (a failed or missing ambient map file contributes nothing and never throws, like #4172).
- [ ] **Step 4: Run** the test, `tests/sound-pack-maps*.test.mjs`, `tests/module-load-safety.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4281): the ambient map, picks and trigger table`.

### Task 3: The playlist runtime and triggers

**Files:**
- Create: `scripts/ambient-runtime.mjs`
- Modify: `scripts/module.mjs`
- Test: `tests/ambient-runtime.test.mjs`

**Interfaces:**
- Consumes: Task 2's functions; Task 1's confirmed field names.
- Produces: `startAmbient(scene, state, deps)`, `combatAmbient(combat, started, deps)`, `stopAmbient(deps)`, `restoreAmbient(deps)` (all GM-client only, never throw, log `#4281`); `registerAmbientHooks()` (called from `module.mjs` through `safeRegister`).

- [ ] **Step 1: Write the failing tests** (a `Playlist` stand-in with `sounds`, `playing`, `playSound`, `stopSound`): run start creates the flagged playlist with the bed (`repeat`, `fade`, `volume` from state) and plays it; a module combat in the run's scene adds/plays the encounter layer; combat end stops only the layer (bed untouched); a second `deleteCombat` for the same combat stops nothing twice; run end / abandon / scene left stops and removes both sounds and the playlist; a reload (`restoreAmbient`) with sounds already playing adds no duplicate; `enabled: false` plays nothing and stops what plays; a scratch scene plays nothing and creates no playlist; no ambient map or no sounds module creates no playlist and logs nothing at error level; a non-GM client does nothing; a playlist without the module flag is never touched; the volume change updates the playing sounds.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/ambient-runtime.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Browse the mapped folder with `collectFiles`/`defaultBrowse` (`sound-pack-maps.mjs`) to feed `pickAmbient`. Hook points: run start (where `createRun` is followed by the run's first scene activation: read `ui/dungeon-app.mjs` Start flow for the one-line call), `createCombat`/`deleteCombat` (inside a `safeRegister`ed `ready` hook, gated by `isModuleCombat` and the run's scene), run completion/abandon (`abandonRun`, `markRoomOutcome` goal result), and `canvasReady`/`updateScene` for leaving the dungeon scene. All through one `registerAmbientHooks` line in `module.mjs`; no `game` read at load.
- [ ] **Step 4: Run** the new test, the tests of the edited modules, `tests/module-load-safety.test.mjs`, `tests/combat-module-cycles.test.mjs`, the source-pin tests that read `module.mjs` (`grep -ln "readFileSync" tests/*.test.mjs` naming it) and the scan guards, same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4281): the managed ambient playlist and its triggers`.

### Task 4: The panel control

**Files:**
- Modify: `scripts/ui/dungeon-app.mjs`, `scripts/dungeon-runner.mjs` (`setAmbient(sceneId, { enabled, volume })`), `templates/dungeon-tracker.hbs`, `lang/en.json`, `styles/dungeon.css`
- Test: `tests/ambient-panel.test.mjs`

- [ ] **Step 1: Write the failing tests:** the context carries `ambient: { available, enabled, volume, reason }`; a GM sees the toggle and slider, a non-GM sees none; unavailable (no library) shows the control disabled with the lang string "the sound library isn't installed"; `setAmbient` persists `enabled` and the clamped `volume` in run state and calls the runtime (start/stop, volume update); `state.ambient` absent (an older run) reads as enabled at the default volume; the template renders and the lang keys exist.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/ambient-panel.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the action handlers (`toggleAmbient`, `setAmbientVolume`) following the panel's existing GM-only action pattern, and the template block.
- [ ] **Step 4: Docs.** Run `update-architecture-docs`: `ambient-sound.mjs` (imports `environments.mjs`, `prng.mjs`, `sound-slots.mjs`) and `ambient-runtime.mjs` in the prose and `GROUPS`; never edit the generated graph.
- [ ] **Step 5: Run** the new test, `tests/dungeon-app*.test.mjs`, `tests/dungeon-runner-*.test.mjs`, the scan guards, same `flock` command. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4281): the GM ambient toggle and volume`.

### Task 5: Hand-off for the sounds repository

- [ ] **Step 1:** Post on #4281 the contents the sounds repository needs (no third-party file names): the manifest flag `flags["pf2e-dungeon-crawl"].ambientMap = "ambient-map.json"`, the file format `{ "version": 1, "ambient": { "<environment>": "<library folder>", "encounter": "<library folder>" } }`, the initial proposal table from the Constraints, and a test the sounds repo should run (every key an environment or `encounter`; every folder exists and holds at least one audio file; ambient loops may exceed 3 s). The dispatcher asks the reporter to file that sounds-repo ticket; this plan does not create tickets.

## Gate

- All the test files above pass; the source-pin tests of `module.mjs` and the edited modules, the cycle test, the module-load test and the scan guards pass.
- **Architecture impact:** two new leaves (`ambient-sound.mjs`, `ambient-runtime.mjs`); Task 4 Step 4 updates the prose and `GROUPS`.
- **Deployment impact:** `scripts/` and `templates/` change, so a world reload after the update; the sounds repository needs its own update for the ambient map (separate ticket via the reporter); no restart.
- No `module.json` change and no closing keyword ("Refs #4281, stays open"); milestone 1.1.
- **Live check (ops-verifier, read-only on a real-play run; owner confirmation):** with the sounds module and its ambient map installed, a run's bed fades in and loops; a combat adds the layer and its end removes it; the toggle and slider work for the GM and are absent for players; with the module disabled nothing plays and the console is clean. A scratch scene plays nothing by design.

## Self-review

- **Spec coverage:** Foundry playlist playback with one managed playlist (Constraints, Task 3); triggers incl. late join, scratch exclusion (Task 3); owner-editable map with validator, seeded pick, initial proposal (Task 2, Constraints); GM-only toggle and volume in run state (Task 4); nothing without the library (Tasks 2-4); no 3 s cap and a lower default volume (Constraints); tests as listed; API confirmation (Task 1); sounds-repo hand-off (Task 5).
- **Decisions beyond the spec:** the ambient map is declared by a second manifest flag `ambientMap` beside `soundMap` so the sound-map loader format stays final; ambient files come from browsing the mapped folder at run start (seeded pick), not a stored list; `restoreAmbient` relies on the playlist's `playing` state and the managed flag rather than re-triggering; the default volume is 0.4.
- **Type consistency:** `validateAmbientMap`, `pickAmbient`, `planAmbient`, `ambientTriggerFor`, `startAmbient`, `combatAmbient`, `stopAmbient`, `restoreAmbient`, `setAmbient`, `state.ambient` named the same throughout.
- **Proportion:** five tasks (API read, pure rules, runtime, panel, hand-off); the plan is long because it spans Foundry glue, UI and a second repository's contract.
