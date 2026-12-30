# Corridor Third-Room Crossing Reseed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new run never keeps a layout in which a corridor tile lies in a room that is not an endpoint of its edge (#4345). The reseed counts such edges and tries the next seed.

**Architecture:** A new Foundry-free leaf `scripts/corridor-crossings.mjs` exports `corridorThirdRoomCrossings(layout, scene)`. `dungeon-reseed.mjs` calls it on the final scratch scene in `planRunLayoutStubs`, adds `crossings` to the verdict, and `selectSeed` accepts only `goal && crossings === 0`. No router, passage-lane or scene-builder change; no `dungeon-combat.mjs` change.

**Tech Stack:** Vanilla ES modules, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-corridor-third-room-crossing-design.md`

**Deployment impact:** none (module code only; no container or host). A new run picks it up after a module reload; runs already created keep their layout.

**Architecture impact:** new leaf imported by `dungeon-reseed.mjs`. Task 3 refreshes the `docs/architecture.md` prose and the `GROUPS` list in `tools/generate-architecture-graph.mjs` (the Mermaid block is generated, never hand-edited), run through the `update-architecture-docs` skill.

## Global Constraints

- Do not edit `module.json` / `modules/art/module.json` (#2386). Never hand-edit the generated graph block or `docs/dungeon-combat-clusters.md`.
- `scripts/dungeon-combat.mjs` is frozen; not touched.
- `goalReachable` and `exhausted` keep their goal-only meaning. `RESEED_MAX_TRIES` stays 20.
- Legacy runs (layoutVersion < 3) take the existing no-evaluation path; behaviour unchanged.
- The sweep test's oracle is test-side (`tests/helpers`) and shares no code with `corridor-crossings.mjs`.
- Local tests: targeted only, `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`, plus the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`).

## Live data shape

| Field | Live shape | How checked | Fixture |
|---|---|---|---|
| Corridor tile flag | `flags['pf2e-dungeon-crawl'].dungeonCorridorEdge` = edge id string `"<sourceId>-><destId>"`; transit crossing tiles carry the same flag plus `dungeonTransitCellCrossing` | `scripts/dungeon-scene.mjs` (main tiles ~2230, transit tiles in `buildTransitCellIfNeeded`) | the real scratch scene of the reseed |
| Tile position | centre-anchored pixels, cell = `Math.round((x - 50) / 100)` (1x1 tiles, `width === 100`) | `corridorTileAt`; `corridorCellKeyOfTile` | built through the real builder, plus one hand-made tile |
| Room rect | `roomRect(seed, id, rank, col)` → `{gx,gy,gw,gh}` in cells | `scripts/dungeon-layout.mjs` 66 | rects from `layout.layoutPositionByRoomId` |
| Layout (product shape) | `layout.seed`, `layout.rooms` (id-keyed), `layout.layoutPositionByRoomId[id] = {rank, col}` | `computeRunLayout` return, `buildScratchScene` in `dungeon-reseed.mjs` | the 500-seed sweep |
| Layout (test-side shape) | `sweepShapeOfRunLayout(P)` gives `pos` and `rect` | `tests/helpers/walkability-oracle.mjs` 150 | sweep oracle only |

## Review Focus

