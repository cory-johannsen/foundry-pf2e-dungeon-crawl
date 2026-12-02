# Multi-Level Dungeons Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A run can have L levels, each its own N-room dungeon in its own scene, joined by interactive stairs, with difficulty rising by one per level.

**Architecture:** Each level is an ordinary per-scene run under `dungeonRuns`; a small `levels` link block ties them together. A new pure module `scripts/dungeon-levels.mjs` owns offset, eligibility, link and chain logic; a glue module `scripts/dungeon-stairs.mjs` owns the stairs tiles and the level transition. `startDungeonRun` is parameterized so the same build path makes level 1 at Start and later levels lazily.

**Tech Stack:** Foundry VTT v13 ES modules, Vitest (node env, hand-rolled stubs, no jsdom).

**Spec:** `docs/superpowers/specs/2026-12-02-multi-level-dungeons-design.md`

## Global Constraints

- L = 1 (no `levels` block) behaves exactly as today. Every existing single-level test stays green.
- Levels field: default 1, minimum 1, maximum 10.
- Level offset is `levels.levelIndex` (zero-based: level 1 = 0, level 2 = +1).
- Base difficulty is the party level **at the time that level is built**, captured in `levels.partyLevel`, plus `levelIndex`. XP for defeated creatures and for disabling a trap keeps the real, live party level.
- The environment, traits, exclude-traits, difficulty tier and N are the same for every level.
- Down-stairs act only once the level's `levels.goalResolved` is true (win or lose); up-stairs always act. The last level has no down-stairs; level 1 has no up-stairs.
- A non-final level's goal sets `goalResolved` and never sets `completed`.
- Stairs tile flag: `flags[MODULE_ID].dungeonStairs = { direction: "down" | "up" }`.
- Every merge bumps `module.json` (patch); the PR must refresh `docs/architecture.md` via `update-architecture-docs`.

## Review Focus

- Double-clicking the down-stairs builds exactly one child; a second descent reuses it.
- A level scene deleted by hand then stairs used: the GM gets a warning, nothing is rebuilt silently.
- Abandoning from level 2 or 3 deletes every level scene, including ones the party never reached, and sweeps each scene's NPC actors.
- A level-up between building level 1 and level 2 does not change level 1's captured party level.
- Goal resolved as a failure on a non-final level still unlocks the stairs, with the failure kept in history.
- A non-GM player clicking the stairs is relayed; a non-party user is refused.

## Difficulty call-site audit (every site must be handled; Task 2 enforces it with a ratchet)

| Site | Derives | Treatment |
|---|---|---|
| `dungeon-scene.mjs` ~L2064 corridor trap, ~L2272 room trap (`populateSlotTrap`) | trap level band | pass the level-adjusted party level |
| `dungeon-scene.mjs` ~L2120 combat (`populateSlotEncounter` → `generateEncounter`, `encounter-generator.mjs` ~L465 `api.partyLevel()`) | encounter roster level band and XP budget | new `partyLevelOverride` option threaded down to the roster call |
| `dungeon-scene.mjs` ~L2188 puzzle (`ensurePuzzleState`) | stage DCs, locked in at first attach | pass the level-adjusted party level |
| `ui/dungeon-app.mjs` ~L383 (`treasure` outcome slot) and ~L778 (`claimTreasureFor`) → `grantTreasureReward` | `lootGpForTreasureRoom`, `treasureRoomItemTableName` | pass the level-adjusted party level |
| `ui/dungeon-app.mjs` ~L433 (`friendly_aid` outcome slot) | creature level cap | level-adjusted |
| `ui/dungeon-app.mjs` ~L972 (`attemptSkillChallengeFor` → `dcForAttempt`) | skill-challenge DC | level-adjusted |
| `ui/dungeon-app.mjs` ~L190 trap XP, `dungeon-combat.mjs` ~L1274 combat XP | XP | **unchanged**, real party level |
| `foundry-api.mjs` `partyLevel`, `placement.mjs` `partyLevelFrom` | the source | unchanged |

---

