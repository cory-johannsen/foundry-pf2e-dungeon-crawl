# Outdoor Encounter Scenes Follow the World Clock Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When the module creates an encounter scene for an **outdoor** map (and `timeOfDayAffectsEncounters` is on), create it with PF2e's own "Synchronize Darkness to Time" enabled, token vision on and global illumination off, so night plays under PF2e's rules-based vision. Indoor maps and the setting-off case are created exactly as today; the module never writes darkness levels.

**Architecture:** Pure `isOutdoorMap(map)` plus `OUTDOOR_ENVIRONMENTS` / `INDOOR_ENVIRONMENTS` constants in `scripts/environments.mjs`; a pure `encounterSceneOptions(map, { outdoorTimeLighting })` in `scripts/encounter-scene.mjs` that returns the vision/darkness/flag fragment merged into `createEncounterScene`'s `Scene.create` data; two GM-only whispers (world-clock sync off; playability in the dark) after creation, never blocking.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 `Scene.create`, PF2e 8.5.0, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-outdoor-scene-time-lighting-design.md`

## Global Constraints

- **Hard dependencies:** #903's plan must be implemented first (this plan reads its setting `timeOfDayAffectsEncounters` through `isTimeOfDayEnabled()` in `module.mjs`); #1424 (light model) only needs the scene baseline, so no code dependency. **If `isTimeOfDayEnabled` does not exist at implementation time, stop and report; do not recreate it.**
- **Existing facts (verified):** `createEncounterScene({ map, originSceneId, encounterId, environment })` (`scripts/encounter-scene.mjs` line 17) calls `Scene.create({ name, levels, width, height, grid, padding: 0, tokenVision: false, fog: { exploration: false }, environment: { globalLight: { enabled: true } }, flags: { [MODULE_ID]: { encounterScene: {...} } } })`; `data/encounter-maps.json` maps carry an `environments` array; `ENVIRONMENTS` in `scripts/environments.mjs` is `forest, swamp, cave, desert, urban, underwater, mountain, arctic, plains, underground-ruin, planar` (the outdoor and indoor lists below partition it exactly -- add a test that their union equals `ENVIRONMENTS`); **PF2e 8.5.0** (`/srv/foundry/data/Data/systems/pf2e/pf2e.mjs` ~line 3726): a scene syncs when `scene.flags.pf2e.syncDarkness === "enabled"` or (`"default"` and `game.pf2e.settings.worldClock.syncDarkness`); the scene default is `"default"`. So the module sets `flags.pf2e.syncDarkness: "enabled"` and reads `game.pf2e.settings.worldClock.syncDarkness` for the whisper. **Re-verify both names against the installed system before coding (Task 2 Step 1) and adjust.**
- **Classification:** `OUTDOOR_ENVIRONMENTS = ["forest","swamp","desert","urban","mountain","arctic","plains"]`, `INDOOR_ENVIRONMENTS = ["cave","underground-ruin","underwater","planar"]`; `isOutdoorMap(map) -> boolean` is true only when `map.environments` is a non-empty array, **none** is indoor and at least one is outdoor; missing/malformed/unknown values -> false; never throws.
- **Scene options (`encounterSceneOptions(map, { enabled }) -> object | null`):** `null` unless `enabled` and `isOutdoorMap(map)`; otherwise `{ tokenVision: true, environment: { globalLight: { enabled: false } }, flags: { pf2e: { syncDarkness: "enabled" } } }`, merged into the existing `Scene.create` data (deep-merge the `flags` so the module's own flag object is preserved; every other parameter is unchanged). Setting off or indoor map -> the `Scene.create` argument is **deep-equal to today's** (regression test).
- **Whispers (GM only, at creation, never blocking; failures logged and ignored):** (1) if `encounterSceneOptions` applied and PF2e's world-clock Synchronize Darkness setting is off -> whisper naming the setting (the module never changes it); (2) playability: if the scene's current darkness (as PF2e computes it for the current time -- **discover** how to read it right after creation, e.g. `scene.environment.darknessLevel` once PF2e has synced; if unavailable skip the whisper) is dark (`>= 0.75`, same constant #1424 uses for baseline dark -- import or mirror it, do not diverge) and **no** party token has a light source or darkvision or low-light vision -> whisper that the party may be unable to see (party tokens/actors from `game.actors.party.members`; senses from `actor.system.perception.senses`, light from the token's `light.bright/dim > 0`; an unreadable actor counts as "can see" to avoid false alarms). A day scene sends no playability whisper. Strings under `PF2EDC.Encounter.OutdoorLighting.*` (`SyncOff`, `NoLight`) in `lang/en.json`.
- **Errors:** if the sync flag or vision option cannot be applied (create throws with the extra options), retry `Scene.create` **once with today's exact arguments** and whisper the GM that outdoor lighting was skipped; creation is never blocked; a missing/malformed `environments` list is not outdoor.
- **Out of scope:** giving the party light sources, dungeon scenes/runner and above-ground dungeon content, per-region time zones, weather, custom darkness curves, changing PF2e's world-clock setting, indoor environments.
- **Architecture impact:** none expected (changes inside `environments.mjs`, `encounter-scene.mjs`, `module.mjs` only if the setting helper must be exported); confirm with the `update-architecture-docs` import-graph check in Task 3; if `encounter-scene.mjs` newly imports `module.mjs` that is a **cycle** -- instead take `enabled` as a parameter from the caller (the caller already lives where `isTimeOfDayEnabled` is reachable) and keep the pure files import-free.
- **Deployment impact:** none beyond Foundry's normal module reload (module code and `lang/` only; no `tools/agent-service/` change; no `ops` ticket).
- **Sequencing:** after #903 (setting) is implemented; independent of #1424's implementation.
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.51 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A map listing `["forest", "cave"]` (outdoor plus indoor) is **not** outdoor; `[]`, `undefined`, `["nonsense"]` and a non-array are not outdoor and do not throw (Task 1 test).
- With the setting off, every indoor map and every non-outdoor map, the `Scene.create` argument is deep-equal to today's, including `tokenVision: false` and `globalLight.enabled: true` (Task 2 test).
- A `Scene.create` rejection with the outdoor options falls back to today's call exactly once and whispers the GM; the second failure propagates as it does today (Task 2 test).
- A day-time or already-lit party produces no playability whisper; an actor with unreadable senses does not trigger a false "cannot see" whisper (Task 2 test).
- The world-clock sync being off whispers but still creates the scene with the scene-level flag set (Task 2 test).

---

### Task 1: Classification

**Files:**
- Modify: `scripts/environments.mjs` (`OUTDOOR_ENVIRONMENTS`, `INDOOR_ENVIRONMENTS`, `isOutdoorMap`)
- Test: `tests/environments.test.mjs` (extend; `ls tests | grep environments`)

**Interfaces:**
- Produces `isOutdoorMap(map) -> boolean` and the two constants.

- [x] **Step 1: Write failing tests**: each outdoor environment true, each indoor false, mixed false, empty/missing/unknown/non-array false, union of the two lists equals `ENVIRONMENTS`, never throws on `null`/`undefined`.
- [x] **Step 2: Run** `npx vitest run tests/environments.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1459: classify outdoor encounter maps"
```

---

### Task 2: Scene creation options and whispers

**Files:**
- Modify: `scripts/encounter-scene.mjs` (`encounterSceneOptions`, `createEncounterScene` gains `outdoorTimeLighting` parameter, whisper helpers), the caller(s) of `createEncounterScene` (**find** with `grep -n createEncounterScene scripts/*.mjs`; pass `outdoorTimeLighting: isTimeOfDayEnabled()`), `lang/en.json`
- Test: `tests/encounter-scene.test.mjs` (extend; `ls tests | grep encounter-scene`)

**Interfaces:**
- Consumes: Task 1's `isOutdoorMap`; #903's `isTimeOfDayEnabled()`. Produces `encounterSceneOptions(map, { enabled })`, `createEncounterScene({ ..., outdoorTimeLighting = false })`, `playabilityWarning({ darkness, partyCanSee }) -> boolean` (pure).

- [ ] **Step 1: Re-verify the PF2e names**: grep the installed `pf2e.mjs` for `flags.pf2e.syncDarkness` and `worldClock.syncDarkness` (lines ~3726/3754) and for how PF2e exposes the synced darkness; record any difference in the commit message and adjust the constants above.
- [ ] **Step 2: Write failing tests (stub `Scene.create`, `game`)**: the option fragment for outdoor+enabled; null otherwise; merged `Scene.create` arguments deep-equal today's for the regression cases; the fragment's `flags` merge keeps the module's own flags; the fallback retry on rejection with whisper; both whispers' conditions (world-clock off; dark + no light/vision; day; unreadable actors) and that neither blocks creation; a failed whisper is logged and ignored.
- [ ] **Step 3: Run** `npx vitest run tests/encounter-scene.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** per Global Constraints.
- [ ] **Step 5: Run** `npx vitest run tests/encounter-scene.test.mjs tests/environments.test.mjs tests/encounter*.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts lang tests
git commit -m "#1459: outdoor encounter scenes sync darkness to world time"
```

---

### Task 3: Docs and version

**Files:**
- Modify: `docs/architecture.md` (only if an import edge changed), `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` import-graph check; refresh `docs/architecture.md` only if an edge changed.
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs module.json
git commit -m "#1459: docs and version for outdoor scene time lighting"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). Create an outdoor encounter at night: the scene is dark, PF2e shows "Synchronized with world time", a darkvision token sees and a non-darkvision token needs light, and the GM gets the playability whisper when nobody has light. Advance the world clock and confirm the scene lightens. Turn PF2e's world-clock Synchronize Darkness off and confirm the GM whisper. Create a cave encounter and confirm it is unchanged; with `timeOfDayAffectsEncounters` off confirm an outdoor scene is unchanged.

## Self-review

- Spec coverage: classification and its list (Task 1); scene options gated by the setting with every other parameter unchanged (Task 2); the two whispers and non-blocking errors (Task 2); no module-written darkness and no change to PF2e's clock setting (Global Constraints, Task 2); architecture check (Task 3).
- Deviations (planning-time): the exact PF2e flag is pinned from the installed system (`flags.pf2e.syncDarkness: "enabled"`) with a re-verify step; the failure path retries once with today's exact arguments; `enabled` is passed in by the caller to avoid an import cycle with `module.mjs`.
- Names consistent: `OUTDOOR_ENVIRONMENTS`, `INDOOR_ENVIRONMENTS`, `isOutdoorMap`, `encounterSceneOptions`, `playabilityWarning`, `outdoorTimeLighting`, `isTimeOfDayEnabled`, keys `PF2EDC.Encounter.OutdoorLighting.*`.
