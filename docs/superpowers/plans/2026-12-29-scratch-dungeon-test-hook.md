# Scratch Dungeon Test Hook Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM-only, test-only module API `module.api.testing.{startDungeon, descendDungeon, deleteScratchDungeon}` lets the verifier build a dungeon on a scratch scene, force a named table trap, descend its stairs and delete only what it made, with no real-play side effects.

**Architecture:** One new leaf `scripts/scratch-dungeon.mjs` (`createScratchDungeonApi(deps)`, collaborators injected by `module.mjs`) holds the gates, caps, actor bookkeeping and delete rules. Production code gains four small seams: `createDungeonScene` takes a name and flags, `startDungeonRun` takes a `scratch` option that skips the four party-facing steps, `selectTrap` takes a `force`, and `dungeon-stairs.mjs` exports its default deps so descend can turn activation and party placement off. Safety comes from what the hook can touch, not from a setting.

**Tech Stack:** Foundry VTT 14, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-scratch-dungeon-test-hook-design.md` (Refs #4177, #756, #4138, #4140, #4147, #4145).

**Depends on:** none. #4138's `trap-placement.mjs` (`placementFor`, `siteSatisfies`, `trapCellFor`), #756's `pack`/`status` rows and #4140's `trapDoorWallId` stamp are on `main`.

## Global Constraints

- **Namespace and gates:** `module.api.testing`, GM only (`game.user.isGM`, else throw), documented test-only. No world setting (the relay forbids `game.settings.set`). The module writes `dungeonRuns` itself.
- **`startDungeon({ seed, levelCount, roomCount, requiredEnemies, difficulty, environment, forceTrap })`:** a NEW scene named `zz-scratch <runId>` with scene flag `scratch: { runId, createdAt, actorIds }`; never replaces or activates a scene; never starts a combat. Caps: `levelCount` at most 3, `roomCount` at most 12 per level, at most 2 scratch dungeons present (distinct `runId`s on scratch-flagged scenes); beyond that it throws before anything is created. Returns `{ sceneId, runId, seed, levels, traps, combatsBefore, combatsAfter }`; `traps` is read back from the built scene as `{ slot | edgeId, name, placement, trigger, trapDoorWallId }[]`; `combatsBefore/After` are `game.combats.size`.
- **`startDungeonRun`'s `scratch` option** skips exactly `placePartyInRoom`, `scene.activate()`, `unpauseIfGmLessRun` and `focusCameraOnRoom`; everything else (run state, every room built, stairs, the #4147 required-enemies plan) is the production path.
- **`forceTrap: { name, pack? }`:** kept in the scratch run state (`state.scratch.forceTrap`). For a slot whose site the named trap satisfies it replaces the level-band random pick; it still needs an `on` row (`placementFor`) and a matching text hash. A slot it does not fit keeps the normal pick. A name with no `on` row throws before any scene is created.
- **`descendDungeon(sceneId)`:** scratch scenes only. Marks `goalResolved` (`withGoalResolved`; no XP or loot), then `useStairs(sceneId, "down")` with activation and party placement off and the child built with the scratch flag inherited (same `runId`, `forceTrap`). `requiredRemainder` is carried as today (#4147). Returns `{ sceneId, requiredRemainder, status }`.
- **`deleteScratchDungeon(sceneId)`:** throws unless the scene carries the `scratch` flag AND the `zz-scratch` name prefix. Order: abandon every chain run entry (so the `deleteScene` hook finds nothing), delete only the actor ids recorded in `scratch.actorIds` (a missing id is skipped; an actor with a token on a scene outside the chain is kept), delete combats whose scene is in the chain, then delete the chain scenes deepest first, only those carrying the flag. It never calls `teardownDungeonRun` or `sweepLooseNpcActors`, activates nothing, and returns `game.combats.size` before and after (#4145).
- **Named limits (the specifier's):** the live party level is used (no `partyLevel` override); a seed does not guarantee a trap (use `forceTrap`); any non-GM use is out. A scratch dungeon scene has a `dungeonRuns` entry, so `isRealPlayScene` is true for it and `startCombat` with `noRewards`/`holdAi` refuses it; combats on it are not this hook's job.
- `scripts/dungeon-combat.mjs` is not touched. The new `module.mjs` lines run in the existing `ready` handler's `module.api` literal (no `game` read at load; module-load test). The leaf imports no combat module (#2388). Agents never bump `module.json` versions. Tests use made-up names.
- Architecture impact: one new leaf, imported by `module.mjs`. Deployment impact: world reload (module scripts only).

## Live data shape

| Field read | Live shape | Compendium / plain shape | How checked | Fixture |
|---|---|---|---|---|
| Scene flag | `scene.flags["pf2e-dungeon-crawl"].scratch` and `scene.getFlag(...)` | a plain `{ flags: {...} }` object | `scratch-rewards.mjs` `readFlag` | Task 3 gives one scene the live document shape and one a plain object |
| `game.actors`, `game.scenes`, `game.combats` | Collections (`.get`, `.contents`, `.size`, iterable) | arrays in some tests | existing test stubs | Task 3 uses Collection-like stubs and one array case |
| `scene.tokens` | Collection of TokenDocuments with `.actorId`, `.actor` | n/a | `dungeon-scene.mjs` | Task 3 |
| Run state | `game.settings.get(MODULE_ID, "dungeonRuns")[sceneId]` | n/a | `dungeon-runner.mjs` `getRunState` | Task 2 and 3 |

## Review Focus

- A scene with only the flag, only the `zz-scratch` prefix, or neither (a real dungeon, an encounter scene) must make `deleteScratchDungeon` throw with nothing deleted.
- Real scenes, real actors (including a party character with a token on the scratch scene) and combats elsewhere survive a delete untouched; only recorded actors go.
- A `forceTrap` that names a trap with no `on` row, or whose site no slot satisfies: the first throws before any scene exists, the second builds normally with the usual picks.
- Cap breaches (`levelCount` 4, `roomCount` 13, a third dungeon) throw before creating anything; two calls racing do not exceed 2 present.
- Descending an unresolved or non-scratch scene, or twice (child already built), returns a status and never builds a second child.

## File Structure

- Create `scripts/scratch-dungeon.mjs`: `createScratchDungeonApi(deps)` returning `{ startDungeon, descendDungeon, deleteScratchDungeon }`, plus `SCRATCH_PREFIX`, `MAX_SCRATCH_LEVELS`, `MAX_SCRATCH_ROOMS`, `MAX_SCRATCH_DUNGEONS`, `isScratchScene(scene)`.
- Modify `scripts/dungeon-scene.mjs` (`createDungeonScene`, ~573; `populateSlotTrap`, ~1455), `scripts/ui/dungeon-app.mjs` (`startDungeonRun`, ~483), `scripts/trap-library.mjs` (`selectTrap`, ~48), `scripts/dungeon-stairs.mjs` (export `defaultDeps` as `defaultStairsDeps`, ~150), `scripts/module.mjs` (the `module.api` literal, ~781), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` (`GROUPS`).
- Tests: create `tests/scratch-dungeon.test.mjs`; modify the existing tests of `selectTrap` (`tests/trap-library.test.mjs` or the file that holds it), `createDungeonScene`/`startDungeonRun` and `dungeon-stairs`.

