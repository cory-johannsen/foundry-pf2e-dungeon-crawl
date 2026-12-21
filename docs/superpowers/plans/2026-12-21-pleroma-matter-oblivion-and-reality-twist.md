# Pleroma Matter, Oblivion and Reality Twist Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Propel Sphere GM note lists the grid squares the sphere crossed (and, for oblivion, the combat round) so the GM can lay matter down or remove objects without measuring (#3282, #3283); #3284 Reality Twist is already shipped and gets a live check only.

**Architecture:** One pure helper `squareLabel` and `pathSquares` in `scripts/pleroma-spheres.mjs`; `executePropelSphere` builds its GM note from them. No new files, no new imports. #3282/#3283 stay GM-adjudicated (spec: no size or duration, no object model).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-pleroma-matter-oblivion-and-reality-twist-design.md` (builds on `2026-12-19-pleroma-spheres-design.md`; Refs #3282, #3283, #3284, #2981)

## Global Constraints

- `scripts/dungeon-combat.mjs` is frozen (#2388): this plan does not touch it.
- The four terrain forms and the cube stay in the note text; the module places no matter and destroys no object.
- Sphere of oblivion: "larger objects are destroyed at a rate of one 10-foot cube per round of contact" (pack text, `pathfinder-monster-core/pleroma`); the note states the combat round.
- Reality Twist: trigger "the pleroma critically fails a saving throw", effect "the critical failure becomes a normal failure". Already built (#960); nothing to build.
- Agents never bump `module.json`. Local tests are targeted: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` plus the whole-`scripts/` scan guards (`grep -l readdirSync tests/*.test.mjs`, about 31 files).
- Live checks belong to the ops-verifier in the "zz scratch scope" (`noRewards`, `holdAi`), never the worker.

## Live data shape

| Field | Live shape | Compendium / on-disk | How checked |
|---|---|---|---|
| a path cell | `{ gx, gy }` integers (grid columns and rows, 0-based) | n/a | `flightPath` return value, `pleroma-spheres.mjs:381` |
| `combat.round` | integer, 0 before the first round starts | n/a | Foundry Combat document |
| `combat.combatants` | Foundry `Collection`, iterate with `Array.from` | n/a | `creaturesEntered` already does |
| Reality Twist actor | an UNLINKED token's synthetic NPC actor; the item is an embedded `action` with slug `reality-twist` | pack item on `pleroma` | the `pleromaEntryFor` pin; live read by the ops-verifier in Task 2 |

The new tests give `flightPath` cells the live `{ gx, gy }` shape and a `combat` whose `combatants` is Collection-like, beside the plain-Array case.

## Review Focus

- A path off the A to Z columns (a scene wider than 26 squares): the label must not collide (use `AA`, `AB`, ...).
- Row 0 and column 0: the first square is `A1`, never `A0`.
- A sphere that crosses nothing but still flies: the note still lists the squares.
- Combat round 0 (before the first round): the note still reads sensibly (names the round as 0 or says "before round 1"; pick one and pin it in the test).
- A path longer than the note's reasonable length: capped by the 10-foot flight, so at most 2 squares orthogonally; no truncation logic needed.

---

### Task 1: List the squares crossed (and the round) in the Propel Sphere GM note

**Files:**
- Modify: `scripts/pleroma-spheres.mjs` (`GM_NOTE_CREATION`/`GM_NOTE_OBLIVION` ~521-522, `executePropelSphere` ~553)
- Test: `tests/pleroma-spheres-propel.test.mjs` (extend the "the GM notes and the range limit" describe, ~line 232)

**Interfaces:**
- Produces (exported, pure, never throw):
  - `squareLabel(cell: { gx: number, gy: number }): string` is the spreadsheet-style column letters of `gx` (0 = `A`, 25 = `Z`, 26 = `AA`) followed by `gy + 1`; `{gx:1,gy:3}` is `B4`.
  - `pathSquares(path: Array<{ gx, gy }>): string` is the labels in path order joined with `", "` (`"B4, B5, B6"`); `""` for an empty path.
- Consumes: `flightPath(...)` result as `path`; `combat.round`.

- [ ] **Step 1: Write the failing tests** in the "GM notes" describe: (a) `squareLabel({gx:0,gy:0}) === "A1"`, `({gx:1,gy:3}) === "B4"`, `({gx:25,gy:0}) === "Z1"`, `({gx:26,gy:0}) === "AA1"`, `({gx:27,gy:9}) === "AB10"`; (b) `pathSquares([{gx:1,gy:3},{gx:1,gy:4},{gx:1,gy:5}]) === "B4, B5, B6"` and `pathSquares([]) === ""`; (c) a 10-foot eastward creation Propel with a creature in the end square: `result.gmNote` contains the path squares string and still contains "cube of solid matter"; (d) an oblivion Propel at `combat.round = 3`: `gmNote` contains the squares and "round 3"; the creation note does NOT mention a round; (e) at `combat.round = 0` the oblivion note says "round 0" (pin this wording).
- [ ] **Step 2: Run** `npx vitest run tests/pleroma-spheres-propel.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `squareLabel` and `pathSquares` in `pleroma-spheres.mjs`; change the two note constants into functions `gmNoteCreation(squares)` and `gmNoteOblivion(squares, round)` that keep every existing word of the current text and append `" Squares crossed this Propel: <squares>."` (oblivion also `" Round <n> of contact."`). `executePropelSphere` calls them with `pathSquares(path)` and `combat.round`. If other code or tests import `GM_NOTE_CREATION`/`GM_NOTE_OBLIVION` (`grep -rn GM_NOTE tests scripts`), keep the constants exported for them and add the functions beside.
- [ ] **Step 4: Run** the propel test file, `tests/pleroma-spheres*.test.mjs` and the whole-`scripts/` scan guards. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#3282,#3283): the Propel Sphere GM note lists the squares crossed`.

### Task 2: Reality Twist (#3284), a guard test and a live check, no feature code

**Files:**
- Test: `tests/npc-reactions-saves.test.mjs` (extend; read it first)

- [ ] **Step 1: Check what exists.** `tests/npc-reactions-saves.test.mjs` and `tests/dungeon-combat-save-reactions.test.mjs` already hold "softens only a critical failure". Add one test only if neither fixture uses the LIVE actor shape (an unlinked token's synthetic actor with the pack `reality-twist` action item): a critical failure becomes a failure; a failure, a success and a critical success are unchanged. If one already does, add nothing and say so in the PR.
- [ ] **Step 2: Run** `npx vitest run tests/npc-reactions-saves.test.mjs tests/dungeon-combat-save-reactions.test.mjs`. Expected: PASS.
- [ ] **Step 3: Request the live check** from the dispatcher for the ops-verifier (message, not a ticket): in the zz scratch scope, a Pleroma token with Reality Twist rolls a module-rolled Reflex save forced to a critical failure; the card reads a normal failure. The worker does not run it. The owner decides closing #3284 as already shipped once it passes.
- [ ] **Step 4: Commit** only if Step 1 added a test: `test(#3284): Reality Twist on the live actor shape`.

## Gate

- Tests: `tests/pleroma-spheres*.test.mjs`, `tests/npc-reactions-saves.test.mjs`, `tests/dungeon-combat-save-reactions.test.mjs` and the whole-`scripts/` scan guards pass; CI `test` is green.
- Architecture: none (no import changes; the spec says none).
- Deployment impact: world reload.
- Live check (ops-verifier, zz scratch scope): a Propel of each sphere kind posts the squares in the GM whisper (oblivion also the round); the Reality Twist check of Task 2.
- #3284 stays open at `verification` until the live check passes.

## Self-review

- Spec coverage: squares and round in the note (Task 1), the four terrain forms and cube kept (Task 1 Step 3), Reality Twist guard and live check (Task 2). #3282/#3283 stay GM-adjudicated by the spec; no matter placement or object destruction is planned.
- Types: `squareLabel`, `pathSquares`, `gmNoteCreation`, `gmNoteOblivion` are named the same in the test and implementation steps.
