# Scratch Delete Without a Viewed Scene Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `deleteScratchDungeon` no longer reports a "canvas.scene is null" error when the GM client views no scene: either the module-code source is fixed, or an already-deleted combat counts as deleted with a warning.

**Architecture:** `deleteChain` in `scripts/scratch-dungeon.mjs` records the first stack frame of each caught error, and its `attempt` helper re-checks `game.combats.has(id)` after a combat delete throws: a combat already gone is deleted and the throw goes to a new `warnings` list. A read-only live reproduction (Task 1) decides whether a module-code fix is also needed.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-scratch-delete-no-canvas-scene-design.md` (#4237, PR #4248).

## Global Constraints

- The delete result keeps its shape (`deletedScenes`, `deletedActors`, `keptActors`, `deletedCombats`, `errors`, `combatsBefore`, `combatsAfter`) and gains `warnings: string[]` (always present, usually `[]`) and `errorSources: string[]` (the first stack frame of each caught error, diagnostic only). A throw with the combat still present stays an `errors` entry.
- It never activates, views or changes a scene to avoid the error. Code that can run with no viewed scene reads `combat.scene` or `game.scenes.viewed`, never `canvas.scene` (#4152).
- Task 1 is a LIVE read-only reproduction: a scratch scope only, run by the ops-verifier, nothing written to the live world without the owner's OK (auto mode blocks live mutations without confirmation). The worker does not run it; the dispatcher routes it.
- Scratch-only, GM-only, no agent-service call, no settings write (the #4177 family). `scripts/dungeon-combat.mjs` is not edited (#2388). `module.mjs` is unchanged. Foundry 14 only; agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| `deleteScratchDungeon` result | `{ deletedScenes, deletedActors, keptActors, deletedCombats, errors, combatsBefore, combatsAfter }` (arrays of ids, `errors` strings `"combat <id>: <message>"`) | `scripts/scratch-dungeon.mjs` `deleteChain` |
| `game.combats` | a Collection (`has(id)`, `get(id)`, `size`); `listOf`/`sizeOf` helpers in the file already accept it | same file |
| Thrown error | an `Error` with `message` (and `stack`); the live message is "can't access property id, canvas.scene is null" (Firefox wording) | ops-verifier on v0.134.706, per the spec |

Fixtures: a `game.combats` stand-in with `has` and a `delete` that throws that message after removing the combat (the live behaviour), and one that throws with the combat still present.

## Review Focus

- A throw with the combat gone: no `errors` entry, the id in `deletedCombats`, one `warnings` line (Task 2).
- A throw with the combat still present stays an error and the id is not in `deletedCombats` (Task 2).
- The same recorded actors and scenes are removed either way; a later step is never skipped by the warning path (Task 2).
- `warnings` is present as `[]` on a clean delete, so callers can read it unconditionally (Task 2).

## File Structure

- Modify `scripts/scratch-dungeon.mjs` (`deleteChain`).
- Test: extend `tests/scratch-dungeon.test.mjs` / `tests/scratch-dungeon-retry-delete.test.mjs` or add `tests/scratch-dungeon-delete-no-scene.test.mjs`.

### Task 1: Reproduce live and find the throwing source (ops-verifier, read-only)

- [ ] **Step 1:** After Task 2's `errorSources` is merged (it is diagnostic and safe), the ops-verifier runs a scratch dungeon delete on a GM client with no viewed scene (switch the GM's view to none, as the spec's reproduction) and records `errorSources`: the first stack frame names Foundry core, pf2e or another module (the frame's file path names which).
- [ ] **Step 2:** Post the frame on #4237. If the frame is a `pf2e-dungeon-crawl` file, a worker fixes that read to use `combat.scene` / `game.scenes.viewed` (a new small task on the ticket, with a test that runs the hook with `canvas.scene` null); otherwise Task 2's fallback is the fix and the ticket notes the foreign source.

### Task 2: Diagnostic frame and the already-deleted fallback

**Files:**
- Modify: `scripts/scratch-dungeon.mjs`
- Test: `tests/scratch-dungeon-delete-no-scene.test.mjs`

- [ ] **Step 1: Write the failing tests** with the fixtures above: (a) combat delete throws and the combat is gone: `errors` is `[]`, the id is in `deletedCombats`, `warnings` has one line starting `combat <id>:`, scenes and recorded actors still deleted; (b) throws with the combat present: an `errors` entry, not in `deletedCombats`, no warning; (c) `errorSources` holds a one-line first frame (`stack.split("\n")[1].trim()`, empty string when absent) per caught error and never the whole stack; (d) `warnings` and `errorSources` exist as `[]` on a clean delete; (e) the scene-delete and actor-delete errors still go to `errors` (only the combat step has the already-gone rule); (f) nothing calls `scene.activate`, `scene.view` or `canvas.draw` (spies).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/scratch-dungeon-delete-no-scene.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Extend `attempt(what, fn, { gone })`: on a throw push the first stack frame to `result.errorSources`; when `gone?.()` is true record `result.warnings.push(`${what}: ${message}`)` and return true, else push to `errors` and return false. For the combat step pass `gone: () => !game.combats?.has?.(combat.id)`. Initialise both new arrays in `result`.
- [ ] **Step 4: Run** the new test, `tests/scratch-dungeon*.test.mjs`, `tests/module-load-safety.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `fix(#4237): a scratch combat already gone after a throwing delete is a warning`.

## Gate

- Task 2's tests and the scan guards pass.
- **Architecture impact:** none (no import change).
- **Deployment impact:** `scripts/` changes, so a world reload after the update; no restart.
- No `module.json` change; no closing keyword ("Refs #4237, stays open").
- **Live check (ops-verifier, scratch scope):** Task 1, then repeat the delete with no viewed scene and read `errors` (empty), `warnings` and `deletedCombats`.

## Self-review

- **Spec coverage:** first frame recorded (Task 2); live reproduction (Task 1); module-code fix if the frame is ours (Task 1 Step 2); core/pf2e/foreign fallback with `game.combats.has` re-check and warnings (Task 2); never activates a scene (test f); tests as listed.
- **Decisions beyond the spec:** the module-code fix is a follow-up task on the ticket decided by Task 1's frame, because the spec leaves the source open; `errorSources` is a separate list so `errors` strings stay as callers read them today.
- **Type consistency:** `warnings`, `errorSources`, `attempt(..., { gone })` named the same throughout.
- **Proportion:** one code task plus one live read-only task.
