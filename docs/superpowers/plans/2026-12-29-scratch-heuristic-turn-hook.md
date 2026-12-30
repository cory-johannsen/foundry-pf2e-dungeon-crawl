# Scratch Heuristic Turn Hook Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A scratch-only, GM-only verification hook `module.api.testing.playHeuristicTurn(combatId, { combatantId?, delayMs? })` that runs the production no-AI-service fallback turn once for a held scratch combatant and returns what happened, so #3531's thrall-filter check can be driven live.

**Architecture:** A new leaf `scripts/scratch-heuristic-turn.mjs` holds the guards, the action recording and the result shape; the production `playHeuristicTurn` (`scripts/combat-agent-loop.mjs` ~598) is passed in as a dependency and runs unchanged. `module.mjs` hands the leaf's API to the scratch API through the existing `extraApi` spread (the #4188/#4191 pattern), so `dungeon-combat.mjs` is untouched.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-scratch-heuristic-turn-hook-design.md` (#4284, PR #4289).

## Global Constraints

- Guards, ALL before anything is read or written (a refusal throws `holdAi: ... refusing ..., nothing run`): the active GM client only; `assertScratchHeldCombat(combat, "play a heuristic turn", { requireZz: true })` (`scripts/scratch-hazard-turn.mjs`: holdAi, not real play, scene named `zz...`); the combatant is the combat's CURRENT combatant (a `combatantId` argument, when given, must equal it); its actor id is in the scene's recorded `scratch.actorIds` (`scene.getFlag(MODULE_ID, "scratch").actorIds`) and it is not a character or a Party member; no other call in flight (module-level flag, cleared in `finally`).
- No model call and no settings: the hook never reads or writes the Agent Service URL or any setting. The production `playHeuristicTurn` is called with only `{ delayMs?, onAction }` options; its `move`, `strike` and `seek` defaults are not replaced. `delayMs` is optional, an integer clamped to 0-2000; absent means the production pace.
- Result (plain JSON): `{ ok, ran, combatant: { id, name }, before, after, actions, refused, messages, round, turn }`. `before`/`after`: `{ round, turn, position: { x, y } | null }` of the combatant's token. `actions`: `[{ type, summary, outcome }]` from `onAction`, capped at 6 (`outcome` is a short string: the result's `skipped`/`degree` or the `move` result string). `refused`: true when the #3531 thrall filter refused the Stride and ended the turn, derived from the refusal note (a chat message created during the call whose content is the `refuseThrallTurn` note: Task 1 reads its exact text) and NOT from a second call to the filter. `messages`: ids of chat messages created during the call (snapshot of `game.messages` ids before and after), so cleanup deletes only those.
- Cleanup: `deleteScratchDungeon` removes the scratch combat; the hook records nothing of its own. The hook is not reachable from real play: nothing calls it but `module.api.testing`.
- Out of scope: forcing the fallback for a real-play combatant, building the thrall fixture (#3531's setup; Task 1 only confirms it is possible). `scripts/dungeon-combat.mjs` is not edited (#2388). New `module.mjs` lines read no `game` at load (module-load test). Foundry 14 only; agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| `combat.combatant` / `combat.scene` | live documents; `scene.getFlag("pf2e-dungeon-crawl", "scratch") = { runId, createdAt, actorIds: [id] }`; `scene.name` starts `zz` | `scratch-dungeon.mjs` |
| Thrall record | `combatant.flags["pf2e-dungeon-crawl"].controlled = { controllerId, key, label, kind, ... }` read by `controlledOf`; `controllerOf(combat, combatant)` returns the live controller or null | `controlled-creature.mjs` |
| `playHeuristicTurn` | `(combat, combatant, { move, strike, seek, delayMs, onAction })`; `onAction(candidate, result)` with candidates `{ id, type: "seek"\|"stride"\|"strike", summary, cost }` | `combat-agent-loop.mjs` ~598 |
| Messages | `game.messages.contents`, each with `id`; the refusal note is posted by `endRefusedThrallTurn` through `ChatMessage.create({ content })` | `controlled-creature-turn.mjs` ~70 |
| Token position | `combatant.token.x`, `.y` (document) | read |

Fixtures use these live shapes (a combat stand-in with scene flags, token documents, a message list).

## Review Focus

- A real-play scene, a scene without `holdAi`, a non-`zz` scene, a combatant not in `scratch.actorIds`, a character or Party member, a non-current combatant, and a call in flight each refuse BEFORE any read or write (Task 2).
- A held scratch combatant plays exactly one turn through the production function with the production helpers (Task 2).
- A thrall whose Stride is refused returns `refused: true` and the note's message id (Task 2).
- No setting is read or written (a settings spy sees nothing) (Task 2).
- A throw inside the turn clears the in-flight flag (Task 2).

## File Structure

- Create `scripts/scratch-heuristic-turn.mjs`: `playHeuristicTurnForTesting`, `createHeuristicTurnApi(deps)`.
- Modify `scripts/module.mjs`: one import and one spread entry in `extraApi`.
- Modify `docs/architecture.md` and `GROUPS` (`update-architecture-docs`).
- Test: `tests/scratch-heuristic-turn.test.mjs`.

### Task 1: Confirm the thrall can be created in a scratch combat and read the refusal note (read-only)

- [ ] **Step 1:** Read how a thrall comes to exist (`controlled-creature.mjs` `controlledOf`, the writer that sets `flags[MODULE_ID].controlled`; Spectral Corruption's spectral thrall, #2965) and record on #4284 whether a scratch combatant can be made one through an existing controller flag write on its combatant (a flag write on a scratch combatant, with the controller a different scratch combatant; the verifier asks the owner before any live write). If an existing write path (a module function or a plain `combatant.setFlag`) works, name it; if it needs a new fixture hook, say so and stop: the dispatcher asks the reporter for a File request (this plan does not build the thrall fixture).
- [ ] **Step 2:** Read `refuseThrallTurn` (`controlled-creature.mjs`) and record the exact refusal note's text or a stable marker in it (a class or an `data-` attribute, or a fixed leading phrase), which `refused` is derived from. If the note has no stable marker, add one in Task 2 as a minimal edit to the note's HTML (a `data-pf2edc-thrall-refused` attribute), pinned by a test.

### Task 2: The leaf and the wiring

**Files:**
- Create: `scripts/scratch-heuristic-turn.mjs`
- Modify: `scripts/module.mjs`, `docs/architecture.md`
- Test: `tests/scratch-heuristic-turn.test.mjs`

**Interfaces:**
- Consumes: `assertScratchHeldCombat` (`scratch-hazard-turn.mjs`), `playHeuristicTurn` (`combat-agent-loop.mjs` via the core export in `dungeon-combat.mjs`, injected).
- Produces: `createHeuristicTurnApi(deps = {}): { playHeuristicTurn(combatId, opts = {}): Promise<Result> }` with `deps = { isGm, getCombat, play, messageIds, now }` (production defaults read `game`); the `testing` API gains `playHeuristicTurn`.

- [ ] **Step 1: Write the failing tests:** each guard refuses before any read or write (spies on `play`, `messageIds` and the settings object see zero calls) for: not GM, no combat, real-play scene, no `holdAi`, non-`zz` scene, `combatantId` not the current combatant, combatant not in `scratch.actorIds`, character, Party member, call in flight; a held scratch NPC plays one turn: `play` receives `(combat, combatant, { delayMs, onAction })` only, the result has the full shape, `actions` is capped at 6 and records the `onAction` candidates, `before`/`after` positions come from the token, `messages` lists only ids created during the call; a refusal note among the new messages sets `refused: true` (and a normal turn `false`) without a second call to the thrall filter (spy on `heuristicThrallOrders` sees none from the hook); `delayMs` is clamped (-5 -> 0, 99999 -> 2000, "x" -> absent); a throw from `play` rethrows and clears the in-flight flag so the next call is allowed; the hook never reads or writes a setting.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/scratch-heuristic-turn.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the leaf and, in `module.mjs`, `extraApi: { ...createForcedDecisionApi(), ...createFixtureItemApi(), ...createHeuristicTurnApi({ play: playHeuristicTurn }) }` (import `playHeuristicTurn` from where `module.mjs` already imports the combat core). Add the Task 1 Step 2 marker to the refusal note only if needed.
- [ ] **Step 4: Docs.** Run `update-architecture-docs`: `scratch-heuristic-turn.mjs` (imports `scratch-hazard-turn.mjs`; imported by `module.mjs`) in the prose and `GROUPS`; do not edit the generated graph.
- [ ] **Step 5: Run** the new test, `tests/scratch-dungeon*.test.mjs`, `tests/scratch-hazard-turn*.test.mjs`, `tests/scratch-held-turn*.test.mjs`, `tests/controlled-creature*.test.mjs`, `tests/module-load-safety.test.mjs`, `tests/combat-module-cycles.test.mjs`, the source-pin tests that read `module.mjs` (`grep -ln "readFileSync" tests/*.test.mjs` naming it) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4284): a scratch-only hook to play the heuristic fallback turn`.

## Gate

- The new test and the neighbouring scratch and controlled-creature tests pass; the source-pin tests, cycle test, module-load test and scan guards pass.
- **Architecture impact:** one new leaf (`scratch-heuristic-turn.mjs`) imported by `module.mjs`; Task 2 Step 4 updates the prose and `GROUPS`.
- **Deployment impact:** `scripts/` changes, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4284, stays open").
- **Live check (ops-verifier, scratch scope; owner OK for the one thrall flag write):** `startDungeon` and `startScratchCombat` with `holdAi`; set up the thrall per Task 1; call `module.api.testing.playHeuristicTurn(combatId)`: a plain NPC strikes and the result lists the actions; the thrall whose Stride would be self-destructive returns `refused: true` with the note's message id; delete only those ids and the scratch dungeon afterwards. This unblocks #3531's thrall-filter check.

## Self-review

- **Spec coverage:** the hook and the leaf with a one-line call-through (Architecture, Task 2); every guard before any read or write (Constraints, Task 2 tests); no model call and no settings (Constraints, tests); the return shape with the cap of 6, `refused` from the note and `messages` ids (Constraints, Task 2); pacing with a clamped `delayMs` (Constraints); cleanup via `deleteScratchDungeon` (Constraints); the thrall-setup confirmation (Task 1); tests as listed.
- **Decisions beyond the spec:** the API rides on `testing` through `extraApi` (the spec names `api.testing`); `delayMs` clamped to 0-2000; a stable marker on the refusal note is added only if Task 1 finds none; the thrall fixture remains #3531's.
- **Type consistency:** `createHeuristicTurnApi`, `playHeuristicTurn`, the result keys and the guard messages are named the same throughout.
- **Proportion:** two tasks (a read-only check, the leaf and wiring).
