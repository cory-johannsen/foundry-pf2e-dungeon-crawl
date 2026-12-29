# Held Dancing Turn Read Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM-only, read-only `module.api.testing.readHeldTurn(combatId, combatantId?)` that shows what a dancing AI creature did at the start of its held turn in a scratch combat (#3450's verification), backed by a `strides` list that `spendDancingActions` now records.

**Architecture:** `spendDancingActions` (`scripts/forced-actions.mjs`) records token positions before and after each Stride into the existing `spent` record (`spent.strides`, at most 3). A new read-only leaf `scripts/scratch-held-turn.mjs` applies the #3458 guards, reads the forced-action record, the turn state and `getPendingAgentTurn` in one call and returns plain JSON. `module.mjs` adds one `testing` entry.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-held-turn-dancing-read-design.md` (#4192, PR #4212).

## Global Constraints

- `readHeldTurn` is GM only, read-only: no write, no roll, no chat message, no agent-service call. Guards run first and a refusal throws before anything is read: the combat's scene is flagged `holdAi` (`aiTurnsHeld`), its name starts with `zz` (case-insensitive) and it is not real play (`isRealPlayScene`, with the #3458 allowance for a built-room tile on a held `zz` scene: `isScratchHallScene`).
- Result: `{ ok: true, combatant: { id, name }, round, turn, forced, strides, actionsRemaining, pending }`. `forced = { count, fraction, spentStamp, spent, used }` from `readForcedActions` (null when not dancing); `strides = [{ result, from, to, feet }]`, `feet` computed by the hook from `from`/`to` and the grid (`grid.size`, `grid.distance`; Chebyshev squares times distance); `actionsRemaining` from `getAgentTurnState(combat, combatantId)`; `pending = { candidateCount, candidates: [{ type, slug, targetId }] }` from `getPendingAgentTurn(combat)`, read in the same call.
- `spent.strides`: `[{ result, from: { x, y }, to: { x, y } }]`, one entry per spent action (including `no-opponent`, `no-land-speed`, `failed`, whose `from` equals `to`), capped at 3. Spending, the whisper text, idempotence per turn and the stamp-before-Strides order are unchanged. A player character's record has `spent: 0` and no `strides`.
- A flag clear on an unlinked token's synthetic actor uses the empty-form write, never `actor.unsetFlag` (this plan clears nothing). `scripts/dungeon-combat.mjs` is not edited (#2388). New `module.mjs` lines obey the module-load test (no `game` or socket read at load). Foundry 14 only; agents never bump `module.json`. Fixtures use made-up names.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Forced-action record | actor flag `pf2e-dungeon-crawl.forcedActions` = `{ source, count, kind: "stride", fraction, spent?: { stamp: "<combatId>:<round>:<turn>", spent, used }, immuneNoted? }`; `readForcedActions(actor)` returns it (positive integer `count` or null); `spent` is copied whole, so `spent.strides` rides along | `forced-actions.mjs` |
| Writers that carry `spent` | `setForcedActions` and `markImmuneNoted` copy `previous.spent` / `rec.spent` whole; `stampSpent` writes a fresh `spent` (without strides) BEFORE the Strides | `forced-actions.mjs` |
| Token position | `combatant.token.x`, `.y` (pixels, top-left) of a token document; `grid.size` pixels per square | `stepToward` callers |
| Turn state | `getAgentTurnState(combat, combatantId)` returns an object with `actionsRemaining` | `spendDancingActions` |
| Pending turn | `getPendingAgentTurn(combat)` resolves the held pending record with candidates (`type`, `slug`, `targetId`) | module `getPendingAgentTurn` API |

Task 2's fixtures use the real flag shape (a record with `spent`), a token with `x`/`y`, and a turn state; the live Dance of Death run is the ops-verifier's.

## Review Focus

- The read refuses a scene that is not `holdAi`, not `zz`-named, or real play, and a non-GM, before reading anything (Task 2).
- A non-dancing creature and a player character give `forced` null / `spent` 0 and empty `strides`, no crash (Task 2).
- A count above the actions available (count 3, available 2) shows `spent 2`, two strides (Task 2).
- A second `spendDancingActions` in the same turn records nothing new (idempotent) and a re-stamp by another writer keeps `strides` (Task 1).
- `no-opponent` and `no-land-speed` Strides are recorded with `from` equal to `to` and `feet` 0 (Tasks 1, 2).

