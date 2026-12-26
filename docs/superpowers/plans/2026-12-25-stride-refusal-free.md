# AI Stride Refusals Are Free, Remembered, and Not Offered Again Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI Stride that did not happen (nine refusal strings) costs no action, is remembered for the turn so the identical (posture, target) Stride is not offered again, tells the GM in one whisper, and no longer triggers the Poisoned Dart Gallery's Continuous Barrage.

**Architecture:** A new leaf `scripts/stride-refusal.mjs` holds all the logic (`STRIDE_REFUSALS`, `isStrideRefusal`, `recordRefusedStride`, `withoutRefusedStrides`). `dungeon-combat.mjs` (frozen, #2388) gets call-throughs only, after `strideByPosture` in the plain Stride branch of `applyAgentDecision` (~16450). `agent-candidates.mjs` filters Stride candidates in `buildMovementCandidates` consumers; `hazard-action-trigger.mjs`' `actionWasPerformed` returns false for a refusal string.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-stride-refusal-free-design.md` (Refs #3710, #3446, #3701).

**Depends on:** nothing unmerged. #3701 (dancing Strides) is a different path and is not touched.

## Global Constraints

- **Refusals (exactly nine):** `no-speed`, `already-there`, `no-route`, `blocked`, `no-closer`, `carry-blocked`, `no-clear-square`, `blocked-by-forbidden-zone`, `blocked-by-terrain`. `moved` and `disrupted` stay charged (a disrupted Stride was begun). One frozen constant `STRIDE_REFUSALS`; a test pins it equal to `STRIDE_RESULT_STRINGS` (hazard-action-trigger.mjs:54) minus `moved` and `disrupted`, so the two stay in step.
- **Live shape:** `strideByPosture` returns BARE strings, not objects; `isStrideRefusal(result)` is true only for a string in the set.
- **Cost:** in the plain Stride branch, `if (isStrideRefusal(executionResult)) applied = { ...candidate, cost: 0 }` (the pattern at 16414-16420). A refused Stride leaves the MAP and the action count untouched.
- **Memory:** turn state gains `refusedStrides: [{ posture, targetId }]`, written by one call to `recordRefusedStride(turnState, candidate)` (returns the new turn state; dedupes the pair) through `setAgentTurnState`; it dies with the turn. Safety cap: 8 recorded refusals drop every Stride candidate.
- **Filter:** `withoutRefusedStrides(candidates, turnState)` removes only candidates with `type === "stride"` whose `posture` and `targetId` match a recorded pair (the `reposition` posture has targetId null and matches by posture); other postures, other foes and non-Stride candidates stay. Applied in `agent-candidates.mjs` where the movement candidates are assembled (~2273), reading the turn state it is given.
- **GM sees:** no public turn card; one whisper in the `skipUnperformedFeat` style: "<name> could not Stride toward <foe> (<reason>): no action spent." (`lang` key `PF2EDC.Dungeon.Agent.StrideRefused`, with `{name}`, `{foe}`, `{reason}`).
- **Barrage:** `actionWasPerformed` returns false for a refusal string; `moved` and `disrupted` still fire it; the "dispatcher to accept" comment is resolved.
- `dungeon-combat.mjs`: call-throughs only (frozen); source-pin tests `readFileSync` it, so run them after the edit and keep pinned lines verbatim. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| stride result | a bare string from `strideByPosture` | n/a | hazard-action-trigger.mjs:47-54 comment, dungeon-combat.mjs:16450 |
| turn state | `getAgentTurnState(combat, combatantId)` an object with `maneuverPicks` etc.; written by `setAgentTurnState` | n/a | dungeon-combat.mjs:14042 |
| candidate | `{ id: "stride:approach:<oppId>", type: "stride", posture, targetId, cost: 1 }`; reposition has `targetId: null` | n/a | agent-candidates.mjs:170 |
| foe name | `combat.combatants` entry for `candidate.targetId` | n/a | Task 2 |

## Review Focus

- Each of the nine refusals is cost 0, records the refusal and whispers; `moved` and `disrupted` charge 1.
- After a refusal the candidate list loses that (posture, target) but keeps other postures and foes.
- Refusing every Stride candidate ends in `endTurn`, never an infinite loop (a simulation test); the cap of 8 drops all Strides.
- The barrage does not fire on a refusal and does fire on `moved`.
- A refused Stride leaves the MAP and the action count untouched; a non-string result (an object, null) is never a refusal.

## File Structure

- Create `scripts/stride-refusal.mjs`, `tests/stride-refusal.test.mjs`.
- Modify `scripts/dungeon-combat.mjs` (call-throughs), `scripts/agent-candidates.mjs`, `scripts/hazard-action-trigger.mjs`, `lang/en.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS; extend `tests/hazard-action-trigger*.test.mjs` and the `buildMovementCandidates` tests.

---

### Task 1: The leaf

**Files:** Create `scripts/stride-refusal.mjs`, `tests/stride-refusal.test.mjs`.

**Interfaces:**
- Produces: `STRIDE_REFUSALS: readonly string[]`; `isStrideRefusal(result): boolean`; `recordRefusedStride(turnState, candidate): turnState`; `withoutRefusedStrides(candidates, turnState): candidates`; `MAX_REFUSED_STRIDES = 8`.

- [ ] **Step 1: Write the failing tests:** the set equals `STRIDE_RESULT_STRINGS` minus `moved`/`disrupted`; each refusal true, `moved`/`disrupted`, objects, null false; `recordRefusedStride` appends once per pair and does not mutate; the filter removes the matching approach but keeps retreat, other foes, reposition and non-Stride candidates; with 8 recorded pairs every Stride candidate goes; a missing `refusedStrides` changes nothing.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/stride-refusal.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (no imports).
- [ ] **Step 4: Run to verify pass.** Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3710): stride refusal leaf"`.

### Task 2: Wire the executor, the candidates and the barrage

**Files:** Modify `scripts/dungeon-combat.mjs`, `scripts/agent-candidates.mjs`, `scripts/hazard-action-trigger.mjs`, `lang/en.json`; Test the stride-refusal tests, `tests/hazard-action-trigger*.test.mjs`, the `agent-candidates` tests.

- [ ] **Step 1: Write the failing tests** (`strideByPosture` stubbed to each real bare string; turn state as `getAgentTurnState` returns it): each of the nine is cost 0, recorded and whispered once; `moved`/`disrupted` charge 1 and record nothing; after a refusal `getPendingAgentTurn` candidates lack that pair but keep the rest; a simulation refusing every Stride ends in `endTurn`; the cap drops all Strides; `actionWasPerformed("no-route")` false and `actionWasPerformed("moved")` true, and `fireActionFinished` does not fire on a refusal and fires on `moved`; MAP and `actionsRemaining` unchanged after a refusal.
- [ ] **Step 2: Run to verify failure:** the same files. Expected: FAIL.
- [ ] **Step 3: Implement:** in the plain branch after `strideByPosture` (~16450) add only call-throughs: the `applied = { ...candidate, cost: 0 }` line, one `recordRefusedStride` + `setAgentTurnState` call, one whisper helper from the leaf's neighbours (`whisperGmContent`); filter the movement candidates in `agent-candidates.mjs` through `withoutRefusedStrides`; `actionWasPerformed` gains the refusal check and the stale comment is updated; add the lang key.
- [ ] **Step 4: Run to verify pass:** those files, `tests/combat-module-cycles.test.mjs`, every test that `readFileSync`s `dungeon-combat.mjs` (`grep -ln "dungeon-combat.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `stride-refusal.mjs` imported by `dungeon-combat.mjs`, `agent-candidates.mjs` and `hazard-action-trigger.mjs`; the `GROUPS` list; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** an AI creature already adjacent to its foe: the Stride refusal costs no action, one GM whisper, the AI picks a different action or ends its turn without looping; with a Poisoned Dart Gallery joined, a refused Stride does not fire the barrage and a real Stride does.
- [ ] **Step 7: Commit** `git commit -m "fix(#3710): AI Stride refusals are free and not offered again"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: nine refusals and the shared constant (Task 1); free cost, memory, filter and cap (Tasks 1-2); the whisper (Task 2); the barrage (Task 2); #3701 untouched; the six spec tests (Tasks 1-2).
- Found beyond the spec: `actionWasPerformed` already returns false for a cost-0 candidate, but `fireActionFinished` is also passed the bare string, so the refusal check is still needed; the string set is pinned to `STRIDE_RESULT_STRINGS` so a new Stride status cannot go uncounted.
- Left to code reads at implementation: where `agent-candidates.mjs` gets the turn state at ~2273, and the whisper helper's exact name.
- Types: `STRIDE_REFUSALS`, `isStrideRefusal`, `recordRefusedStride`, `withoutRefusedStrides`, `refusedStrides` are named the same in every task.
