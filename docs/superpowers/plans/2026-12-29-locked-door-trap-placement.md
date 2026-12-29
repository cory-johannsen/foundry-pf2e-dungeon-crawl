# Locked-Door Trap Placement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Poisoned Lock and Slashing Rune (`lockedDoor` traps) can be placed: a room's trap is placed after all of its exit gates exist, not at its own build.

**Architecture:** The trap block at the end of `buildPopulateAndUnlockGraphNode` (`scripts/dungeon-scene.mjs`) moves into an exported `placeRoomTrap(scene, state, room, { rank, col })` with the same conditions and the same `populateSlotTrap` call. A new pure leaf `scripts/trap-placement-order.mjs` says which rooms are ready (every non-hidden child built). At the end of every room build `buildPopulateAndUnlockGraphNode` runs `placeRoomTrap` for the room itself (when it is ready: leaves and rebuilds) and for each parent of the room that has just become ready. `hasTrapInRoom` keeps it idempotent, so reseed, retry and the `safe_rest` ensure-built loop need no change.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-locked-door-trap-placement-design.md` (#4193, PR #4215).

## Global Constraints

- `placeRoomTrap` has exactly today's conditions: `scene.tokens` present, room kind not `safe_entry`/`safe_rest`, not the goal, no `combatEncounterMissing`, no trap yet (`hasTrapInRoom`), and `trapRollSucceeds(state.seed, room.id)` or `scratchForceWantsRoom(scene, roomSiteOf)`. Same `populateSlotTrap` arguments, `site: roomSiteOf()` built at placement time (so `doorWallsOf(scene.walls)` sees the gates).
- "Ready" = every id in `state.edges[roomId]` (non-hidden children) has `isSlotBuilt(scene, childId)`; a room with no children is ready at its own build; hidden edges (`state.hiddenEdges`) are not waited for (their rooms are built on demand, so waiting would never finish).
- A merge room (several parents) is judged per parent: each parent counts its own children.
- `trapRollSucceeds` seeds, `roomRect`, the cell choice (`trapCellFor`) and `roomSiteOf` are unchanged. Rooms and enemies are unchanged. A given seed may now produce a different trap in a room (flagged in the spec); non-door traps keep their rules and the one-trap-per-room limit.
- The placed lockedDoor trap is linked with `trapDoorWallId` (#4140) to the real gate wall. The #4177 scratch `forceTrap` "first room that fits" now means the first room in graph order with a locked gate, and returns `forced: true` for a lockedDoor trap.
- A failure in `placeRoomTrap` is caught and logged (`console.error` with #4193), never failing the room build. Already-built dungeons keep their traps. `scripts/dungeon-combat.mjs` is not edited (#2388). Foundry 14 only; agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| `state.edges`, `state.hiddenEdges` | plain objects: `roomId -> [childId]` | `buildPopulateAndUnlockGraphNode` callers (`dungeon-app.mjs`, `buildScratchScene`) |
| `state.layoutPositionByRoomId` | `roomId -> { rank, col }`; `roomRect(state.seed, room.id, rank, col)` | `dungeon-scene.mjs` |
| Gate walls | scene wall documents with `ds` (door state, `CONST.WALL_DOOR_STATES`), flags `dungeonDoorFromRoomId` / `dungeonDoorToRoomId`; created at the CHILD's build on the parent's exit border; locked = `ds: LOCKED` | `buildPopulateAndUnlockGraphNode`, `unlockDoorsFromRoom` |
| `site.lockedDoorCells` / `doorCells` | from `buildRoomSite({ rect, doorWalls, occupied, gridSize })`; each door cell carries its wall id | `trap-placement.mjs` |
| `isSlotBuilt(scene, roomId)` | true once the room's build wrote its slot flag | `dungeon-scene.mjs` |

Task 2's fixtures use real wall documents with `ds` and ids (the `tests/dungeon-scene-trap-placement.test.mjs` harness).

## Review Focus

- `placeRoomTrap` runs once per room: a re-fired build, a reseed and the safe_rest ensure-built loop never place a second trap (Task 2).
- A merge room is placed after the last child of EACH of its parents is built, not twice and not too early (Task 1, 2).
- A room whose last child failed to build gets no trap and nothing crashes (Task 2).
- A leaf room (goal, dead end) places at its own build as today (Task 2).
- The scratch `forceTrap` of Poisoned Lock lands on the first room with a locked gate and reports `forced: true` (Task 2).

## File Structure

- Create `scripts/trap-placement-order.mjs`: pure `childIdsOf`, `parentIdsOf`, `readyRoomIds`.
- Modify `scripts/dungeon-scene.mjs`: `placeRoomTrap`, the end of `buildPopulateAndUnlockGraphNode`.
- Modify `docs/architecture.md` and `GROUPS` (skill `update-architecture-docs`).
- Tests: `tests/trap-placement-order.test.mjs`, `tests/dungeon-scene-locked-door-trap.test.mjs`; update ratchet tests that pin per-seed traps.

### Task 1: The readiness leaf and the hook point

**Files:**
- Create: `scripts/trap-placement-order.mjs`
- Test: `tests/trap-placement-order.test.mjs`

**Interfaces:**
- Produces: `childIdsOf(state, roomId): string[]` (`state.edges[roomId] ?? []`); `parentIdsOf(state, roomId): string[]` (rooms whose `edges` list `roomId`, graph order, de-duplicated); `readyRoomIds(state, builtRoomId, isBuilt): string[]` = the room itself (when ready) followed by each parent that is ready, where ready means every `childIdsOf` id satisfies `isBuilt(id)` and the room itself `isBuilt`.

- [ ] **Step 1: Confirm the hook point (read-only).** In `scripts/dungeon-app.mjs` `startDungeonRun` and `dungeon-reseed.mjs`, confirm that every room is built through `buildPopulateAndUnlockGraphNode` and that a child's build creates its gate on the parent's exit border before the function returns. Write the confirmation (and whether hidden-edge rooms are built eagerly) in the PR description. If a path builds gates elsewhere, add that path to Task 2's hook list.
- [ ] **Step 2: Write the failing tests:** a chain A→B→C: building C makes C then B ready (B's only child is built), A only once B is built; a fork A→{B,C}: A is ready only after both; a merge D with parents B and C: building D gives B and C each ready only if their other children are built; a leaf is ready at its own build; a hidden child is not waited for; an unbuilt room is never listed; no duplicates; unknown ids give `[]`.
- [ ] **Step 3: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/trap-placement-order.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** the leaf (no imports). Run the test again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4193): trap placement readiness leaf`.