## File Structure

- Modify `scripts/forced-actions.mjs`: `spendDancingActions` records `spent.strides` (new helper `recordStrides(actor, strides)`).
- Modify `scripts/scratch-hazard-turn.mjs`: factor the held/zz/real-play guard into an exported `assertScratchHeldCombat(combat)`; `assertScratchHazardTurn` calls it first (behaviour and messages unchanged).
- Create `scripts/scratch-held-turn.mjs`: `readHeldTurn(combatId, combatantId, deps)`.
- Modify `scripts/module.mjs`: one import and one `testing`/`api` entry beside `runHazardTurn`.
- Modify `docs/architecture.md` and `GROUPS` (skill `update-architecture-docs`) for the new import edge.
- Tests: `tests/forced-actions-strides.test.mjs`, `tests/scratch-held-turn.test.mjs`.

### Task 1: Record the Strides

**Files:**
- Modify: `scripts/forced-actions.mjs` (`spendDancingActions`)
- Test: `tests/forced-actions-strides.test.mjs`

**Interfaces:**
- Produces: `recordStrides(actor, strides)` (exported, writes only `spent.strides` into the existing record); `readForcedActions(actor).spent.strides` as above.

- [ ] **Step 1: Write the failing tests** (harness of `tests/forced-actions.test.mjs`: fake actor with `getFlag`/`setFlag`, fake combat, injected `stepToward`, `nearestOpponent`, `getTurnState`, `setTurnState`, `whisper`):
  - `records one stride per spent action with before and after positions`: count 2, available 3, a `stepToward` stub that moves the token; `spent.strides` has 2 entries `{ result, from: { x, y }, to: { x, y } }` in order.
  - `a capped count (count 3, available 2) records two`; `strides never exceed 3`.
  - `no-opponent and no-land-speed are recorded with from equal to to`; a throwing `stepToward` records `failed`.
  - `a player character: no strides, spent 0`.
  - `idempotent: a second call in the same turn changes nothing` (the flag is not rewritten).
  - `setForcedActions and markImmuneNoted keep spent.strides`.
  - `the whisper text and the returned { spent, damaged } are unchanged` (pin the existing assertions).

- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/forced-actions-strides.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Implement.** In the Stride loop of `spendDancingActions`, read `combatant.token` `{ x, y }` before and after each iteration (including the `continue` paths) into a local `strides` array (try-wrapped; a missing token gives `null` positions). After the loop, `await recordStrides(actor, strides)` (a second `setFlag` of the same record with `spent: { ...spent, strides }`, only when `strides.length`). `recordStrides` reads the record fresh (`readForcedActions`), returns when it has no `spent` for this turn, and keeps every other field. Failure to record is logged (`console.warn`) and never changes the result.

- [ ] **Step 4: Run** the test, `tests/forced-actions.test.mjs`, `tests/forced-actions-heuristic.test.mjs`, `tests/hazard-forced-actions.test.mjs`, every test that `readFileSync`s `forced-actions.mjs` (`grep -ln "forced-actions" tests/*.test.mjs`) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.

- [ ] **Step 5: Commit** `feat(#4192): spendDancingActions records its Strides`.

### Task 2: The read hook

**Files:**
- Create: `scripts/scratch-held-turn.mjs`
- Modify: `scripts/scratch-hazard-turn.mjs`, `scripts/module.mjs`, `docs/architecture.md`
- Test: `tests/scratch-held-turn.test.mjs`