### Task 1: Pure level logic (`scripts/dungeon-levels.mjs`)

**Files:**
- Create: `scripts/dungeon-levels.mjs`
- Test: `tests/dungeon-levels.test.mjs`

**Interfaces:**
- Produces (all pure, no Foundry):
  - `MAX_LEVELS = 10`, `clampLevelCount(n: unknown): number` (NaN or < 1 → 1, > 10 → 10, floors).
  - `levelOffset(state): number` — `state?.levels?.levelIndex ?? 0`.
  - `runPartyLevel(state, livePartyLevel: number): number` — no `levels` block: `livePartyLevel`; else `(levels.partyLevel ?? livePartyLevel) + levelIndex`.
  - `makeLevelsBlock({ levelIndex, levelCount, parentSceneId = null, originSceneId = null, partyLevel }): LevelsBlock` with `childSceneId: null, goalResolved: false`.
  - `stairsFor(state): { down: boolean, up: boolean }` — `down` iff not the last level; `up` iff `levelIndex > 0`; both false without a `levels` block.
  - `canUseStairs(state, direction): boolean` — `up` needs only eligibility; `down` also needs `goalResolved`.
  - `goalEndsRun(state): boolean` — true when no `levels` block or the last level.
  - `withChild(state, childSceneId)` and `withGoalResolved(state)`: return new state objects, never mutate.
  - `levelChain(stateBySceneId: (id) => state|null, anySceneId): string[]` — all scene ids in the chain, top level first, found by walking `parentSceneId` up then `childSceneId` down, tolerant of a missing scene or state (stops, never throws, never loops on a cycle).

- [x] **Step 1: Write the failing tests** in `tests/dungeon-levels.test.mjs`: `clampLevelCount` cases (`"abc"`→1, 0→1, 99→10, 3.7→3); `runPartyLevel` for level 1 offset 0, level 3 (`levelIndex: 2`) with captured `partyLevel: 5` and live 9 → 7; no block → live level; `stairsFor` for L=1, level 1 of 3, level 2 of 3, level 3 of 3; `canUseStairs` down false until `goalResolved`, up true on level 2; `goalEndsRun` on last vs non-final; `withChild`/`withGoalResolved` leave the input untouched; `levelChain` from the middle scene returns all three in order, from a scene whose child state is missing returns what it can, and a cycle terminates.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-levels.test.mjs` — Expected: FAIL (module missing).
- [x] **Step 3: Implement** the module per the signatures above.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [x] **Step 5: Commit** `#95: pure multi-level run logic`.

### Task 2: Thread the level offset through every difficulty call site

**Files:**
- Modify: `scripts/dungeon-scene.mjs` (L2064, L2120, L2188, L2272, `populateSlotEncounter` L1250), `scripts/encounter-generator.mjs` (~L465), `scripts/ui/dungeon-app.mjs` (L383, L433, L778, L972)
- Test: `tests/dungeon-levels-call-sites.test.mjs` (new ratchet), plus a unit test per changed pure seam

**Interfaces:**
- Consumes: `runPartyLevel`, `levelOffset` (Task 1).
- Produces: `async function levelAdjustedPartyLevel(state): Promise<number>` exported from `scripts/dungeon-scene.mjs` (reads `makeFoundryApi().partyLevel()` and returns `runPartyLevel(state, live)`); `generateEncounter({ ..., partyLevelOverride = null })` and `populateSlotEncounter(scene, roomId, { ..., partyLevelOverride })` where a non-null override replaces `api.partyLevel()` for the roster and nothing else.

