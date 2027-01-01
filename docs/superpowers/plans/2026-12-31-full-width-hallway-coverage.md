# Full-Width Hallway Coverage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** More hallway edges get their seeded width: drop only the layout-cell equality from the strip checks, keep every per-cell check, and fall back fail-closed to the strict rule and then to one width lower (#4570). Behind its own gate, off until #4357's strict rule has merged and the owner has accepted the two-cell door art.

**Architecture:** `hallwaySideChecker` and `footprintFits` (`scripts/hallway-width.mjs`) gain an opt-in `relaxLayoutCell` flag that skips the layout-cell equality and nothing else (`blockedCells`, `roomCells`, `touchedOther` and `touchedCuttable` stay). The scene's plan loop (`hallwayPlansForState`) tries, per width from the seeded target down to 1, the relaxed rule with one extra check (no strip cell in a margin passage another edge uses), then the strict rule, so the result never depends on build order. Everything is behind `fullWidthCoverageEnabled()`.

**Tech Stack:** Vanilla ES modules, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-31-full-width-hallway-coverage-design.md`

**Depends on:** #4357 (full-width hallways). The leaf half (`footprintFits`, `fullWidthHallwaysEnabled`) is on main; the router and scene halves, the full-width sweep and the gate are not. Do not start until #4357 has merged (the ticket carries `blocked`; the dispatcher clears it).

**Deployment impact:** `scripts/` and `tests/` only: the release job assigns a version. No restart.

**Architecture impact:** none expected: a rule change inside `hallway-width.mjs` and its call in `dungeon-scene.mjs`, no new file or import. Task 3 Step 4 confirms with the `update-architecture-docs` skill; if an import moved, refresh `docs/architecture.md` prose and the `GROUPS` list in the same PR (never the generated graph block).

## Global Constraints

- Do not edit `module.json` / `modules/art/module.json` (#2386). `scripts/dungeon-combat.mjs` is frozen; not touched.
- Relax ONLY the layout-cell equality (the `cellIdOf` comparisons in `hallwaySideChecker` ~147 and `footprintFits`). Keep `blockedCells` (every room cell and every other edge's cell), `roomCells`, `touchedOther` (any other wall touching a strip cell) and `touchedCuttable` (a margin passage cap, allowed only on the flank line).
- The neighbour wins: a relaxed strip is refused when a wall touches its cell (except a margin passage cap on the flank line), or the cell is in a room, in a margin passage another edge uses, or in another edge's cell.
- Fail closed and deterministic: a strip that cannot be shown clear falls back to the strict rule, then to one width lower, down to 1. The plan of an edge never depends on build order (margin walls of every room are built up front, as #4351 does).
- Own gate `FULL_WIDTH_COVERAGE_ENABLED = false`; it has effect only while `fullWidthHallwaysEnabled()` is also on. With it false, every output is byte-identical to the #4357 result.
- Door-to-door edges between adjacent rooms (no lane) get no width; door width and room margins do not change.
- Invariants of #823, #859 and #4345 keep running: no stacked tiles, no wall across an open joint, no corridor through a third room, no overshoot.
- Live Foundry reads belong to the ops-verifier (zz scratch scope), never the worker.
- Local tests: targeted only, `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`, plus the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Do not run this ticket in parallel with other dungeon-layout or dungeon-scene tickets.

## Live data shape

| Field | Live shape | How checked | Fixture |
|---|---|---|---|
| Margin wall | wall doc segment in pixels from `cellMarginWalls(rect, rank, col, openingsBySide)`, flagged as the room's margin wall; in the planning loop a plain `{ x1, y1, x2, y2 }` in grid units | `cellMarginWalls` (`dungeon-layout.mjs` ~2244), `hallwayPlansForState` `marginWalls` | margin walls of two adjacent layout cells from a routed seed |
| Passage cap | margin wall piece along a corridor's passage through the margin band; lies on the edge's flank line | `plannedMarginOpenings` (~1999) returns `{ offset, width }` per side | openings of a room with two corridors through one margin |
| Layout cell | `hallwayCellId(gx, gy)` = `"col,row"` from `INITIAL_GX`, `COLUMN_STRIDE`, `ROW_STRIDE` | `dungeon-scene.mjs` ~648 | cells on both sides of a boundary |
| Plan | `Map<edgeId, { segmentsKey, segments, plan }>` from `hallwayPlansForState(state)`, memoised per state object | `dungeon-scene.mjs` ~656 | a routed state, plans with the gate off and on |

## Review Focus

- **A strip beside a neighbour room's margin wall** is refused (the neighbour wins), including a wall that touches only the strip cell's corner-free edge.
- **A strip inside a margin passage another edge uses** is refused even when no wall touches it.
- **Build order**: the plans are identical when the rooms' margin walls are computed in a shuffled order.
- **Fail closed**: a relaxed check that throws or lacks data (margin walls unavailable) returns the strict result, never a wider one.
- **Gate off**: `hallwayPlansForState` output equals the #4357 strict plans exactly.

---

## File Structure

- Modify `scripts/hallway-width.mjs` (`relaxLayoutCell` option, `fullWidthCoverageEnabled`) and `tests/hallway-width.test.mjs` / `tests/hallway-width-full.test.mjs`.
- Modify `scripts/dungeon-scene.mjs` (`hallwayPlansForState`, a margin-passage cell set) and its tests.
- Create `tests/dungeon-full-width-coverage-sweep.test.mjs`.

### Task 1: Measure on the merged #4357 code (no code change)

Comment the numbers on #4570.

- [ ] **Step 1: Re-run the 300-layout sweep** on merged #4357 code with a scratch test (not committed; the generator of `tests/dungeon-full-width-sweep.test.mjs`, 300 routed seeds): lane edges, edges with a seeded target >= 2, edges that get any width, edges at full width, counts by width (the relayed figures, 1142, 763, 138 (18 %), 74, 493 (65 %), are not to be trusted until measured).
- [ ] **Step 2: Measure the relaxed rule** with a scratch copy of the Task 2 change: how many strips each check refuses (blocked cell, room cell, another edge's cell, touching wall, margin passage cap off the flank, margin passage of another edge), and the coverage at the relaxed rule. If the relaxed coverage is below 40 % of the target >= 2 edges, say so in the comment (the owner decides; the plan continues).
- [ ] **Step 3: Read the live data shape** of the margin walls, passage caps and `plannedMarginOpenings` output on one reseeded scratch run (ops-verifier, read-only, zz scratch scope) and report any difference from the fixtures above; a difference is a gap for the dispatcher.

### Task 2: The relaxed rule in the leaf

**Files:** Modify `scripts/hallway-width.mjs`; Test `tests/hallway-width.test.mjs`, `tests/hallway-width-full.test.mjs`.

**Interfaces:**
- `fullWidthCoverageEnabled(): boolean` backed by `const FULL_WIDTH_COVERAGE_ENABLED = false`; tests mock it on with `vi.mock`.
- `hallwaySideChecker({ cellIdOf, roomCells, plainWalls, otherWalls, cuttableWalls, relaxLayoutCell = false, extraBlocked = new Set() })`: with `relaxLayoutCell` the two `cellIdOf` comparisons are skipped; the room-cell check, the flank-wall check, `touchedOther` and `touchedCuttable` still run, and the outer ring cell is also refused when it is in `extraBlocked` ("gx,gy" keys: the margin-passage cells of other edges). Default false is today's function.
- `footprintFits({ cells, spine, blockedCells, cellIdOf, relaxLayoutCell = false })`: with the flag the strip-beside-spine layout-cell test is skipped; `blockedCells` is still checked. Default false is today's function.

- [ ] **Step 1: Write the failing tests:** a strip whose cell lies across a layout-cell boundary is refused by both functions by default and accepted with `relaxLayoutCell` when nothing else touches it; with the flag it is still refused when the cell is in `roomCells` or `blockedCells`, when an `otherWalls` wall touches the strip cell, when a `cuttableWalls` wall touches it off the flank line, and when the ring cell is in `extraBlocked`; a cuttable wall ON the flank line is still allowed; both defaults are deep-equal to today on the existing cases; `fullWidthCoverageEnabled()` is false by default.
- [ ] **Step 2:** `npx vitest run tests/hallway-width.test.mjs tests/hallway-width-full.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the three items above in `hallway-width.mjs` (no new import).
- [ ] **Step 4:** Run the Step 2 command. Expected: PASS, existing cases unchanged. **Commit.**