### Task 1: Read-only confirmations

**Files:** none changed.

- [ ] **Step 1:** Read `fulfillPendingCustomizations` (`dungeon-customization-fulfillment.mjs`) and confirm its fire-and-forget run touches only the scratch scene and its own actors; if it reaches outside the scene (a world journal, a real actor), say so on the ticket and have the `scratch` option skip it too (add it to the skipped list, one line).
- [ ] **Step 2:** Confirm `levelChain` and `chainWithOrphans` (used by `teardownDungeonChain`) are importable by the leaf's injected deps (export them if they are not), and that `placementFor({ name, pack })` without a hash returns the `on` row (the pre-check in `startDungeon` relies on it). Expected: yes; if `placementFor` needs a hash, use the table lookup `getTrapPlacementTable()` with `rowKey(pack, name)` and `isOn` instead.
- [ ] **Step 3:** Confirm `Scene.create` in `createDungeonScene` accepts `name` and extra `flags` merged with `role: "dungeon-run"` (it does today for `flags`). Record all three answers in the PR body.

### Task 2: The production seams

**Files:**
- Modify: `scripts/dungeon-scene.mjs`, `scripts/ui/dungeon-app.mjs`, `scripts/trap-library.mjs`, `scripts/dungeon-stairs.mjs`
- Test: the existing tests of those functions, plus `tests/scratch-dungeon.test.mjs` for the `startDungeonRun` seam

