# Chain Reposition When Adjacent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Stride-and-Strike chain ability (Dance of Burning War and the `plan.strideStrikes` family) is offered, and runs, when every opponent is already in melee reach, by taking a real first Stride to another square still in reach.

**Architecture:** A new `reposition` posture for npcMove entries that carry a `chain: true` flag. The route finder gains one helper that finds a free cell, at least one square from the start, within the budget and in melee reach of the target; `planNpcMove` accepts the posture only for chain plans; the executors start the chain from that cell. Every other posture keeps its existing refusal.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-chain-reposition-when-adjacent-design.md` (#1564; follow-up to #1388)

## Global Constraints

- Scope: plans with `plan.strideStrikes` (both the whole-movement and `perStride` shapes, 58 abilities in the multi-Strike fixture) **and** plans with `plan.strideStrikeChain` (Dance of Burning War, see Planner findings). Plain `plan.strike` entries and plain moves are unchanged (bonus-bearing plain Stride-and-Strike entries are #2159).
- `reposition` is offered for an opponent only when a route exists: a first Stride of at least 1 square, ending on a free cell in melee reach of that opponent, within the move budget, using the same terrain, edge-blocking and token-occupancy rules as `approach` (`buildMoverCellCost`, `movementBlockedEdges`, `otherCombatantFootprints`). No route: not offered.
- `approach` is unchanged (farther opponents), `retreat` unchanged. The `already-in-reach` refusal (`planNpcMove`, ~`:17939` and `:17950`) stays for every posture except `reposition`.
- Candidate id already includes the posture; `reposition` is its own candidate. The vocabulary cap (`NPC_MOVE_VOCABULARY_CAP`) still interleaves by rank across abilities.
- The move provokes through the existing reaction handling (`walkNpcMoveSteps`); nothing new.
- Foundry 14 only. Deployment impact: `scripts/` only, world reload on the GM client after the update, no restart. Architecture impact: none (existing files). Runtime change: the worker bumps `module.json` (fetch first, never reuse a number, update `download` URL).

## Review Focus

- An opponent already adjacent, open ground all round: offered; boxed in (every free cell in reach is occupied or blocked): not offered.
- A one-square Stride that stays in reach is enough; a route that leaves reach is not a reposition.
- A large creature (2x2 footprint) repositions by footprint, not by token corner.
- The executor never silently runs the chain with zero steps from `reposition` (the chain would be a plain Strike spending 2 actions).
- `reposition` for an adjacent opponent and `approach` for a far one in the same turn both appear, and the cap does not starve other abilities.
- The `stride:reposition` hazard-escape candidate (`agent-candidates.mjs:162`, display text at `agent-action-display.mjs:133`) is a different candidate type; an npcMove `reposition` must not read as "Move away from a hazard" (Task 3 test).

## Planner findings

- **Dance of Burning War is not a `strideStrikes` plan.** The spec's finding cites `strideStrikes` and the `already-in-reach` guard at `:17939`, but Dance of Burning War parses to `plan.strideStrikeChain` (#1388, `npc-move-parse.mjs:699`). Its branch in `planNpcMove` (`:~17931`) does not refuse an adjacent start (a zero-step approach whose Strike is in reach returns ok); the only gate that keeps it away from adjacent opponents is the vocabulary (`agent-candidates.mjs:1704`, `approach` only beyond reach). So both shapes need `reposition`: for `strideStrikeChain` the plan must also require a real first step (otherwise an `approach` against an adjacent target would run a zero-Stride chain).
- **The executors differ.** `executeStrideStrikes` (`:~18773`) takes its steps from `planned.walk.waypoint.steps`, so a reposition walk plugs straight in. `executeStrideStrikeChain` (`:18820`) re-plans an `approach` walk per target inside `strideTo` and strikes from the current cell first; for `reposition` it first walks the reposition steps (the first Stride), then enters `runStrideStrikeChain` from the new cell with the chosen target.
- **Walk shape.** `posturePath` already treats the strings `retreat`/`reposition` as "flee" (`:11636`, used by the hazard-escape stride), so a new walk must not reuse `planPostureWalk(..., "reposition", ...)`. The new helper `planRepositionWalk` builds on `planPostureWalkWith`'s pieces (cost, blocked edges, bounds, occupants) and searches candidate cells in the ring in melee reach of the target, taking the cheapest path of length 1+.
- **Chain flag.** `describe`/vocabulary must not read the plan: the move entry gets `chain: true` where `kind: "move"` entries are built in `dungeon-combat.mjs` (`:~18282`, `base`), set when `plan.strideStrikes || plan.strideStrikeChain`.

---

### Task 1: The reposition route

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`planRepositionWalk`; `planNpcMove`: accept `reposition` for chain plans, keep `already-in-reach` for the rest, require a first step for `strideStrikeChain` reposition)
- Test: `tests/dungeon-combat-npc-reposition.test.mjs` (new; pattern from `dungeon-combat-npc-move-execution.test.mjs`)

**Interfaces:**
- Produces: `planRepositionWalk(combat, combatant, target, speedSquares, { mode }): { status: "ok" | "no-route", start, waypoint: { steps }, occupants, cellCost }` (same walk shape `planPostureWalk` returns, so the executors read it unchanged); `planNpcMove(..., "reposition", target)` returns `{ ok: true, kind: "move", budget, walk }` for chain plans only, else `{ ok: false, reason: "posture" }`.

- [ ] **Step 1: Write failing tests (fake scene, real parsed Dance of Burning War and a real `strideStrikes` item):** adjacent target on open ground: `planNpcMove(..., "reposition")` ok with `walk.waypoint.steps.length >= 1` and the last step within reach of the target and not on it or another token; target adjacent and every other in-reach cell occupied: `{ ok: false }`; a wall edge or difficult terrain respected as for approach; a 2x2 mover uses its footprint; a non-chain plan (`plan.strike`, plain Stride) with `reposition`: `reason: "posture"`; `approach` against an adjacent target still returns `already-in-reach` for a `strideStrikes` plan and `plan.strike`, and a `strideStrikeChain` `approach` against an adjacent target is refused too (new, so the chain cannot be a zero-Stride run).
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-reposition.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `planRepositionWalk` and the `planNpcMove` changes.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-npc-move-execution.test.mjs tests/dungeon-combat-npc-move-riders.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1564: route a first Stride that stays in reach`.

