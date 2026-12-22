# Thrall Self-Destruction Filter on the Heuristic Turn Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A controlled thrall on the no-AI-service fallback turn (`playHeuristicTurn`) no longer Strides into lava or another hazard: the same hazard filter the AI path uses decides whether the fallback's one Stride is played.

**Architecture:** One new export `heuristicThrallOrders` in the leaf `scripts/controlled-creature-turn.mjs` builds the single candidate the fallback would play and runs it through the existing `withThrallOrders`. `playHeuristicTurn` gets call-site lines only (#2388). A refused Stride skips only the move; if nothing else was done the turn ends through `endRefusedThrallTurn`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-thrall-filter-heuristic-turn-design.md` (Refs #3531, #3291, #2965).

**Depends on:** nothing unmerged (#3291's `withThrallOrders` and `endRefusedThrallTurn` are on main).

## Global Constraints

- `scripts/dungeon-combat.mjs` is frozen (#2388): only call-site lines in `playHeuristicTurn` (line ~7176); all logic in `controlled-creature-turn.mjs`.
- Other creatures are unchanged byte for byte: `heuristicThrallOrders` returns `true` for a non-thrall without building anything.
- A throwing dep keeps the move (as `withThrallOrders` does); the function never throws.
- The refusal card is once per turn: `refuseThrallTurn` keys on `combat.id:round:turn:thrall.id`, so an AI-path refusal followed by a timeout into the fallback posts one card.
- Agents never bump `module.json`.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| fallback target | `nearestOpponent(combat, combatant)` returns `{ combatant, distanceSquares }`; `target.combatant.id` is a combatant id | `playHeuristicTurn`, dungeon-combat.mjs:7176 |
| the Stride candidate | `{ type: "stride", posture: "approach", targetId }` is the shape `thrallOrdersDeps().destinationOf` plans (posture-based, no destination at candidate time) and the one the fallback already reports on the turn card (`id: "stride:approach:<id>"`) | controlled-creature-turn.mjs, dungeon-combat.mjs:7240 |
| thrall test | `controllerOf(combat, combatant)` truthy (the record flag `controlled` on the combat) | controlled-creature.mjs |

## Review Focus

- An adjacent thrall (`distanceSquares <= 1`): the move is never evaluated and the Strike plays as before.
- A refused Stride with the opponent out of reach: the turn ends with exactly one card, and `combat.nextTurn()` is not called a second time.
- A refused Stride where the thrall is within reach after all (a reach weapon): the Strike still plays and no refusal card is posted.
- AI path refuses (card posted), the agent times out, the fallback also refuses: still one card, the turn ends once.
- A thrall with 1 action left after Seeking: the existing `canMove` rule still decides, the filter only narrows it.

## File Structure

- Modify `scripts/controlled-creature-turn.mjs`: add `heuristicThrallOrders`.
- Modify `scripts/dungeon-combat.mjs` (`playHeuristicTurn`, call-site lines only) and its import line 135.
- Modify `tests/controlled-creature-turn.test.mjs` (new cases); source-pin test `tests/controlled-creature-wiring.test.mjs`.
- Modify `docs/architecture.md` (the `controlled-creature-turn.mjs` paragraph, line ~1071).

---

### Task 1: The fallback's Stride goes through the thrall filter

**Files:**
- Modify: `scripts/controlled-creature-turn.mjs`
- Modify: `scripts/dungeon-combat.mjs:135` (import) and `playHeuristicTurn` (`canMove` line and the closing `nextTurn` branch)
- Modify: `docs/architecture.md`
- Test: `tests/controlled-creature-turn.test.mjs`, `tests/controlled-creature-wiring.test.mjs`

**Interfaces:**
- Consumes: `withThrallOrders(list, combat, combatant)` (returns the narrowed list; the input list unchanged for a non-thrall); `endRefusedThrallTurn(combat, combatant, deps?)`; `controllerOf(combat, combatant)`.
- Produces: `heuristicThrallOrders(combat, combatant, target): boolean` where `target` is the combatant the fallback approaches. `true` when the combatant is not a thrall, when the candidate `{ type: "stride", posture: "approach", targetId: target.id }` survives `withThrallOrders`, or when anything throws; `false` only when the filter empties the list.

- [ ] **Step 1: Write the failing tests** in `tests/controlled-creature-turn.test.mjs`, with an unlinked synthetic thrall (no `actorLink`, token with `actor`, record flag `controlled` set on the combat) and `impl` injected the way the existing `withThrallOrders` tests do (`planPostureWalk` returning a walk whose last step is a lava cell, `terrainContext` marking it `lava`):
  - approach ending in lava: `heuristicThrallOrders(...)` is `false`.
  - approach ending in safe terrain: `true`.
  - a combatant that is not a thrall: `true`, and `planPostureWalk` is never called.
  - `planPostureWalk` throwing: `true`.
  - one-card sequence: call `endRefusedThrallTurn` twice in the same `combat.round:turn` (AI path, then fallback) with a counting `post`: `post` called once, `endTurn` called twice-or-once but `nextTurn` never called by it.
  Source-pin additions in `controlled-creature-wiring.test.mjs`: `dungeon-combat.mjs` contains one import of `heuristicThrallOrders` and one call inside `playHeuristicTurn`.

- [ ] **Step 2: Run to verify failure**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/controlled-creature-turn.test.mjs tests/controlled-creature-wiring.test.mjs`
Expected: FAIL, `heuristicThrallOrders` is not exported.

- [ ] **Step 3: Implement `heuristicThrallOrders(combat, combatant, target, impl = {})`** in `controlled-creature-turn.mjs`: return `true` at once when `controllerOf(combat, combatant)` is falsy; build the one candidate above; return `withThrallOrders([candidate], combat, combatant).length > 0`. `withThrallOrders` already catches and keeps the list on a throw, so no second try/catch is needed beyond a guard on `target?.id` missing (return `true`).

- [ ] **Step 4: Wire `playHeuristicTurn`** (call-site lines, no new logic): import `heuristicThrallOrders` on line 135. Before the `canMove` line add `const strideAllowed = target.distanceSquares <= 1 || heuristicThrallOrders(combat, combatant, target.combatant); // #3531` and make `canMove = (actionsLeft >= 2 || target.distanceSquares > 1) && strideAllowed`. Track whether the turn did anything: the existing flags already say it (`moved !== "already-there"`, `spellstruck`, and the Strike `outcome`). Replace the closing `if (game.combats.has(...) && combat.combatant?.id === combatant.id) await combat.nextTurn();` with: when the Stride was refused (`!strideAllowed`) and nothing was done (no move, no spellstrike, a Strike that returned null or `{ skipped }`), `await endRefusedThrallTurn(combat, combatant)` and `return`; otherwise the existing `nextTurn` branch unchanged. Keep each as one short statement; if the "nothing done" test needs more than a one-line expression, move it into a leaf helper `heuristicTurnRefused(strideAllowed, acted)` in `controlled-creature-turn.mjs` and call that.

- [ ] **Step 5: Run to verify pass**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/controlled-creature-turn.test.mjs tests/controlled-creature-wiring.test.mjs tests/controlled-creature-orders.test.mjs tests/controlled-creature.test.mjs tests/side-comparison-guard.test.mjs`
Expected: PASS. Then every test that `readFileSync`s `dungeon-combat.mjs` (find them with `grep -ln "dungeon-combat.mjs" tests/*.test.mjs | xargs grep -l readFileSync`) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`, about 31 files) through the shared lock.

- [ ] **Step 6: Architecture docs.** Run the `update-architecture-docs` skill: in the `controlled-creature-turn.mjs` paragraph (docs/architecture.md ~1071) name `heuristicThrallOrders` and that `dungeon-combat.mjs` imports it for `playHeuristicTurn`. Do not edit the generated Mermaid block.

- [ ] **Step 7: Ops-verifier live check (not the worker), zz scratch scope, `noRewards`, `holdAi`.** A controlled thrall with a lava route to its opponent, the agent loop absent so `playHeuristicTurn` runs: it does not enter the lava, posts one refusal card and the turn ends.

- [ ] **Step 8: Commit**

```bash
git add scripts/controlled-creature-turn.mjs scripts/dungeon-combat.mjs docs/architecture.md tests/controlled-creature-turn.test.mjs tests/controlled-creature-wiring.test.mjs
git commit -m "fix(#3531): the heuristic fallback turn applies the thrall self-destruction filter"
```

## Gate

- The targeted tests, the source-pin tests that read `dungeon-combat.mjs` and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload.
- Architecture: the `controlled-creature-turn.mjs` paragraph in `docs/architecture.md` updated in the same PR (spec's Architecture impact).
- Ops-verifier live check (Step 7) before close; the ticket goes to `verification`.

## Self-review

- Spec coverage: the new export and its three return cases (Step 3, tests); the single guard in `playHeuristicTurn` (Step 4); refused Stride skips only the move, adjacent thrall still Strikes, nothing left ends via `endRefusedThrallTurn`, once-per-turn card (Steps 1 and 4); other creatures unchanged (non-thrall test).
- One reading made explicit: "nothing left to do" is a refused Stride with no move, no Spellstrike and a Strike that was skipped; a thrall whose Strike is in reach (reach weapon) still Strikes with no card.
- Types: `heuristicThrallOrders` and `strideAllowed` named once and reused.