- [ ] **Step 1: Write the ratchet test** `tests/dungeon-levels-call-sites.test.mjs`: read every `scripts/**/*.mjs` source as text and assert the set of files containing `partyLevel()` (the call, not the word) equals exactly an allowlist: `foundry-api.mjs` (definition), `dungeon-scene.mjs` (`levelAdjustedPartyLevel` only), `encounter-generator.mjs` (the live fallback), `dungeon-combat.mjs` (combat XP), `ui/dungeon-app.mjs` (trap XP only). Count occurrences per file so a new unadjusted site fails the test. Run it now and record the real counts as the starting allowlist, so the test passes on today's code and tightens as sites move.
- [x] **Step 2: Write failing unit tests**: `levelAdjustedPartyLevel` with a state at `levelIndex: 1, partyLevel: 4` returns 5 whatever the live level; with no `levels` block returns the live level. `generateEncounter` with `partyLevelOverride: 7` hands 7 to the roster generator (use the existing stubbed `getGenerator` seam in the encounter-generator tests) and still awards XP against the real level.
- [ ] **Step 3: Run** both files — Expected: FAIL.
- [x] **Step 4: Implement** `levelAdjustedPartyLevel`; switch each non-XP site in the audit table above to it (`state` is already in scope at every dungeon-scene site; in `dungeon-app.mjs` use the run state for the room's scene). Add `partyLevelOverride` through `populateSlotEncounter` → `generateEncounter`, used where `partyLevel` is read for the roster and the XP-budget cap (the roster's own `levelOffsetBias` is the depth bias and is untouched). Leave the trap XP and combat XP reads alone.
- [ ] **Step 5: Run** `npx vitest run` for the changed and ratchet tests, then the full suite — Expected: PASS, no existing test changes.
- [x] **Step 6: Commit** `#95: thread level offset through difficulty call sites`.

### Task 3: Run state — link block, `goalResolved`, child link

**Files:**
- Modify: `scripts/dungeon-runner.mjs` (`createRun` ~L229, `markRoomOutcome` ~L361 goal branch)
- Test: `tests/dungeon-runner.test.mjs`

**Interfaces:**
- Consumes: `makeLevelsBlock`, `goalEndsRun`, `withChild`, `withGoalResolved` (Task 1).
- Produces: `createRun({ ..., levels = null })` stores `state.levels` when given (absent otherwise); `export async function setChildScene(sceneId, childSceneId, { settingsRef })` persists `levels.childSceneId`.

- [ ] **Step 1: Write failing tests**: `createRun` with a `levels` block stores it, and without one the state has no `levels` key; `markRoomOutcome` on the goal of a single-level run sets `completed: true` as before; on the goal of a non-final level (success and failure) sets `levels.goalResolved: true`, leaves `completed: false`, and appends the history entry with `effectKey` `goal_cleared` / `goal_failed`; on the goal of the last level completes the run; a second `markRoomOutcome` on the same goal does not double-record (the existing history guard); `setChildScene` stores the id and is a no-op error-free when the state is missing.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-runner.test.mjs` — Expected: new tests FAIL.
- [ ] **Step 3: Implement** the `createRun` parameter and the `markRoomOutcome` goal branch (`goalEndsRun(state) ? completed : goalResolved`), and `setChildScene`.
- [x] **Step 4: Run** the same file — Expected: PASS.
- [ ] **Step 5: Commit** `#95: level link block and non-final goal resolution`.

### Task 4: Levels in Start Dungeon and a parameterized level build

**Files:**
- Modify: `templates/dungeon-tracker.hbs` (~L365), `scripts/ui/dungeon-app.mjs` (`#onStart` ~L1473, `startDungeonRun` ~L474), `scripts/dungeon-remote.mjs` (`startRun` handler ~L58), `lang/en.json`
- Test: `tests/dungeon-levels-start.test.mjs`

**Interfaces:**
- Consumes: `clampLevelCount`, `makeLevelsBlock` (Task 1), `createRun({ levels })` (Task 3).
- Produces: `startDungeonRun({ ..., levelCount = 1, level = null })` where `level` is `{ levelIndex, parentSceneId, originSceneId }`, set only when building a lower level. It returns the new `scene`. When `level` is null the run is level 1 and `levels` is stored only if `levelCount > 1`. `levels.partyLevel` is captured from `makeFoundryApi().partyLevel()` at this call. The party-placement and `scene.activate()` tail is skipped when `level` is set (Task 5 places the party).