### Task 2: `placeRoomTrap` and the deferred call

**Files:**
- Modify: `scripts/dungeon-scene.mjs` (the trap block near line 2437-2476; new export `placeRoomTrap`)
- Test: `tests/dungeon-scene-locked-door-trap.test.mjs`; update `tests/dungeon-scene-trap-placement.test.mjs` and any per-seed ratchet

**Interfaces:**
- Consumes: `readyRoomIds` from Task 1.
- Produces: `placeRoomTrap(scene, state, room, { rank, col }): Promise<boolean>` (true when a trap was placed).

- [ ] **Step 1: Write the failing tests** (harness of `tests/dungeon-scene-trap-placement.test.mjs` with real wall documents):
  - `a parent's trap is placed once, only after its last child's build`: build parent then child; before the child's build `placeRoomTrap` ran 0 times for the parent, after it once; a second call is a no-op.
  - `a leaf room places at its own build`.
  - `a merge room: each parent places after its own last child`.
  - `lockedDoorCells is non-empty once a child's gate exists, and Poisoned Lock / Slashing Rune are offered` (assert through `selectTrap` with the real site) and the placed trap's `trapDoorWallId` equals the gate wall id.
  - `non-door traps keep one-trap-per-room and the same conditions` (safe rooms, goal, encounter missing, failed roll).
  - `the scratch forceTrap of a lockedDoor trap lands on the first room with a locked gate` and `scratchForceWantsRoom` is called at placement time.
  - `a child whose build throws: the parent gets no trap, the build error path is unchanged`; `a throwing placeRoomTrap is caught and logged, the room build still resolves`.
  - `reseed: rebuilding a node re-runs the readiness check and places nothing twice`.

- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/dungeon-scene-locked-door-trap.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Implement.** Extract the existing block (from `const roomSiteOf` through the `populateSlotTrap` call) into `export async function placeRoomTrap(scene, state, room, { rank, col })`: `rect = roomRect(state.seed, room.id, rank ?? state.layoutPositionByRoomId[room.id].rank, ...)`, unchanged conditions, returns true when it called `populateSlotTrap`. At the end of `buildPopulateAndUnlockGraphNode` replace the block with a loop over `readyRoomIds(state, room.id, (id) => isSlotBuilt(scene, id))`, calling `placeRoomTrap(scene, state, state.rooms[id] ?? room, positionOf(id))` in a `try/catch` that logs `#4193`. The current room object is used for its own id (`state.rooms` may lack fake-scene rooms in tests).

- [ ] **Step 4: Update pinned expectations.** Run the ratchets that pin per-seed traps (`grep -ln "trapRollSucceeds\|selectTrap\|lockedDoor" tests/*.test.mjs`); update expected traps only where the new site (now with `lockedDoorCells`) changes the pick, and say which seeds changed in the PR description.

- [ ] **Step 5: Docs.** Run `update-architecture-docs`: one sentence for `trap-placement-order.mjs` (no imports; imported by `dungeon-scene.mjs`) and its `GROUPS` entry. Do not edit the generated graph or `docs/dungeon-combat-clusters.md`.

- [ ] **Step 6: Run** the new tests, `tests/dungeon-scene-trap-placement.test.mjs`, `tests/trap-placement*.test.mjs`, `tests/dungeon-reseed*.test.mjs`, `tests/scratch-trap-force.test.mjs`, `tests/scratch-force-trap-*.test.mjs`, `tests/scratch-dungeon*.test.mjs`, every test that `readFileSync`s `dungeon-scene.mjs` (`grep -ln "dungeon-scene" tests/*.test.mjs`), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through the same `flock` command. Expected: PASS.

- [ ] **Step 7: Commit** `fix(#4193): place a room's trap after its exit gates exist`.

## Gate

- All the test files above pass, the source-pin tests of `dungeon-scene.mjs` pass, and the scan guards and the cycle test pass.
- **Architecture impact:** one new pure leaf imported by `dungeon-scene.mjs`; Task 2 Step 5 updates the prose and `GROUPS`, and the `update-architecture-docs` check keeps them in step.
- **Deployment impact:** `scripts/` change, so a world reload after the update; no restart. Dungeons already built keep their traps.
- No `module.json` change and no closing keyword (a bug ticket: "Refs #4193, stays open" so it goes to `verification`).
- **Live check (the ops-verifier's, owner confirmation):** `forceTrap` of Poisoned Lock on a real scratch build (#4177 `startDungeon`) returns `forced: true`, and `traps` shows `trapDoorWallId` set; Slashing Rune likewise.

## Self-review

- **Spec coverage:** `placeRoomTrap` with unchanged conditions (Task 2); last-child deferral, leaf at own build, merge per parent (Task 1, 2); `trapDoorWallId` link (Task 2 test); scratch force semantics (Task 2); reseed (Task 2 test, covered by the shared build path); flagged seed change and ratchets (Task 2 Step 4); acceptance (Gate).
- **Decisions beyond the spec:** `placeRoomTrap` takes `{ rank, col }` (not a rect) because `levelOffsetBias` needs the rank; hidden children are not waited for; the readiness check also runs for the room itself at the end of its own build, which covers leaves and rebuilds; a room whose child never builds simply gets no trap (a trap is optional).
- **Type consistency:** `placeRoomTrap`, `readyRoomIds`, `childIdsOf`, `parentIdsOf` are named the same in both tasks.
- **Proportion:** two tasks (readiness, deferred placement).
