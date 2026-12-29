# Combat End Deletes Module Actors Only Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Combat end and the run sweeps delete only actors the module created (in its "Dungeon Crawl" actor folder, never a `character`), and a finished combat advances the run only when it belongs to the run's current room.

**Architecture:** A pure predicate `isModuleOwnedActor(actor, folder)` plus a call-time glue `isModuleCreatedActor(actor)` in `scripts/module-actor-folder.mjs` (the #1650 folder test, with `shouldSweepActor`'s `character` rule). `resolveCombatInner` and `sweepLooseNpcActors` filter their actor-id lists through it (tokens are still removed). A pure `combatIsRunsCurrentRoom(dungeonSlot, runState)` in `dungeon-runner.mjs` guards `onCombatAutoResolved` in `module.mjs`.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-combat-end-delete-module-actors-only-design.md` (#4194, PR #4222).

## Global Constraints

- Deleted at combat end or sweep: an actor whose `folder` is the module actor folder (`findActorFolder`: flag `actorFolder` true or name "Dungeon Crawl") and whose `type` is not `character`. Everything else non-party keeps its actor; its token is still removed (combat-end) as today. Party members stay protected.
- `resolveCombatInner`: filter all three actor-delete lists: `dedupedLootedOriginalActorIds`, `allNpcActorIds` and `coverActorIds`. The defeated-hostile loot conversion, XP, loot payout, minion and hazard handling and `combat.delete()` order are unchanged; a defeated non-folder hostile is still converted to a corpse where it is today, only its original actor is kept.
- An unlinked token's `combatant.actor.id` / `token.actor.id` is the BASE world actor id; the predicate is evaluated on the base actor from `game.actors.get(id)` (a missing actor is skipped).
- `sweepLooseNpcActors(scene, opts)` returns `{ deleted, kept }` counts instead of a bare number; every caller (`grep -n sweepLooseNpcActors scripts/*.mjs`) is updated and none compares the old number except to log it.
- `onCombatAutoResolved(result)` calls `resolveCurrentRoom` only when `result.dungeonSlot` equals the run's `currentRoomId` (`getRunState(result.scene.id)`). A mismatch, or no run state, does not mark the room resolved, award trap XP, advance the clock or rest the party. The completion heal stays party-only and fires only on a real completion.
- `scripts/dungeon-combat.mjs` is not edited (#2388). `combat-base-reactions.mjs` has source-pin tests: keep pinned lines verbatim and run them after the edit. New `module.mjs` lines obey the module-load test (no `game` read at load). Foundry 14 only; agents never bump `module.json`. Fixtures use made-up names.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Actor folder | `actor.folder` is a Folder document (`.id`); the module folder carries `flags[MODULE_ID].actorFolder === true`, name "Dungeon Crawl" | `module-actor-folder.mjs` |
| Combatant actor id | an unlinked token's `combatant.actor.id` is the base world actor id; `combatant.token.actorLink` false | spec, `resolveCombatInner` |
| Spawned actors | every module-spawned actor goes through `withActorFolder`; the loot corpse actor too (`withActorFolder({ ..., type: "loot" })`) | `resolveCombatInner`, `module-actor-folder-sites.test.mjs` |
| Run state | `getRunState(sceneId)` returns `{ currentRoomId, rooms, ... }` or null; the combat flag `dungeonSlot` is a room id (`dungeon-scene.mjs` sets `dungeonSlot: roomId`) | `dungeon-runner.mjs` |
| Resolve result | `{ outcome, dungeonSlot, scene }` (`combat-ability-reactions.mjs` ~212) | source |

Fixtures carry the live shape (an `actor.folder` object, an unlinked token whose `actor.id` is the base actor) alongside plain ones.

## Review Focus

- A real world NPC outside the folder in a module combat keeps its actor and loses its token; a `character` is kept; a spawned monster is still deleted (Task 2).
- A mixed combat deletes only the folder actors; a defeated non-folder hostile still becomes a corpse but its original actor survives (Task 2).
- The sweep keeps non-folder actors and reports the counts; Abandon and completion still clean spawned actors (Task 2).
- A combat on a run scene belonging to another room does not advance, rest or award; a matching one does; no run state does nothing (Task 3).
- The scratch harness: every actor its tests create through spawn goes through `withActorFolder`; any that do not are fixed in the test, not in production (Task 1 Step 3).

## File Structure

- Modify `scripts/module-actor-folder.mjs`: `isModuleOwnedActor`, `isModuleCreatedActor`.
- Modify `scripts/combat-base-reactions.mjs` (`resolveCombatInner`, around lines 160-297), `scripts/dungeon-scene.mjs` (`sweepLooseNpcActors` and its callers).
- Modify `scripts/dungeon-runner.mjs`: `combatIsRunsCurrentRoom`; `scripts/module.mjs`: `onCombatAutoResolved`.
- Tests: `tests/module-actor-folder-owned.test.mjs`, `tests/combat-end-actor-deletion.test.mjs`, `tests/combat-end-run-advance.test.mjs`; update affected existing tests.

### Task 1: The predicate and a read-only survey

**Files:**
- Modify: `scripts/module-actor-folder.mjs`
- Test: `tests/module-actor-folder-owned.test.mjs`

**Interfaces:**
- Produces: `isModuleOwnedActor(actor, folder): boolean` (true only when `folder` is given, `actor.folder?.id === folder.id` and `actor.type !== "character"`); `isModuleCreatedActor(actor): boolean` (finds the folder from `game.folders` at call time, never throws, false on any failure).

- [ ] **Step 1: Write the failing tests:** a folder NPC is owned; a `character` in the folder is not; an NPC in another folder or none is not; `folder` null gives false; a loot actor in the folder is owned; `isModuleCreatedActor` finds the folder by flag or by name (the two ways `findActorFolder` does) and returns false when `game.folders` throws.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/module-actor-folder-owned.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** both functions (reuse `findActorFolder`, export it if needed). Then survey, read-only: list every place tests or scratch code create an actor for a module combat (`grep -ln "startCombat\|spawnCreatures\|createDocuments" tests/scratch-*.test.mjs tests/combat-*.test.mjs`) and write in the PR description which go through `withActorFolder`; fix a test fixture that does not (production is not changed for it).
- [ ] **Step 4: Run** the test, `tests/module-actor-folder.test.mjs`, `tests/module-actor-folder-sites.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4194): module-owned actor predicate`.

### Task 2: Combat-end deletion and the sweep

**Files:**
- Modify: `scripts/combat-base-reactions.mjs`, `scripts/dungeon-scene.mjs`
- Test: `tests/combat-end-actor-deletion.test.mjs`

**Interfaces:**
- Consumes: `isModuleCreatedActor` (Task 1).
- Produces: `sweepLooseNpcActors(scene, { deleteTokens })` resolving `{ deleted: number, kept: number }`.

- [ ] **Step 1: Write the failing tests** (harness of `tests/scratch-combat-end.test.mjs` and the `resolveCombat` tests; stub `Actor.deleteDocuments`, `scene.deleteEmbeddedDocuments`):
  - `a world NPC outside the folder is kept and its token removed`; `a character is kept`; `a folder NPC is deleted`; `a mixed combat deletes only the folder actors`; `a party member is untouched`.
  - `a defeated non-folder hostile: the corpse is still created, the original actor is not deleted`; `a defeated folder hostile: converted and its original deleted as today`; `an empty-loot defeated folder hostile is deleted, a non-folder one kept`.
  - `an unlinked token whose base actor is a world NPC: the base actor survives`.
  - `cover actors in the folder are deleted, outside it are kept`.
  - `sweepLooseNpcActors keeps non-folder and character actors, deletes folder ones, returns { deleted, kept }`, with `deleteTokens: false` unchanged.
  - `teardown, completion and deleteScene callers still clean spawned actors` (existing tests stay green; update only the return-shape assertions).

- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/combat-end-actor-deletion.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Implement.** In `resolveCombatInner` add a small local `ownedIds(ids)` that maps ids to `game.actors.get(id)` and keeps those passing `isModuleCreatedActor`; apply it to the three delete lists right before their `Actor.deleteDocuments` calls (leave the token lists and the loot conversion alone). In `sweepLooseNpcActors` apply the same filter to `npcActorIds` and return the counts; update its callers to read `.deleted` where they logged the number.

- [ ] **Step 4: Run** the new test, `tests/scratch-combat-end.test.mjs`, every test that `readFileSync`s `combat-base-reactions.mjs` or `dungeon-scene.mjs` (`grep -ln "combat-base-reactions\|dungeon-scene" tests/*.test.mjs`), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), through the same `flock` command. Expected: PASS.

- [ ] **Step 5: Commit** `fix(#4194): combat end and the sweep delete module-created actors only`.

### Task 3: Advance the run only for the current room

**Files:**
- Modify: `scripts/dungeon-runner.mjs`, `scripts/module.mjs`
- Test: `tests/combat-end-run-advance.test.mjs`

**Interfaces:**
- Produces: `combatIsRunsCurrentRoom(dungeonSlot, runState): boolean` (true when `dungeonSlot` is non-null, `runState` exists and `String(runState.currentRoomId) === String(dungeonSlot)`).

- [ ] **Step 1: Write the failing tests:** the pure function (match, mismatch, null slot, null run state, numeric vs string ids); `onCombatAutoResolved` is module-private, so the wiring test is a source-pin that the function calls `combatIsRunsCurrentRoom(result.dungeonSlot, getRunState(result.scene?.id))` before `resolveCurrentRoom`, plus a behavioural test through the exported seam if one exists (extract the guarded body as `resolveRoomIfCurrent(result, deps)` exported from `dungeon-runner.mjs` with injected `getRunState` and `resolveCurrentRoom`, and test that): a mismatch calls neither `resolveCurrentRoom` nor anything else; a match calls it once with `(outcome === "victory", { scene })`.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/combat-end-run-advance.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the predicate and `resolveRoomIfCurrent`; `onCombatAutoResolved` becomes `await resolveRoomIfCurrent(result, { getRunState, resolveCurrentRoom })` (one line in `module.mjs`).
- [ ] **Step 4: Run** the new test, `tests/module-load-safety.test.mjs`, `tests/dungeon-runner*.test.mjs`, `tests/scratch-dungeon*.test.mjs` and the whole-`scripts/` scan guards, same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `fix(#4194): a combat advances the run only for the current room`.

## Gate

- All the test files above pass; the source-pin tests of the edited files, the cycle test and the scan guards pass.
- **Architecture impact:** none expected (no new file, no new import edge: `combat-base-reactions.mjs` and `dungeon-scene.mjs` already import `module-actor-folder.mjs`; confirm with `grep`); if one is added, run `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` change, so a world reload after the update; no restart.
- No `module.json` change; "Refs #4194, stays open" (a bug: it goes to `verification`).
- **Live check (the ops-verifier's, owner confirmation):** in a scratch combat (#4177 route, `noRewards`) add a world NPC outside the folder and a scratch character; end the combat; both actors survive, the folder-spawned creature is gone; a scratch combat on a real run scene (flag `dungeonSlot` of another room) leaves the run's room, clock and party unchanged.

## Self-review

- **Spec coverage:** folder-and-not-character deletion (Tasks 1, 2); sweep with counts (Task 2); run advance guard (Task 3); not changed: party, corpses, minions, hazards (constraints); scratch harness check (Task 1 Step 3); tests list (Tasks 1-3).
- **Decisions beyond the spec:** the filter covers the looted-original and cover lists too (all three delete sites), not only the one the spec names; `sweepLooseNpcActors` returns `{ deleted, kept }`; the guarded advance is extracted as `resolveRoomIfCurrent` so it is testable without importing `module.mjs`.
- **Type consistency:** `isModuleOwnedActor`, `isModuleCreatedActor`, `combatIsRunsCurrentRoom`, `resolveRoomIfCurrent` and `{ deleted, kept }` are named the same in every task.
- **Proportion:** three tasks (predicate, deletion, advance).