- [x] **Step 1: Write failing tests**: a pure `readLevelCount(formValue)` helper (exported from `dungeon-levels.mjs` as `clampLevelCount`) is exercised through `#onStart`'s form reader in the existing stub style; `startDungeonRun` with `levelCount: 3` stores a `levels` block `{ levelIndex: 0, levelCount: 3, parentSceneId: null, originSceneId: previousSceneId, childSceneId: null, goalResolved: false, partyLevel }`; with `levelCount: 1` stores none; the `startRun` relay passes `levelCount` through to `startDungeonRun`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [x] **Step 3: Implement.** Add a Levels number input (`name="levelCount"`, min 1, max 10, default 1, label key `PF2EDC.Dungeon.LevelsLabel`) beside rooms-per-level; `#onStart` reads it through `clampLevelCount` and passes it in the direct call and in the `startRun` payload; the relay handler forwards it. In `startDungeonRun` add the two parameters and the `levels` block (read the function's tail first to find where the party is placed and the scene activated, and gate only that tail on `level == null`).
- [ ] **Step 4: Run** the new file and `tests/dungeon-runner.test.mjs` — Expected: PASS.
- [x] **Step 5: Commit** `#95: Levels field and parameterized level build`.

### Task 5: Stairs tiles, click handling and the level transition

**Files:**
- Create: `scripts/dungeon-stairs.mjs`
- Modify: `scripts/dungeon-scene.mjs` (add stairs tiles when a level's rooms are built), `scripts/module.mjs` (canvas control, mirroring `syncRoomFeatureControls` ~L582-672), `scripts/dungeon-remote.mjs` and `scripts/dungeon-permissions.mjs` (`useStairs` relay, in `WIDENED_ACTIONS`), `lang/en.json`
- Test: `tests/dungeon-stairs.test.mjs`

**Interfaces:**
- Consumes: Task 1 eligibility, Task 3 `setChildScene`, Task 4 `startDungeonRun({ level })`, `placePartyInRoom`.
- Produces:
  - Pure: `pickStairsCell(room rect, doorCells: {gx,gy}[], seed: string): {gx, gy}` — a free cell not on or adjacent to a door cell, deterministic for a seed; falls back to the first free cell when none qualifies. `stairsTileData(direction, cell): TileData` carrying the `dungeonStairs` flag.
  - Glue: `async function useStairs(sceneId, direction, { deps }): Promise<{ status: "moved" | "locked" | "missing" | "busy", sceneId?: string }>` with injectable `deps` (`getRunState`, `startDungeonRun`, `setChildScene`, `placePartyInRoom`, `activateScene`, `notify`). Down: refuse with `locked` unless `canUseStairs`; if `childSceneId` is set and the scene exists, reuse it; if set but the scene is gone, return `missing` and `notify` the GM; otherwise build the child (`level: { levelIndex + 1, parentSceneId, originSceneId }`, same N, traits, exclude-traits, difficulty, environment) behind an in-flight flag keyed on the parent scene id (a second call while building returns `busy`), then `setChildScene`. Arrival: down places the party in the child's entry room beside its up-stairs; up places the party in the parent's goal room beside its down-stairs; then activate the destination scene.

- [ ] **Step 1: Write failing tests** with all deps stubbed: down-stairs refused before `goalResolved`; first descent calls `startDungeonRun` once and stores the child id; a second descent calls it zero more times; two concurrent first descents (start both before awaiting) build once and the loser gets `busy`; ascent never calls `startDungeonRun`; a stored child id whose scene is gone returns `missing`, calls `notify`, builds nothing; `pickStairsCell` is deterministic, never lands on a door cell, and handles a room with no free cell; `stairsTileData` carries `flags[MODULE_ID].dungeonStairs.direction`; a non-party relayed user is refused by the permission check and a party-owning player is accepted.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-stairs.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the pure helpers and `useStairs`. Place the down-stairs tile in the level's goal room and the up-stairs tile in its entry room at build time, only when `stairsFor(state)` says so (the build seam is where each room's content is created in `dungeon-scene.mjs`; stairs go in the goal and entry rooms of the level being built). Add the canvas click control by following `syncRoomFeatureControls` in `module.mjs`: a GM calls `useStairs` directly, anyone else relays `useStairs` through `requestDungeonAction`, and `WIDENED_ACTIONS` plus the existing party-ownership rule authorize it.
- [x] **Step 4: Run** the new file plus `tests/dungeon-permissions*.test.mjs` — Expected: PASS.
- [ ] **Step 5: Commit** `#95: interactive stairs and level transition`.