**Interfaces:**
- Consumes: `assertScratchHeldCombat(combat)` (new export of `scratch-hazard-turn.mjs`), `readForcedActions` (`forced-actions.mjs`), `getAgentTurnState`, `getPendingAgentTurn`.
- Produces: `readHeldTurn(combatId, combatantId = undefined, deps = {}): Promise<object>` per the Global Constraints; `module.api.testing.readHeldTurn` is NOT added: the entry is `module.api.readHeldTurn` beside `runHazardTurn` (the spec says `testing`, but `testing` only holds the scratch-dungeon family; use `module.api.testing.readHeldTurn` if #4177's object is the established home for new hooks when this is implemented, and say which in the PR).

- [ ] **Step 1: Write the failing tests** (`tests/scratch-held-turn.test.mjs`, `deps` injects `isGm`, `getCombat`, `getTurnState`, `getPending`):
  - Guards: a non-GM, an unknown combat, a scene not flagged `holdAi`, a scene not named `zz...`, a real-play scene (encounter flag, `dungeonRuns` entry) and an unknown combatant id each throw before any dep read is made (assert the deps were not called).
  - `an AI creature, count 2, available 3`: `forced` is `{ count: 2, fraction: 0.5, spentStamp, spent: 2, used: 2 }`, `strides.length === 2`, each `feet` equals the grid distance of `from` to `to`, `actionsRemaining` is 1, `pending.candidates` mirrors the stub.
  - `a capped count (3 of 2 available)`: `spent 2`, 2 strides.
  - `no-opponent / no-land-speed`: strides recorded with `feet` 0.
  - `a non-dancing creature`: `forced` null, `strides` `[]`; `a player character`: `spent 0`, `strides` `[]`.
  - `read-only`: the fake actor/combat record no `setFlag`/`update`/`create` calls and no chat message.
  - Refactor pin: `assertScratchHazardTurn` keeps its refusal messages (the existing `tests/scratch-hazard-turn.test.mjs` stays green).

- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/scratch-held-turn.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Implement.** Move the first two checks of `assertScratchHazardTurn` (the `holdAi` flag and the real-play / `isScratchHallScene` test) into an exported `assertScratchHeldCombat(combat)` that throws the same messages with the verb "read a held turn" generalised per caller (keep the hazard messages byte-identical by passing the verb: `assertScratchHeldCombat(combat, "run a hazard turn")`), plus the `zz` name check inside `isScratchHallScene` as today. `readHeldTurn` resolves the combat (`game.combats.get(combatId ?? game.combat?.id)`) and combatant (`combat.combatant` or `combatantId`), runs the guards, then assembles the JSON. Wire the `module.mjs` entry as a one-liner next to `runHazardTurn`.

- [ ] **Step 4: Docs.** Run the `update-architecture-docs` skill for the new file and its import edges (`scratch-hazard-turn.mjs`, `forced-actions.mjs`, `scratch-hold-ai.mjs`); do not edit the generated graph or `docs/dungeon-combat-clusters.md`.

- [ ] **Step 5: Run** the new test, `tests/scratch-hazard-turn.test.mjs`, `tests/scratch-hold-ai*.test.mjs`, `tests/module-load-safety.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards, same `flock` command. Expected: PASS.

- [ ] **Step 6: Commit** `feat(#4192): readHeldTurn for a held scratch combat`.

## Gate

- All the test files above pass; the scan guards, the module-load test and the cycle test pass.
- **Architecture impact:** one new file with import edges into `scratch-hazard-turn.mjs`, `forced-actions.mjs` and `scratch-hold-ai.mjs`; Task 2 Step 4 updates the prose and `GROUPS` (`update-architecture-docs`).
- **Deployment impact:** `scripts/` change, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4192, stays open").
- **Live check (the ops-verifier's, with the owner's confirmation):** in a scratch held combat (`startCombat` with `noRewards` and `holdAi` on a `zz` scene) give a creature a dancing count (the Dance of Death prelude, or the existing forced-action setup), advance to its turn, then `readHeldTurn`: `spent === min(count, actions available)`, `strides.length === spent`, each `feet` at most half its Speed, `actionsRemaining === 3 - used`, `pending` planned from the actions left; a player character shows `spent 0`, empty `strides`.

## Self-review

- **Spec coverage:** read hook and its fields (Task 2); `strides` recording with the 3 cap (Task 1); guards (Task 2); no run hook (none planned); verification (Gate); tests list (Tasks 1, 2).
- **Decisions beyond the spec:** `strides` is written by a second `setFlag` after the Strides because the stamp must stay written BEFORE them; the shared guard is factored into `assertScratchHeldCombat` so the hazard runner's messages and tests stay unchanged; the API home (`api.testing` vs `api`) is settled at implementation by where the #4177 and #4188 hooks sit, because `testing` is spread from several leaves.
- **Type consistency:** `readHeldTurn`, `assertScratchHeldCombat`, `recordStrides`, `spent.strides` and the result keys are named the same in both tasks.
- **Proportion:** two tasks (record, read).
