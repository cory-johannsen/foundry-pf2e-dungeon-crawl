# Scratch hook to mark a hosted dungeon run completed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM-only `module.api.testing.setRunCompleted(sceneId, completed)` sets and clears `run.completed` on a scratch scene's run, so the ops-verifier can reach #4378's "run is complete" refusal line.

**Architecture:** One function inside `createScratchDungeonApi` in `scripts/scratch-dungeon.mjs`, beside `descendDungeon`, using the injected `getRunState`, `getAllRunStates` and `replaceRunState`. No new file, import or dependency; `module.mjs` already passes all three.

**Tech Stack:** Foundry VTT 14, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-scratch-run-completed-design.md` (issue #4424; refs #4424, #4378, #4306, #4284, #4417, stays open as the tracker)

## Global Constraints

- Guards (throw, nothing written, the `descendDungeon` wording): GM only (`assertGM`); the scene exists and passes `isScratchScene` (the `scratch` flag AND the `zz-scratch` name prefix); `deps.getRunState(sceneId)` is non-null ("scratch scene <id> has no run"); `completed` is a boolean (`typeof completed === "boolean"`, no coercion).
- The write is `deps.replaceRunState(sceneId, { ...state, completed })`: only that scene's entry changes; clearing writes `false` and never deletes the key; calling it twice with the same value is a no-op in effect. `replaceRunState` reads the whole `dungeonRuns` map and writes it back with no `await` between its `get` and `set` (`dungeon-runner.mjs` `persist`); the hook adds no await of its own between reading the other entries and calling it.
- After the write the hook compares every other scene's entry in `deps.getAllRunStates()` (deep, by `JSON.stringify`) with the snapshot taken just before and reports `otherRunsUntouched`.
- Result: `{ ok: true, sceneId, completed, was, otherRunsUntouched }` where `was` is the previous `!!state.completed`.
- The hook runs inside `track(runId, ...)` like `descendDungeon`, so it never interleaves with a build or delete of the same run. `isAuthorizedRequest`, `explainRequestRefusal` and `WIDENED_ACTIONS` are not edited. Foundry 14 only. Agents never bump `module.json`.
- Deployment impact: code only; the release job versions it; a Foundry reload picks it up. Architecture impact: none (no new file or import), so no `docs/architecture.md` change.

## Live data shape

| Field read | Live shape | How checked | Fixture |
|---|---|---|---|
| `dungeonRuns` (world setting) | a plain object keyed by scene id; each value a plain run object `{ hostUserId, completed, rooms, levels, scratch, ... }`; `createRun` starts `completed: false` (`dungeon-runner.mjs` ~308), the goal path sets `true` (~454); the permission code only reads truthiness | `dungeon-runner.mjs`, `dungeon-permissions.mjs` ~139, ~205 | an object keyed by scene id, with `completed` absent, `false` and `true` |
| scene | a document with `flags` and `getFlag`; `isScratchScene` needs the flag with a string `runId` plus the name prefix | `scratch-dungeon.mjs` ~53 | the `mkScene` helper of `tests/scratch-dungeon.test.mjs` |

## Review Focus

1. A scene with the flag but not the prefix, or the prefix but not the flag, refuses (Task 1).
2. A truthy non-boolean (`"true"`, `1`) refuses instead of being coerced (Task 1).
3. Other scenes' entries are byte-identical afterwards, including a real run and a run with no `completed` key (Task 1).
4. Clearing a run that completed through the real goal path works (Task 1).
5. After `true`, a widened action is refused with `runComplete`; after `false` it is allowed again (Task 1).

---

## File Structure

- Modify `scripts/scratch-dungeon.mjs`: add `setRunCompleted` beside `descendDungeon` (~237) and include it in the returned object (~497).
- Modify `tests/scratch-dungeon.test.mjs`: a `describe("setRunCompleted (#4424)")` block.

---

### Task 1: `setRunCompleted`

**Files:** Modify `scripts/scratch-dungeon.mjs`, `tests/scratch-dungeon.test.mjs`.

**Interfaces:**
- Consumes: `deps.getRunState(sceneId)`, `deps.getAllRunStates()`, `deps.replaceRunState(sceneId, state)`, `isScratchScene`, `assertGM`, `track` (all already in the file); `explainRequestRefusal` and `isAuthorizedRequest` from `dungeon-permissions.mjs` in the test only.
- Produces: `async function setRunCompleted(sceneId, completed)` returning `{ ok, sceneId, completed, was, otherRunsUntouched }`, added to the object `createScratchDungeonApi` returns, so `module.api.testing.setRunCompleted` exists with no change to `module.mjs`.

- [ ] **Step 1: Write the failing tests** with the file's own world helpers (`freshWorld`, `mkScene`, a `runs` object behind `getRunState`/`getAllRunStates`/`replaceRunState`): (a) one refusal test each, asserting `replaceRunState` was never called: not GM, unknown scene id, a real scene (no flag), the flag without the `zz-scratch` prefix, the prefix without the flag, a scratch scene with no run, `completed` of `"true"`, `1`, `undefined` and `null`; (b) `true` on a run with no `completed` key writes `{ ...state, completed: true }` once and returns `was: false`; `false` afterwards writes `completed: false` (the key stays) and returns `was: true`; a second `false` returns `was: false` and leaves the entry equal; (c) with two other runs in the map (one with `completed: true`, one without the key) both are deep-equal before and after and `otherRunsUntouched` is true; when the fake `replaceRunState` also clobbers another entry, `otherRunsUntouched` is false; (d) after `true`, `explainRequestRefusal("roomFeatureInteract", ownerUser, run, members)` is `"runComplete"` and `isAuthorizedRequest` refuses; after `false` both allow (fixtures as in `tests/dungeon-permissions.test.mjs`); (e) it runs inside `track`: a second call made while the first is awaiting `replaceRunState` starts after it (assert call order).
- [ ] **Step 2: Run** `npx vitest run tests/scratch-dungeon.test.mjs`. Expected: FAIL (`setRunCompleted` is not a function).
- [ ] **Step 3: Implement** `setRunCompleted` after the `descendDungeon` pattern and add it to the returned object.
- [ ] **Step 4: Run** `tests/scratch-dungeon.test.mjs tests/scratch-dungeon-guard.test.mjs tests/scratch-dungeon-seams.test.mjs tests/scratch-dungeon-delete-no-scene.test.mjs tests/scratch-dungeon-retry-delete.test.mjs tests/dungeon-permissions.test.mjs`, plus the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4424): scratch setRunCompleted`.

## Gate

- Targeted tests as in Task 1 Step 4.
- Live check by the ops-verifier: on a hosted scratch dungeon call `setRunCompleted(sceneId, true)`; a second client's click on a trap, stairs or room-feature prop shows the "run is complete" line (#4378); `setRunCompleted(sceneId, false)` makes the same scene usable again; the other runs in the world are unchanged (the result's `otherRunsUntouched`). Live world writes only under the zz scratch scope.
- Deployment impact: code only. Architecture impact: none.

## Self-review

- Spec coverage: guards and write (Task 1 constraints and tests a-b), the race report (c), acceptance (the gate and test d), architecture none.
- Addition: the hook runs under `track(runId, ...)` so it never interleaves with a build or delete of the same run, as `descendDungeon` does.
- Types: the result shape is `{ ok, sceneId, completed, was, otherRunsUntouched }` in the constraints, the interface and the tests.
- Proportion: one function and one test block; nothing else to decide.