### Task 3: The scene plan loop, sweep and gate

**Files:** Modify `scripts/dungeon-scene.mjs` (`hallwayPlansForState` ~656); Create `tests/dungeon-full-width-coverage-sweep.test.mjs`; Modify `tests/dungeon-scene-corridor-edge-tiles.test.mjs` if it pins plans.

**Interfaces:**
- Consumes Task 2. `marginPassageCellsByEdge(openings..., edgeId)` is a local helper in `dungeon-scene.mjs` returning a Set of "gx,gy" of the margin-passage cells every OTHER edge uses, built from the same `plannedMarginOpenings` calls the loop already makes for `marginWalls`.
- In `hallwayPlansForState`, when `fullWidthCoverageEnabled()` (and the #4357 gate is on): for each edge and each width from the seeded target down to 1, try the relaxed footprint (`relaxLayoutCell: true`, `extraBlocked` = the passage cells of the other edges), then the strict footprint (today's call); the first that fits is the plan. Any throw or missing data inside the relaxed attempt counts as "does not fit" and falls to the strict attempt. Gate off: the loop is today's.

- [ ] **Step 1: Write the failing tests** (both gates mocked on): on a routed state a strip across a layout-cell boundary is planned with the relaxed rule where the strict rule gave a lower width; a strip beside a neighbour's margin wall keeps the strict (lower) width; a strip in another edge's margin passage is refused; the plans are identical when the rooms' margin walls are built in reversed order; a thrown error in the relaxed attempt returns the strict plan; with the coverage gate off the plans deep-equal the #4357 plans. Sweep (100 routed seeds, both gates mocked on, the generator of the #4357 sweep): every #4357 invariant and the #823/#859/#4345 ones; no strip cell in a room or in another edge's margin passage; no wall crossing an open strip; for every edge the relaxed width is >= the strict width; the coverage (edges with width, at full width, by width) is logged and pinned to the measured count; the 65 % target is reported in the test output, never asserted as an exact count.
- [ ] **Step 2:** Run the new and changed files. Expected: FAIL.
- [ ] **Step 3: Implement** the loop change and the helper in `dungeon-scene.mjs`.
- [ ] **Step 4:** Run the Step 2 files, the #4357 sweeps (`tests/dungeon-full-width-sweep.test.mjs`, `tests/dungeon-corridor-joins-sweep.test.mjs`, `tests/dungeon-corridor-overshoot-sweep.test.mjs`), `tests/dungeon-hallway-width-sweep.test.mjs`, the scan guards and the source-pin tests for `dungeon-scene.mjs`. Confirm with the `update-architecture-docs` skill that no import moved. With the gate false every existing test passes unmodified. Expected: PASS. **Commit.**
- [ ] **Step 5: The flag.** Set `FULL_WIDTH_COVERAGE_ENABLED = true` only if #4357's gate is on in the same tree (the owner accepted the door art) and Steps 1-4 are green, re-pinning only counts that moved, each with a "#4570" comment. Otherwise leave it false, say so on the ticket and tell the dispatcher; the merged code is then inert.

## Gate

- Targeted tests, the sweeps and the scan guards green; gate-off output byte-identical to #4357; every re-pinned number carries a "#4570" comment.
- **Deployment impact:** none beyond the release job's version; no restart. **Architecture impact:** none expected (Task 3 Step 4 confirms).
- **Verifier (ops-verifier, zz scratch scope, `noRewards`, `holdAi`), only when the gate is on:** build a scratch dungeon, find one hallway that the strict rule left narrower and the relaxed rule widened across a layout-cell boundary: the walls close the strip, no neighbour room's margin wall crosses it, tokens path through, and the door opens as one door; delete scratch scenes by recorded ids only. A scratch layout with no such hallway is a gap for the dispatcher.

## Self-review

- **Spec coverage:** relax only the layout-cell equality (Task 2); the neighbour wins, every per-cell check kept (Task 2 tests, Global Constraints); fail closed to strict then lower widths, deterministic (Task 3 loop and the reversed-order test); sweep with the invariants, the neighbour checks and coverage reported (Task 3); own gate, off until #4357 and the art (Task 3 Step 5); first tasks, the re-measure and the live margin-wall shape (Task 1); architecture impact confirmed (Task 3 Step 4).
- **Beyond the spec:** the margin-passage check (spec item 2 and the sweep) needs a set of the passage cells other edges use, so the plan adds `extraBlocked` to the side checker and a local helper in the scene; the relaxed attempt swallows its own errors and falls back, which is the fail-closed rule made concrete.
- **Type consistency:** `relaxLayoutCell` and `extraBlocked` (Task 2) are exactly what Task 3 passes; `fullWidthCoverageEnabled` is the one gate in Tasks 2 and 3.
- **Risk:** relaxed strips near a neighbour's margin are the hazard; the per-cell wall checks, the passage set and the reversed-order test cover it, and any doubt falls back to the strict rule.