- **A tile in an endpoint room (#859's overshoot) must not count as a crossing**: only rooms that are neither the edge's source nor its destination count.
- **A hidden or stub edge's tiles**: the flag edge id still names two rooms; the count uses the id, not the layout's edge lists, so a hidden edge crossing a third room counts too.
- **All candidates cross**: the best candidate is kept (fewest `crossings`, then fewest `unreachable`) and `warn` names the remaining crossings; `exhausted` stays goal-only.
- **A goal-reachable candidate with a crossing loses to a clean one** even when the clean one has more unreachable rooms.
- **A scene with no corridor tiles** (everything walled): `crossings` is 0, no throw.

---

## File Structure

- Create `scripts/corridor-crossings.mjs` (the pure leaf).
- Modify `scripts/dungeon-reseed.mjs`: import, `better`, `selectSeed`, `evaluateLayout`, `planRunLayoutStubs`, `chooseRunLayout` warn.
- Create `tests/corridor-crossings.test.mjs` (unit) and `tests/dungeon-corridor-third-room-sweep.test.mjs` (500 seeds).
- Modify `tests/dungeon-reseed.test.mjs` (selectSeed ordering).
- Modify `docs/architecture.md` and `tools/generate-architecture-graph.mjs` (`GROUPS`).

### Task 1: Read — confirm the four edges and the verdict's consumers

No code change; record on #4345.

- [ ] **Step 1:** For seeds `sweep-119`, `sweep-137`, `sweep-447`, `sweep-462` (`roomCount: 6 + (i % 15)`, `topologyRouting: true`), run the sweep loop of `tests/dungeon-corridor-overshoot-sweep.test.mjs` (planRunLayoutStubs, `sweepShapeOfRunLayout`, `buildSceneForLayout(L, 3)`) in a scratch test (not committed). List each tile in a room that is neither endpoint of its `dungeonCorridorEdge` id. Expected: 129 tiles in exactly those four seeds, each on one edge into a `merge` or `rest` room.
- [ ] **Step 2:** For each of the four edges, confirm the router returns a null path (the `layoutEdgeGeometry` entry for the edge has no routed `corridorSegments`; the scene draws the fallback line). If any edge is routed and still crosses, stop and tell the dispatcher: it contradicts the spec's premise and is a router finding, not a reseed fix.
- [ ] **Step 3:** `grep -n "verdict\|goalReachable\|exhausted" scripts/*.mjs` and list every reader of the `{ goal, unreachable }` verdict (`dungeon-levels*.mjs`, `dungeon-runner.mjs`, tests that mock `dungeon-reseed.mjs`, e.g. `tests/dungeon-levels-start.test.mjs`). Note any that destructure the verdict or compare it by deep equality; Task 2 updates those tests.
- [ ] **Step 4:** Comment the four edges, the null-path result and the consumer list on #4345.

### Task 2: The leaf, the verdict and the selection rule

**Files:** Create `scripts/corridor-crossings.mjs`, `tests/corridor-crossings.test.mjs`; Modify `scripts/dungeon-reseed.mjs`, `tests/dungeon-reseed.test.mjs` and any consumer test Task 1 listed.

**Interfaces:**
- Produces: `corridorThirdRoomCrossings(layout, scene): number` — the number of distinct edge ids that have at least one 1x1 tile flagged `dungeonCorridorEdge` whose cell lies in the rect of a room other than the edge id's two rooms. Pure; imports only `roomRect` from `./dungeon-layout.mjs`.
- Produces: verdict `{ goal: boolean, unreachable: number, crossings: number }` from `evaluateLayout` and `planRunLayoutStubs`.
- Produces: `better(a, b)` orders by `goal` (true wins), then fewer `crossings`, then fewer `unreachable`. `selectSeed` stops at the first verdict with `goal && crossings === 0`; a verdict without `crossings` counts as 0 (older mocks keep working).

- [ ] **Step 1: Write the failing unit tests** in `tests/corridor-crossings.test.mjs`: (a) a hand-built two-room-plus-third layout (three `layoutPositionByRoomId` entries) and a fake scene with one flagged tile inside the third room's rect returns 1; (b) a tile inside the edge's own destination rect (the #859 overshoot shape) returns 0; (c) a tile in the source rect returns 0; (d) two tiles of one edge in two third rooms still return 1 (edges, not tiles); (e) a tile without the flag, or with `width !== 100`, is ignored; (f) an empty scene returns 0; (g) an edge id naming a room absent from the layout does not throw. Add to `tests/dungeon-reseed.test.mjs`: `selectSeed` skips a `{goal:true, crossings:1}` candidate for a later `{goal:true, crossings:0}`; when every candidate crosses it keeps the fewest-`crossings` one with `goalReachable: true`; a clean candidate with `unreachable: 3` beats a crossing one with `unreachable: 0`; the existing goal-only cases pass unmodified.
- [ ] **Step 2:** Run `npx vitest run tests/corridor-crossings.test.mjs tests/dungeon-reseed.test.mjs`. Expected: FAIL (module missing; ordering).
- [ ] **Step 3: Implement** `corridorThirdRoomCrossings` as above. Split the edge id on `->` once; derive each tile's cell like `corridorCellKeyOfTile` (`Math.round((x - 50) / 100)`).
- [ ] **Step 4: Wire `dungeon-reseed.mjs`**: one import; `evaluateLayout` adds `crossings: corridorThirdRoomCrossings(layout, scene)` on the scene it already builds; `planRunLayoutStubs` adds it on the final (post-walls) scene — if `planStubsVerified` does not return that scene, build it once with `buildScratchScene(r.layout)` and count there (one extra build per candidate; note the cost in the commit message); update `better`, the `selectSeed` stop rule and its doc comment; `chooseRunLayout`: when the kept verdict has `crossings > 0`, `warn` a message naming the count (separate from the existing no-goal warning).
- [ ] **Step 5:** Run the Step 2 command plus every test Task 1 Step 3 listed (`tests/dungeon-levels-start.test.mjs`, `tests/dungeon-goal-reseed.test.mjs`, `tests/dungeon-reseed-sweep.test.mjs`). Expected: PASS. If `dungeon-reseed-sweep` pins a reseed count that moved because crossing candidates are now rejected, re-pin it with the fresh number and a one-line comment "#4345".
- [ ] **Step 6: Commit** the leaf, the wiring and the tests.

### Task 3: The 500-seed sweep and the architecture docs

**Files:** Create `tests/dungeon-corridor-third-room-sweep.test.mjs`; Modify `tests/dungeon-walled-sweep.test.mjs` only if its numbers moved; Modify `docs/architecture.md`, `tools/generate-architecture-graph.mjs`.

**Interfaces:** Consumes Task 2's `chooseRunLayout` (existing signature) and the verdict's `crossings`.

- [ ] **Step 1: Write the sweep test** (500 seeds, routed layouts, same generator as `tests/dungeon-corridor-overshoot-sweep.test.mjs`): the oracle is written test-side from `sweepShapeOfRunLayout(...).rect` and the `dungeonCorridorEdge` flag, sharing no code with the leaf. Two assertions: **raw** — `computeRunLayout` + `planRunLayoutStubs` gives 129 tiles in exactly seeds 119, 137, 447, 462 (use Task 1's re-measured figure if it differs and say so in the commit); **chosen** — for each seed, `chooseRunLayout({ generator: deck, seed, roomCount, topologyRouting: true, layoutVersion: 3 })` then the same oracle on its layout gives 0 tiles, and the verdict's `crossings` is 0. Also assert the number of seeds that moved off their original seed (`reseedTries > 0` beyond what `dungeon-reseed-sweep` already shows) is pinned. A third case (fail-before check): with the leaf's rule disabled (`selectSeed` fed `crossings: 0` verdicts through a stub `evaluate`) the same seeds still cross, so the test detects the bug.
- [ ] **Step 2:** Run it with the flock (`npx vitest run tests/dungeon-corridor-third-room-sweep.test.mjs`, long timeout). Expected: PASS.
- [ ] **Step 3:** Run `tests/dungeon-walled-sweep.test.mjs`. It measures the pre-reseed plan, so its numbers should not move; re-pin only if they did, with a "#4345" comment.
- [ ] **Step 4: Architecture docs:** run the `update-architecture-docs` skill: add `corridor-crossings.mjs` to the dungeon-layout group's prose in `docs/architecture.md` (a pure leaf the reseed imports, Foundry-free) and to the matching entry of `GROUPS` in `tools/generate-architecture-graph.mjs` (next to `scripts/corridor-pieces.mjs`, ~781). Do not touch the generated graph block; the `generated-docs` workflow regenerates it after the merge. Run the architecture guard tests that read `GROUPS` (`grep -ln "generate-architecture-graph" tests/*.test.mjs`).
- [ ] **Step 5:** Run the whole-`scripts/` scan guards once. **Commit.**

## Gate

- Targeted tests and the 500-seed sweep green; every re-pinned number carries a "#4345" comment and moved only for the reason Task 2 Step 5 / Task 3 Step 3 names.
- **Deployment impact:** none; module code only, versioned by the `assign-version` job.
- **Architecture impact:** `docs/architecture.md` prose and `GROUPS` updated in the same PR (Task 3 Step 4); the architecture guard tests pass.
- **Verifier (ops-verifier, zz scratch scope, read-only):** create one dungeon through the product start path with a seed from the raw four (`sweep-119` origin), read the created scene's tiles, and assert none of a corridor's tiles lies in a third room's rect. The worker does no live work.

## Self-review

- **Spec coverage:** verdict `crossings` and `selectSeed` rule (Task 2), leaf helper (Task 2), the 500-seed test pinned 129/4 then 0 (Task 3), walled-sweep re-pin only if moved (Task 3 Step 3), architecture refresh (Task 3 Step 4), the spec's "confirm four null-path edges" (Task 1 Step 2), live read (Gate).
- **Added:** Task 1 Step 3 lists the verdict's consumers so no deep-equality test breaks unseen; a fail-before case in the sweep.
- **Type consistency:** `corridorThirdRoomCrossings(layout, scene): number` and verdict key `crossings` are used identically in Tasks 2 and 3; a missing `crossings` reads as 0.
- **Proportion:** three tasks; code bodies are left to the implementer.