### Task 6: Chain teardown and abandon

**Files:**
- Modify: `scripts/dungeon-scene.mjs` (`teardownDungeonRun` ~L1720), `scripts/ui/dungeon-app.mjs` (`abandonDungeonRun` ~L854), `scripts/module.mjs` (`resetDungeon` ~L290, `deleteScene` hook ~L810)
- Test: `tests/dungeon-levels-teardown.test.mjs`

**Interfaces:**
- Consumes: `levelChain` (Task 1).
- Produces: `async function teardownDungeonChain(sceneId, { deps })` in `dungeon-scene.mjs`: resolves `levelChain` for `sceneId`, takes `originSceneId` from any level's state (they all carry it), sweeps each level's NPC actors and prunes its `dungeonRuns` entry, returns the party to `originSceneId` once, then deletes every level scene (deepest first, current scene last so the party is never on a deleted scene). A single-level run takes the unchanged `teardownDungeonRun` path.

- [x] **Step 1: Write failing tests** (stubbed scenes): chain of three torn down from the middle deletes all three, places the party once, and returns to `originSceneId`; a level never built (null child) is skipped without error; one level's scene already deleted by hand does not stop the rest; a single-level run behaves as today; the `deleteScene` hook on one level scene of a live chain still sweeps that level's actors.
- [ ] **Step 2: Run** — Expected: FAIL.
- [x] **Step 3: Implement** `teardownDungeonChain`; call it from `abandonDungeonRun`, the `resetDungeon` macro API, and the GM path that ends a completed run, in place of the direct `teardownDungeonRun` calls (the existing `previousSceneId` reads become `levels?.originSceneId ?? previousSceneId`). Keep the `deleteScene` hook's behavior; it must not recurse into the chain.
- [ ] **Step 4: Run** the new file and `tests/dungeon-runner.test.mjs` — Expected: PASS.
- [x] **Step 5: Commit** `#95: tear down the whole level chain`.

### Task 7: Tracker shows the level

**Files:**
- Modify: `templates/dungeon-tracker.hbs` (header near `currentRoom`), `scripts/ui/dungeon-app.mjs` (`_prepareContext`), `lang/en.json`
- Test: `tests/dungeon-levels-tracker.test.mjs`

- [ ] **Step 1: Write failing tests** for a pure `levelLabel(state): string|null` added to `dungeon-levels.mjs` (null when `levelCount <= 1` or no block; otherwise the count pair) and for the `_prepareContext` field in the existing context-test style.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** the helper, the context field `levelLabel`, and the template line using the lang key `PF2EDC.Dungeon.LevelOfCount` ("Level {n} of {total}").
- [ ] **Step 4: Run** the new file — Expected: PASS.
- [ ] **Step 5: Commit** `#95: tracker shows Level N of L`.

### Task 8: Docs, version and ship

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill: add `dungeon-levels.mjs` and `dungeon-stairs.mjs` to the dependency diagram, and describe the `levels` link block, the level-transition path (stairs → `useStairs` → `startDungeonRun({ level })`) and chain teardown in the Run state & UI subsystem prose.
- [ ] **Step 2: Run** `npx vitest run` — Expected: whole suite PASS.
- [ ] **Step 3:** Bump `module.json` `version` by one patch from the `origin/main` value read right before committing. Merge with an explicit `--subject/--body` and no closing keyword, then apply `verification` per CLAUDE.md. Live check: 3-level run; clear the level 1 goal; down-stairs appear and work; level 2 is one level harder (enemies and treasure); go back up to find level 1 as left; descend again with no regeneration; abandon and confirm all level scenes are deleted and the party returns to the origin scene.