### Task 2: Offer and execute

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (move-entry builder: `chain: true`; the `validPostures` loop tries `reposition` for chain entries; `executeStrideStrikes` and `executeStrideStrikeChain` start from the reposition walk)
- Test: `tests/dungeon-combat-npc-reposition.test.mjs` (extend)

**Interfaces:**
- Consumes: Task 1.
- Produces: move entries `{ ..., chain: true, validPostures: [{ posture, targetId }...] }` where `posture` may be `"reposition"`.

- [ ] **Step 1: Write failing tests:** the entry builder lists `reposition` for an adjacent opponent and `approach` for a far one in one entry (`chain: true`); a plain move entry has neither the flag nor the posture; executing `reposition` on a `strideStrikes` plan walks at least one step, ends in reach, then makes the plan's Strikes (stub strike roller, Strike count and MAP as for approach); executing it on Dance of Burning War makes its Strikes and applies the post-chain fire and electricity damage as the existing chain test does; a disrupted first Stride ends the chain; executing any other posture against an adjacent target still returns `already-in-reach`.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-reposition.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the builder, loop and executor changes.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-npc-move*.test.mjs tests/dungeon-combat-stride-strike-chain*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1564: run Stride-and-Strike chains from a reposition`.

### Task 3: Vocabulary, display and release

**Files:**
- Modify: `scripts/agent-candidates.mjs` (`buildNpcMoveVocabulary`: for `entry.chain`, an opponent within reach gets `reposition`), `scripts/npc-move-parse.mjs` (`describeNpcMove`: `reposition` wording, "circles X, then Strikes"), `scripts/agent-action-display.mjs` only if the display keys on posture alone, `module.json`
- Test: `tests/agent-candidates-npc-move.test.mjs` (extend), `tests/npc-move-parse.test.mjs` (extend)

- [ ] **Step 1: Write failing tests:** a chain entry with `validPostures` including `reposition` is offered `reposition` against an adjacent opponent and `approach` against a farther one; without `reposition` in `validPostures` an adjacent opponent gets nothing new; a non-chain move and a `kind: "strike"` entry get neither; terrain-free scenes still pass through `validPostures` (the chain entries always carry it); the cap interleaves across abilities (existing test stays green); `describeNpcMove(plan, { posture: "reposition", targetName: "Valeros" })` contains "circles Valeros"; the candidate display for an npcMove with posture `reposition` never reads "Move away from a hazard".
- [ ] **Step 2: Run** `npx vitest run tests/agent-candidates-npc-move.test.mjs tests/npc-move-parse.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the vocabulary branch and the wording; fix the display if the test shows it.
- [ ] **Step 4: Run** `npx vitest run`. Fix only failures this change causes (the multi-Strike fixture counts are untouched; entry shapes gain `chain`). Expected: PASS.
- [ ] **Step 5:** Fetch `origin/main`; bump `module.json` (patch, `download` URL); commit `#1564: Stride-and-Strike chains when adjacent (vX.Y.Z)`; merge with `Refs #1564`, no closing keyword.

### Gate

- `npx vitest run` green. World reload on the GM client after the update; no restart.
- Live check by the verifier: a Caldera Oni with every opponent adjacent is offered Dance of Burning War, takes a Stride that stays in reach, Strikes, repeats, and applies the 3d6 fire plus 3d6 electricity save.
