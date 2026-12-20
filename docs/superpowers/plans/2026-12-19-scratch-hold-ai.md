# Holding AI Turns on Scratch Combats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A scene flag `holdAi` stops AI-controlled turns from deciding by themselves, so a verifier reads `getPendingAgentTurn` and applies a chosen candidate with `applyAgentDecision`; clearing the flag resumes the current held turn.

**Architecture:** A new module `scripts/scratch-hold-ai.mjs` holds the flag name, `aiTurnsHeld(combat)`, `markHoldAi(scene)`, the once-per-combat GM whisper and the resume handler (with its `resume` step injected, so the module imports nothing from `dungeon-combat.mjs`). `armAgentTimeout` and `runAgentDecisionLoop` in `scripts/dungeon-combat.mjs` each get a one-line guard at the top (call sites only, #2388). `scripts/module.mjs` registers the `updateScene` hook and supplies the `resume` step. `startCombatEntry` (`scripts/start-combat-entry.mjs`) applies `opts.holdAi`. #3076's `noRewards` flag is separate and unchanged.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-scratch-hold-ai-design.md` (#3082; companion to #3076, plan `docs/superpowers/plans/2026-12-19-scratch-scene-no-rewards.md`)

## Global Constraints

- Flag: `scene.flags["pf2e-dungeon-crawl"].holdAi === true`, read from the combat's own scene (`combat.scene`). It stands alone: honoured on any scene the GM sets it on by hand, no `noRewards` needed. The module never sets it by itself. **Decision (dispatcher, same ruling as #3076): the setter (`markHoldAi`, used by `opts.holdAi`) THROWS on a real-play scene (`isRealPlayScene` from `scripts/scratch-rewards.mjs`) before any combat is created, and flags nothing; it does not warn-and-start.** `noRewards` and `holdAi` stay independent: each works alone and together; neither implies the other.
- Gates: `aiTurnsHeld(combat)` true makes `armAgentTimeout` and `runAgentDecisionLoop` return immediately without acting. Every other `armAgentTimeout` call site (soul-confirm, post-action paths at `dungeon-combat.mjs` ~4735, ~13903, ~16553, ~16755) is covered because they all call the gated function; do not edit them.
- Held means AI combatants' own turns only. AI reactions and automatic rolls are untouched. An AI-controlled party character is held like an NPC. A non-AI combatant's turn is untouched.
- The held turn's agent phase is recorded as `held`: add `"held"` to `AGENT_PHASES` (`scripts/combat-primitives.mjs` ~368) and call `noteAgentPhase(combat, combatant.id, "held")` where the gate fires in `runAgentDecisionLoop` (and nowhere in `armAgentTimeout`, which must not write state).
- GM whisper once per combat, exact text: `AI turns are held on this scene (holdAi): read the candidates with getPendingAgentTurn and choose one with applyAgentDecision; clear the holdAi flag to let the AI resume.` The once-flag is a Combat flag `holdAiNoted: true`.
- Clearing: an `updateScene` whose changes remove or set `holdAi` falsy, with a combat on that scene whose current combatant is AI-controlled (`agentControlled`), not defeated, not a minion, restarts that turn once through the same two calls the turn start makes (`noteAgentPhase(...,"setup")`, `armAgentTimeout`, `runAgentDecisionLoop`, `dungeon-combat.mjs` ~7086-7089). A scene update that keeps the hold (flag still true, or unrelated flags) does nothing. Active GM client only.
- Both flags settable through `module.api.startCombat` opts (`opts.holdAi`, `opts.noRewards`); the entry strips both before forwarding. No new API. Strings in `lang/en.json` (`PF2EDC.Dungeon.HoldAiNote`). No `module.json` version edits; targeted tests only.

## Ordering

#3076's plan also edits `scripts/start-combat-entry.mjs` (Task 3 there). Implement #3082 after #3076 has merged; if it has not, apply the `holdAi` branch alone and keep the two option handlers independent (one `if` each) so the merge is trivial. `scripts/scratch-rewards.mjs` (merged) is imported by `scratch-hold-ai.mjs` for `isRealPlayScene` only; the marker/refusal list is reused, not copied.

## Live data shape (per field)

| Field | Live shape | Plain-object shape | How checked |
|---|---|---|---|
| scene flags | `scene.flags["pf2e-dungeon-crawl"]`; `scene.getFlag(MODULE_ID, "holdAi")` is `undefined` when unset | `{ id, flags, getFlag }` | read-only REST query of a scratch scene, pasted on #3082 (Task 1 Step 1) |
| `updateScene` changes | `changes.flags["pf2e-dungeon-crawl"].holdAi` is `false`/`true`, or the key `"-=holdAi"` is `null` when unset (Foundry delete notation) | same | the existing `updateScene` handlers in `scripts/module.mjs` / Foundry 14 flag update shape; Task 3 tests both |
| combatant | `combat.combatant` the current combatant; `getFlag(MODULE_ID, "agentControlled")`; `isDefeated` | same | the turn-start block `dungeon-combat.mjs` ~7050-7090 |
| combat scene | `combat.scene` a Scene, or null | `{...}` | `resolveCombatInner` |

## Review Focus

- An unflagged scene behaves exactly as today (timer armed, loop started). Task 2.
- After the verifier applies one candidate, no re-armed timer or loop acts; the next candidate list is still real. Task 2.
- Clearing the flag restarts the current held AI turn exactly once; a write keeping the hold does not; a held non-AI turn is untouched. Task 3.
- The whisper posts once per combat even across several held turns. Task 2.
- A combat on no scene (`combat.scene` null) does not throw and is not held. Task 1.

---

### Task 1: The pure module and the gates

**Files:**
- Create: `scripts/scratch-hold-ai.mjs`
- Modify: `scripts/dungeon-combat.mjs` (one guard line at the top of `armAgentTimeout` ~2491 and of `runAgentDecisionLoop` ~2582, plus the import)
- Modify: `scripts/combat-primitives.mjs` (`AGENT_PHASES` gains `"held"`)
- Test: `tests/scratch-hold-ai.test.mjs` (create)

**Interfaces:**
- Produces: `HOLD_AI_FLAG = "holdAi"`; `aiTurnsHeld(combat): boolean` (true only for `combat.scene.getFlag(MODULE_ID, "holdAi") === true` or `scene.flags[MODULE_ID].holdAi === true`; never throws, false for a null scene); `async markHoldAi(scene): Promise<void>` (`scene.setFlag(MODULE_ID, "holdAi", true)`; throws, flagging nothing, for no scene or a real-play scene); `async noteHeldOnce(combat, { whisper }): Promise<boolean>` (posts the whisper once, using the `holdAiNoted` Combat flag; true when it posted).
- `armAgentTimeout` guard: `if (aiTurnsHeld(combat)) return;` before anything else. `runAgentDecisionLoop` guard (one line, the logic lives in the module as `holdAgentTurn`): `if (await holdAgentTurn(combat, combatant, { noteAgentPhase, whisper: whisperGmContent })) return;` before the service-URL read.

- [x] **Step 1 (read-only live gate):** query one scratch scene's flags read-only and paste on #3082.
- [x] **Step 2: Write the failing tests:** `aiTurnsHeld` over `getFlag`-style and `flags`-only scenes; false for `"true"`, unset and a null scene; `markHoldAi` calls `setFlag` once; `noteHeldOnce` posts once then never again for the same combat, and again for another combat; with the gates: `armAgentTimeout` on a held combat resolves immediately (fake timers: no `setTimeout` scheduled) and never calls the heuristic; `runAgentDecisionLoop` on a held combat calls neither `fetchDecision` nor `getPending`, records phase `held` and whispers once; on an unflagged combat both behave as today (the existing agent-loop tests pass unchanged).
- [x] **Step 3: Run to verify failure:** `npx vitest run tests/scratch-hold-ai.test.mjs`. **Step 4: Implement.**
- [x] **Step 5: Run** the new file plus the existing agent loop and timeout tests (`ls tests | grep -i "agent-timeout|agent-loop|agent-decision"`), `tests/combat-module-cycles.test.mjs tests/dungeon-combat-reexports.test.mjs`, PASS. **Commit** `feat(#3082): holdAi scene flag stops AI turns from deciding`.

### Task 2: A verifier can step a held turn

**Files:**
- Test: `tests/scratch-hold-ai-flow.test.mjs` (create); no production change expected.

- [x] **Step 1: Write the tests** with the real `getPendingAgentTurn` and `applyAgentDecision` over a live-shaped AI combatant (`agentControlled` flag, candidates from a stubbed builder): on a held combat the turn start (the block at ~7084) arms nothing and starts no loop; `getPendingAgentTurn` returns the real candidate list; `applyAgentDecision(combatId, combatantId, candidateId)` applies the chosen candidate and, because every re-arm site is gated, the post-action `armAgentTimeout` and loop stay silent (spies not called); a second `applyAgentDecision` works the same; with the flag unset the same fixture arms the timer and starts the loop. If a re-arm site is found that bypasses the gate (it calls the heuristic directly), add the guard there and say so in the PR.
- [x] **Step 2: Run** the file, expect PASS (fail first if the gates are missing: run it before Task 1's implement step is merged, or temporarily). **Commit** `test(#3082): a held AI turn can be stepped by applyAgentDecision`.

### Task 3: Clearing the flag resumes the turn; both opts on startCombat

**Files:**
- Modify: `scripts/scratch-hold-ai.mjs` (`async handleHoldCleared(scene, changes, { combats, isGm, resume }): Promise<boolean>`)
- Modify: `scripts/module.mjs` (`Hooks.on("updateScene", (scene, changes) => handleHoldCleared(scene, changes, { resume: restartAgentTurn }).catch(...))`, with `restartAgentTurn` being the three calls named in Global Constraints, imported from `dungeon-combat.mjs`)
- Modify: `scripts/start-combat-entry.mjs` (`opts.holdAi === true` awaits `markHoldAi(resolved)` before `startCombat`, throwing on a real-play scene before any combat exists; strips `holdAi` from the forwarded options; its own `if`, independent of `noRewards`)
- Modify: `lang/en.json`
- Test: `tests/scratch-hold-ai-resume.test.mjs` (create), `tests/start-combat-entry.test.mjs` (extend)

**Interfaces:**
- `handleHoldCleared`: acts only when `changes.flags?.["pf2e-dungeon-crawl"]` has `holdAi` falsy (`false`) or the delete form (`"-=holdAi"`), the client is the active GM, and a combat on `scene` (`Array.from(combats ?? game.combats)` filtered by `combat.scene?.id`) has an AI-controlled, undefeated, non-minion current combatant; it calls `resume(combat, combatant)` once and returns true; otherwise false. Never throws.

- [x] **Step 1: Write the failing tests:** `holdAi: false` and the delete form each resume the current AI turn once; `holdAi: true`, an unrelated flag change and a change with no module flags do not; a current non-AI combatant, a defeated one and a minion do not resume; a non-GM client does nothing; two combats on other scenes are untouched; a second identical `updateScene` after resuming does not resume again (the flag is already cleared; the test asserts on call counts for two successive events: the second has `holdAi` absent so nothing). `startCombatEntry`: `holdAi: true` calls `setFlag` before `startCombat` and forwards options without `holdAi`; `holdAi` and `noRewards` together set both; neither set forwards options unchanged; the existing four tests pass.
- [x] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run** the new files, `tests/start-combat-entry.test.mjs`, `tests/scratch-hold-ai.test.mjs` and the whole-`scripts/` scan guards, PASS. **Commit** `feat(#3082): clearing holdAi resumes the AI turn; startCombat opts.holdAi`.

### Task 4: Gate and PR

- [x] **Step 1:** Run every new and touched test through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` with the ~31 whole-`scripts/` scan guards; green. One new module and one new import edge in `module.mjs`: run `update-architecture-docs` (prose; the graph is CI's if #2806 has merged).
- [x] **Step 2:** PR `Refs #3082, stays open` (no closing keyword), automerge with explicit `--subject/--body`; ticket to `in review`, then `verification`. Deployment impact: `scripts/` and `lang/`; a world reload after the update. The ops-verifier checks live in the zz scratch scope: `startCombat` with `holdAi` (and `noRewards`), the AI turn does not act, `getPendingAgentTurn` lists candidates, `applyAgentDecision` applies one, then clearing the flag resumes the AI.

## Self-review

Spec design 1 Task 1 and 3 (opts); 2 Tasks 1, 2; 3 Task 3; 4 Task 1; 5 Global Constraints; 6 left out. Testing paragraph: each listed case is in Tasks 1 to 3.

## Review notes

- Where the spec says "re-runs that turn's start path once", the plan restarts with the three calls the start path makes rather than re-entering `startTurn`-style code, so no unrelated turn-start side effects (rounds, effect expiry) run twice.
- A held turn has no timeout fallback, so a forgotten flag freezes the AI on a real scene (spec owner-review point). Nothing here auto-clears it.
- `resume` is injected from `module.mjs` so `scratch-hold-ai.mjs` stays a leaf module and does not import `dungeon-combat.mjs`.