**Interfaces:**
- Produces:
  - `createDungeonScene({ name = "Dungeon Crawl", flags = {} } = {})`: `flags` merged under `MODULE_ID` beside `role`.
  - `startDungeonRun({ ..., scratch = null })` with `scratch: { runId, forceTrap?: { name, pack? } } | null`: names the scene `zz-scratch <runId>`, stamps scene flag `scratch: { runId, createdAt, actorIds: [] }` and run state `state.scratch = { runId, forceTrap }`, and skips the four steps listed in the Global Constraints. `scratch: null` is byte-for-byte today's behaviour.
  - `selectTrap({ ..., force = null })` with `force: { name, pack? } | null`: when set, the pool is first searched over all levels for a hazard with that name (and pack) that has an `on` row, a matching text hash and satisfies `site`; found, it is returned (with its `placement`, `automatable` computed as for any pick); not found, the normal level-band selection runs.
  - `populateSlotTrap` passes `force: getRunState(scene.id)?.scratch?.forceTrap ?? null` to `selectTrap` (one line).
  - `defaultStairsDeps`: `dungeon-stairs.mjs` exports its existing `defaultDeps` under that name; `useStairs` is unchanged.

- [ ] **Step 1: Write the failing tests.**
  - `createDungeonScene()` still calls `Scene.create` with name `Dungeon Crawl` and `flags[MODULE_ID].role === "dungeon-run"` only; with `{ name, flags: { scratch } }` the name and the extra flag are present beside `role`.
  - `startDungeonRun` with a `scratch` option (all collaborators stubbed as the existing tests do): `placePartyInRoom`, `scene.activate`, `unpauseIfGmLessRun` and `focusCameraOnRoom` are never called; the scene is named `zz-scratch <runId>`; the persisted state carries `scratch.runId` and `scratch.forceTrap`; rooms are built and `addLevelStairs` runs as without it. Without `scratch`, all four are called as before (the existing assertions).
  - `selectTrap` with `force`: a pool holding a made-up door-tagged trap (`placement: door`) and a site with a door returns that trap even when its level is outside the band; the same force with a corridor site and no door falls back to the normal pick; a name with no `on` row or a hash mismatch falls back; `force: null` leaves every existing assertion unchanged.
  - `dungeon-stairs`: `defaultStairsDeps()` returns an object with the same keys `useStairs` reads (`getRunState`, `getScene`, `startDungeonRun`, `setChildScene`, `placePartyNearCell`, `activateScene`, `partyMembers`, `notify`, `info`, `localize`).
