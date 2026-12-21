# Troop Movement: The Other Segments Follow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a troop's one combatant moves (AI Stride, a player's drag, a GM drag), the other segment tokens translate with it, re-seated when blocked, with a GM-only reshape toggle (#3512).

**Architecture:** New pure `scripts/troop-movement.mjs` (`planFollow`, `isContiguous`, the re-seat search) plus an active-GM `updateToken` handler and a token-HUD toggle in the same file, registered from `module.mjs` through `safeRegister`. Followers move with `teleport: true` and an `fromTroopFollow` option so the hook never re-enters. Nothing in `scripts/dungeon-combat.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-troop-movement-follow-design.md` (Refs #3512, #3495, #2530)

**Depends on:** #3495's token-less combatant, worker PR #3511 (OPEN when this plan was written). The tests here use the token-less combatant shape (`flags.pf2e.troop` the id string on the combatant, no `tokenId`, `combatant.tokens` every segment). The worker reads what #3511 merged (`troop-combatants.mjs`: `troopIdOf`, `troopKeyOf`, `combatantForToken`) before starting and does not start before it merges.

## Global Constraints

- `scripts/dungeon-combat.mjs` is frozen (#2388): no edits.
- Foundry 14 only. Hooks register from `module.mjs` via `safeRegister`; the handler runs on the active GM only (`isActiveGmClient` from `combat-primitives.mjs`).
- v14 `updateToken` fires at move start with the OLD position: read the destination from `changes.x`/`changes.y` and the origin from `token._source`/the `from` the module's `token-destination.mjs` (`noteArrival`/`positionOf`, #3178) already records; do not read `doc.x` as the destination.
- RAW (pf2e `TroopMovement`, NPC Core pg 231): the others follow and none moves farther than the mover. Segments are 10-foot squares and must stay contiguous: 5 ft of shared edge, diagonal adjacency does NOT count.
- Followers trigger no reactions and pay no terrain cost; out of combat there is no follow.
- Followers move with `{ teleport: true, fromTroopFollow: true }` (#141: an ordinary update is wall-collision constrained).
- Agents never bump `module.json`. Local tests are targeted: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` plus the whole-`scripts/` scan guards (`grep -l readdirSync tests/*.test.mjs`, about 31 files).
- Live checks belong to the ops-verifier in the zz scratch scope (`noRewards`, `holdAi`).

## Live data shape

| Field | Live shape | Compendium / on-disk | How checked |
|---|---|---|---|
| token `flags.pf2e.troop` | object `{ id, linked? }` | same | `troop-combatants.mjs` `troopIdOf` (#3495) |
| combatant `flags.pf2e.troop` | id string; combatant has NO `tokenId` | absent | PR #3511 body (live probe, v0.134.467) |
| `combatant.token` | pf2e getter: the first segment token; changes when that segment dies | n/a | PR #3511 body |
| `combatant.tokens` | every segment, no duplicate (token-less shape) | n/a | PR #3511 body; `troopTokens` (`troop-segments.mjs:63`) |
| `updateToken` `changes` | partial `{ x?, y?, ... }` in pixels; options carry `teleport` and anything the module adds | n/a | existing `updateToken` handlers (`troop-defence-hooks.mjs`) |
| token `width`/`height` | grid units (a segment is 2 wide, 2 high) | scene token source | `tokenCell`/`footprintCells` in `combat-primitives.mjs` |
| `scene.tokens`, `combat.combatants` | Foundry Collections (`Array.from`) | n/a | existing readers |

The new tests give segments the live token-document shape (object flag, pixel `x`/`y`, `width: 2`) and the combatant the token-less string shape, beside a plain Array case.

## Review Focus

- A diagonal-only layout: a cell set joined only at corners is NOT contiguous and the re-seat must not produce one.
- The follower's own `updateToken`: it must not re-trigger (`fromTroopFollow` option), and a mover re-fired by a wall-constrained write must not double-move the others.
- A move of zero squares, or a change that touches only elevation/rotation: no follow.
- Another troop's segment or a creature in a translated cell: treated as blocked, re-seated.
- No legal layout: nothing moves, the GM gets a whisper, the mover's move stands.
- A dead or defeated segment: not moved, not counted as a segment (read `troopTokens` at the time of the move).
- A troop whose reshape toggle is on: no follow, and the toggle clears at turn end so it cannot stick.

---

### Task 1: The pure planner (`planFollow`, `isContiguous`, re-seat search)

**Files:**
- Create: `scripts/troop-movement.mjs`
- Test: `tests/troop-movement-plan.test.mjs`

**Interfaces:**
- Produces (pure, no Foundry import, never throw):
  - `isContiguous(cells: Array<{ gx, gy, gw, gh }>): boolean` true when the footprints form one group sharing at least one full grid edge between neighbours (4-neighbour; corner contact does not join); an empty list or a single footprint is contiguous.
  - `planFollow({ segments, moverId, from, to, blocked }): { ok: boolean, moves: Array<{ id, gx, gy }>, reason?: "noLayout" }` where `segments` is `Array<{ id, gx, gy, gw, gh }>` (the mover included, already at `from`'s side), `from` and `to` are `{ gx, gy }` of the mover, and `blocked(cell: { gx, gy, gw, gh }, id): boolean` answers wall, occupant or off-map for a footprint. Every non-mover segment gets the mover's displacement `(to - from)`. A translated footprint that is `blocked` is re-seated by a search: a free footprint edge-adjacent to an already-placed segment, no farther (Chebyshev squares) from the segment's origin than the mover's displacement, minimising the total movement of the troop, with the whole result contiguous (`isContiguous`). When no legal layout exists: `{ ok: false, moves: [], reason: "noLayout" }`. A zero displacement returns `{ ok: true, moves: [] }`.
- Consumes: nothing.

- [ ] **Step 1: Write the failing tests** in `tests/troop-movement-plan.test.mjs`: (a) a 4-segment troop in a 2x2 block of 2x2 footprints, mover moves 3 squares east, nothing blocked: three `moves`, each `gx + 3`, `isContiguous` of the result true; (b) one translated cell blocked: that segment is re-seated edge-adjacent to a placed one, the layout is contiguous, and its move is no farther than 3 squares; (c) every candidate blocked: `{ ok: false, reason: "noLayout", moves: [] }`; (d) `isContiguous`: two footprints touching only at a corner is false, sharing an edge is true, an L of three is true, an empty list is true; (e) a re-seat that would only be diagonal-adjacent is rejected; (f) zero displacement: `{ ok: true, moves: [] }`; (g) determinism: the same input twice gives the same moves (ties broken by lowest id, then row-major).
- [ ] **Step 2: Run** `npx vitest run tests/troop-movement-plan.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `isContiguous` (flood fill over footprint edge-sharing) and `planFollow` (translate; for each blocked segment search candidates in rings out to the mover's distance, pick the placement minimising total movement subject to the contiguity of the whole result; bounded search, the troop is at most a handful of segments).
- [ ] **Step 4: Run** the file. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#3512): troop movement planner`.

### Task 2: The follow hook, wiring to the board

**Files:**
- Modify: `scripts/troop-movement.mjs` (add `followTroop`, `registerTroopMovementHooks`), `scripts/module.mjs` (call it through `safeRegister`)
- Test: `tests/troop-movement-follow.test.mjs`

**Interfaces:**
- Produces:
  - `async followTroop(tokenDoc, changes, options, deps): { moved: number, reason?: string }` runs the follow for a moved troop segment: bails (`moved: 0`, a `reason`) unless `changes` has `x` or `y`, `options?.fromTroopFollow` is not set, `deps.isActiveGm()`, the token carries a troop id, the scene has a module combat with a troop combatant for that id (`combatantForToken` from `troop-combatants.mjs`), and the reshape flag is off for that troop. Builds `segments` from `troopTokens(combatant)` excluding defeated segments, converts pixels to cells with the scene's `grid.size`, builds `blocked` from `sceneWallBlockedEdges(combat)`, `cellOccupied` over every OTHER token footprint on the scene and the scene bounds, calls `planFollow`, then `token.update({ x, y }, { teleport: true, fromTroopFollow: true })` for each move. On `noLayout` it whispers the GM (a chat message to GMs naming the troop) and moves nothing. Never throws; failures are logged.
  - `registerTroopMovementHooks(Hooks, deps)` registers `updateToken` (calls `followTroop`), `renderTokenHUD` (the toggle, Task 3) and `updateCombat` (the turn-end clear, Task 3).
- Consumes: `planFollow`, `isContiguous` (Task 1); `troopTokens` (`troop-segments.mjs`); `combatantForToken`, `troopIdOf` (#3495); `sceneWallBlockedEdges`, `cellOccupied`, `tokenCell`, `isActiveGmClient` (`combat-primitives.mjs`); the destination helper of `token-destination.mjs` (read its API first).

- [ ] **Step 1: Write the failing tests** (fake scene with Collection-like tokens, a token-less troop combatant): the mover (a 2x2 segment) moves 3 squares east: the other three tokens receive `update` calls with the translated pixel `x`/`y` and options `{ teleport: true, fromTroopFollow: true }`; the mover itself is never updated; a call carrying `fromTroopFollow` does nothing; a change with only `elevation`: nothing; a non-GM client: nothing; no combat on the scene: nothing; a non-troop token: nothing; a blocked translated cell: that follower is re-seated and the layout stays contiguous; `noLayout`: no update, one whisper to the GM; a defeated segment is not moved; a throwing `update` is swallowed and the remaining followers still move.
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement** `followTroop` and `registerTroopMovementHooks`; in `module.mjs` add `Hooks.once("ready", () => safeRegister("registerTroopMovementHooks", () => registerTroopMovementHooks(Hooks, { isActiveGm: isActiveGmClient, ... })))` beside the other troop hook registration.
- [ ] **Step 4: Run** the file, `tests/troop-*.test.mjs`, and the whole-`scripts/` scan guards. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#3512): the other troop segments follow the mover`.

### Task 3: The reshape toggle and architecture docs

**Files:**
- Modify: `scripts/troop-movement.mjs` (add `isReshaping`, `setReshaping`, `handleReshapeHud`, `clearReshapeAtTurnEnd`), `lang/en.json` (one additive key `PF2EDC.TroopMovement.ReshapeButton`: "Reshape troop (no follow)"), `docs/architecture.md`
- Test: `tests/troop-movement-reshape.test.mjs`

**Interfaces:**
- Produces: `isReshaping(combat, troopId): boolean` (a combat flag `troopReshape`: Array of troop ids); `async setReshaping(combat, troopId, value, { isGM }): boolean` (GM only, false for a non-GM); `handleReshapeHud(app, element)` (a GM-only `renderTokenHUD` button on a troop segment token, `aria-pressed` reflecting the state, the pattern of `handleWillingHud` in `willing-signal.mjs`); `async clearReshapeAtTurnEnd(combat, changes, deps): number` clears the flag when the turn or round changes (active GM, module combats only, never throws).
- Consumes: `followTroop` reads `isReshaping` (Task 2).

- [ ] **Step 1: Write the failing tests**: `setReshaping` as GM writes the flag and `isReshaping` reads true; non-GM returns false and writes nothing; `followTroop` with the flag on moves nobody; the HUD button appears only for a GM on a troop segment token, not on a non-troop token, and a click flips `aria-pressed`; a turn change clears the flag and the next move follows again.
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement** the four functions and the lang key; `registerTroopMovementHooks` wires `renderTokenHUD` and `updateCombat` to them.
- [ ] **Step 4: Run** the three new files, `tests/troop-*.test.mjs`, the lang-key guards, and the whole-`scripts/` scan guards. Expected: PASS.
- [ ] **Step 5: Architecture docs.** Run the `update-architecture-docs` skill: add a `#3512` paragraph to `docs/architecture.md` (`troop-movement.mjs`, imported by `module.mjs`; it imports `troop-segments.mjs`, `troop-combatants.mjs`, `combat-primitives.mjs`, `token-destination.mjs`; the `GROUPS` entry). The Mermaid block and `docs/dungeon-combat-clusters.md` are generated: never edit them.
- [ ] **Step 6: Commit** `feat(#3512): troop reshape toggle, architecture docs`.

## Gate

- Tests: the three new test files, `tests/troop-*.test.mjs` and every whole-`scripts/` scan guard pass locally; CI `test` is green.
- Architecture: Task 3 Step 5 updates `docs/architecture.md`; the architecture-doc test and the `GROUPS` list stay in step with the new imports.
- Deployment impact: world reload.
- Live check (ops-verifier, zz scratch scope, `noRewards` + `holdAi`): on the Oprak Firestorm Battalion, an AI Stride moves all four segments together and they stay contiguous; a GM drag of one segment moves the others; a drag into a wall re-seats the followers; with the reshape toggle on, a drag moves only that segment, and the toggle clears at turn end.
- Blocked until #3511 merges.

## Self-review

- Spec coverage: planner and contiguity (Task 1), one trigger for every driver, teleport and no re-entry, blocked re-seat, no-layout whisper (Tasks 1, 2), reshape toggle that clears at turn end (Task 3), reuse of `troopTokens` and the stride planner's blocked-cell helpers, no frozen-file edits (Task 2), architecture (Task 3).
- Types: `planFollow`, `isContiguous`, `followTroop`, `registerTroopMovementHooks`, `isReshaping`, `setReshaping`, `handleReshapeHud` and `clearReshapeAtTurnEnd` are named the same in every task.