- [ ] **Step 2: Run to verify it fails.** Run: `npx vitest run tests/scratch-dungeon.test.mjs` and the touched existing test files. Expected: the new cases FAIL.
- [ ] **Step 3: Implement the four seams** exactly as the Interfaces say; no other behaviour change. The four skipped steps are the single `if (!level)` block at the end of `startDungeonRun` (~735-745): add `&& !scratch` to the block's condition, leaving the rest of the function untouched.
- [ ] **Step 4: Run to verify it passes.** Same files, plus `npx vitest run tests/trap-placement.test.mjs tests/dungeon-stairs.test.mjs tests/dungeon-scene-trap.test.mjs` (whatever exists for those modules; list them with `ls tests | grep -i "stairs\|trap-lib\|trap-place\|populate"`). Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4177): scratch seams in startDungeonRun, selectTrap and the stairs deps`.

### Task 3: The leaf

**Files:**
- Create: `scripts/scratch-dungeon.mjs`
- Test: `tests/scratch-dungeon.test.mjs`

**Interfaces:**
- Consumes: `startDungeonRun`, `useStairs`, `defaultStairsDeps`, `getRunState`, `replaceRunState`, `getAllRunStates`, `abandonRun`, `withGoalResolved`, `levelChain`, `chainWithOrphans`, `loadTrapPlacementTable`, `placementFor`, `triggerOf` (all injected through `deps`, so the leaf imports none of them and no combat module); `game` read only inside the calls.
- Produces: `createScratchDungeonApi(deps): { startDungeon(opts), descendDungeon(sceneId), deleteScratchDungeon(sceneId) }`; `isScratchScene(scene): boolean` (the flag AND the prefix); `SCRATCH_PREFIX = "zz-scratch"`, `MAX_SCRATCH_LEVELS = 3`, `MAX_SCRATCH_ROOMS = 12`, `MAX_SCRATCH_DUNGEONS = 2`.

- [ ] **Step 1: Write the failing tests** (a world fixture of Collection-like `game.scenes`, `game.actors`, `game.combats` and an in-memory `dungeonRuns`):
  - Gates: every function throws for a non-GM; `startDungeon` throws for `levelCount` 4, `roomCount` 13, a third dungeon (distinct `runId`s) and a `forceTrap` with no `on` row, each before `startDungeonRun` is called.
  - `startDungeon`: calls `startDungeonRun` with a `scratch` option carrying a fresh `runId` and the `forceTrap`; never calls anything that activates a scene or starts a combat; returns `sceneId`, `runId`, `seed`, `levels`, `traps` read back from the built scene's trap tokens (name, `placement`, `trigger`, `trapDoorWallId`), and equal `combatsBefore`/`combatsAfter`; the new non-party actors that have tokens in the scene are recorded in `scratch.actorIds`, the pre-existing actors and a party character with a token there are not.
  - `descendDungeon`: refuses a non-scratch scene and a scene whose run is missing; marks `goalResolved` through `replaceRunState`, then calls `useStairs(sceneId, "down", { deps })` where `deps.activateScene` and `deps.placePartyNearCell` are no-ops and `deps.startDungeonRun` adds the parent's `scratch` (same `runId`, `forceTrap`); returns `{ sceneId, requiredRemainder, status }`; the child's actors are recorded on the child's own flag; a second descend returns the existing child and builds nothing.
  - `deleteScratchDungeon`: throws for a flag-only scene, a prefix-only scene, an unflagged real dungeon scene and an encounter scene, deleting nothing (assert every `delete` spy uncalled); for a two-level scratch chain it abandons both run entries first, deletes only the recorded actors (a missing id skipped, an actor with a token on an outside scene kept), deletes combats of the chain's scenes only, deletes scenes deepest first, and returns `{ combatsBefore, combatsAfter }`; `teardownDungeonRun` and `sweepLooseNpcActors` are never called (they are not in `deps`).
  - `isScratchScene` is true only for flag AND prefix, with the live document and the plain object shapes.
- [ ] **Step 2: Run to verify it fails.** Run: `npx vitest run tests/scratch-dungeon.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement the leaf.** The caps and the gate are checked first. `runId` is a short random id from `foundry.utils.randomID` (injectable). The actor snapshot is `new Set(game.actors.map(a => a.id))` taken before `startDungeonRun` and again before each descend; new actors with tokens in the scene (`scene.tokens`, `token.actorId`) that are not `character`/`party` are written to `scene.flags.scratch.actorIds` with `scene.setFlag`. `traps` come from tokens flagged `trapHazard` (`dungeonSlot`, `trapDoorWallId`) and the hazard actor's `placementFor`/`triggerOf`. The delete order is the Global Constraints'.
- [ ] **Step 4: Run to verify it passes.** Same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4177): scratch-dungeon builds, descends and deletes a scratch dungeon`.

### Task 4: Wire the API and the documents

**Files:**
- Modify: `scripts/module.mjs` (import beside `startCombatEntry`, ~428; the `module.api` literal, ~837), `docs/architecture.md`, `tools/generate-architecture-graph.mjs`
- Test: `tests/scratch-dungeon.test.mjs` (the static wiring cases)

- [ ] **Step 1: Write the failing tests:** `scripts/module.mjs` imports `createScratchDungeonApi` and has a `testing:` entry in the `module.api` literal built from it with the real collaborators; no top-level call of it (module-load rule: it is built inside the `ready` handler); a comment on the entry says test-only.
- [ ] **Step 2: Run to verify it fails.** Run: `npx vitest run tests/scratch-dungeon.test.mjs`. Expected: the wiring cases FAIL.
- [ ] **Step 3: Implement.** Add `testing: createScratchDungeonApi({ ...collaborators })` after `startCombat` in the literal (comment: "#4177: TEST/VERIFICATION entry point, GM only; builds scratch dungeons, touches nothing else"); the collaborators are the real exports named in Task 3's Consumes. Update `docs/architecture.md` (`update-architecture-docs`): a #4177 sentence (the leaf imports nothing; imported by `module.mjs` only; never `dungeon-combat.mjs`, #2388; the four seams) beside the #3040 / #3458 scratch entries, and add `"scripts/scratch-dungeon.mjs", // #4177` to `GROUPS` beside `scratch-rewards.mjs`. Do not edit the generated Mermaid block.
- [ ] **Step 4: Run to verify it passes**, then the guards through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run` on: `tests/scratch-dungeon.test.mjs`, the files of Task 2 Step 4, the architecture and module-load tests, and each file from `grep -ln readdirSync tests/*.test.mjs`. Expected: PASS. No edit touches `dungeon-combat.mjs`, so no source-pin run is owed.
- [ ] **Step 5: Commit** `feat(#4177): module.api.testing and the architecture notes`.

## Gate

- The tests of Task 2 Step 4 and Task 4 Step 4 pass locally; `test` is green in CI.
- `docs/architecture.md` prose and `GROUPS` name the new leaf (`update-architecture-docs`).
- **Live check (ops-verifier; it writes the live world, so it asks the owner through its own channel):** `startDungeon({ levelCount: 2, roomCount: 4, forceTrap: <a door-tagged table trap> })` returns a `zz-scratch` scene with that trap on a door slot and leaves the active scene, the party tokens and `game.combats.size` unchanged; `descendDungeon` builds level 2 without moving the party; `deleteScratchDungeon` removes both scenes and only the recorded actors, the real scene and actor counts equal their `before` values, and `deleteScratchDungeon` on the real dungeon scene throws.
- **Deployment impact:** world reload (module scripts only).
- The PR says "Refs #4177, stays open"; the ticket moves to `verification` after the live check.

## Self-review

- **Spec coverage:** design 1 (namespace, gates) is Task 4 and Task 3's gate tests; 2 (`startDungeon`, caps, return, bookkeeping) is Tasks 2-3; 3 (`forceTrap`) is Task 2's `selectTrap` seam and Task 3's pre-check; 4 (`descendDungeon`) is Task 3 with Task 2's `defaultStairsDeps`; 5 (delete) is Task 3; 6 (no settings write) is the Global Constraints; each test the spec lists has a step.
- **Plan decisions beyond the spec:** `forceTrap` rides `selectTrap`'s new `force` parameter (one place that already holds the `on`-row, hash and site checks) rather than a second pick path in `populateSlotTrap`; the child's scratch inheritance goes through `useStairs`'s existing `deps` (so `useStairs` is unchanged) at the cost of exporting `defaultStairsDeps`; the leaf receives every collaborator by injection so it imports no production module; deletion keeps an actor that has a token outside the chain.
- **Type consistency:** `scratch: { runId, forceTrap }` on the run state and `scratch: { runId, createdAt, actorIds }` on the scene flag are two different records and are named as such throughout; `force` (selectTrap) is the same `{ name, pack? }` as `forceTrap`.
- **Proportion:** four tasks, one new file; code appears only as signatures and assertions.
