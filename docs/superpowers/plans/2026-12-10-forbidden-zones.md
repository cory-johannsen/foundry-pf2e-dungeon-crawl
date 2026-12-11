# Disallowed (Forbidden) Zones on Battle Maps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM can draw a Region with this module's Terrain behavior, kind `forbidden`, over a map's solid art-only areas, and AI-controlled combatants (and module placements) never enter it.

**Architecture:** `forbidden` joins `TERRAIN_KINDS` (`scripts/terrain.mjs`) and the behavior's choices (`scripts/terrain-region-behavior.mjs`); `MODE_RULES` (`scripts/terrain-modes.mjs`) bars it in every mode; `terrainAt` records each zone's `regionId` so `buildCellCost` can leave the zone a mover starts inside passable. The existing `buildMoverCellCost` path already feeds every AI move through `findPath`. The module's placement sites (teleport, push and pull, carry-adjacent squares, summon squares) get a shared `forbiddenAt(cell)` check. No new file.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-forbidden-zones-design.md` (#1843; template defaults are #1928)

## Global Constraints

- `forbidden` is in `blockedBy` for land, climb, fly, swim and burrow, so `buildCellCost` returns `Infinity` for it in every mode. For climb, `enterableIf: "climbable"` must NOT rescue a forbidden cell; for swim the `onlyIn: "water"` rule is overridden (a forbidden cell inside a water Region is still barred). The check order in `costOfCell` puts forbidden first.
- Mode-scoped zones (`appliesToModes`) are pure cost zones today; a `forbidden` zone ignores `appliesToModes` (the behavior's schema offers no such field for it, and a stray value must not turn a barrier into a cost).
- Starting inside: a mover standing in a forbidden zone may leave it. `buildCellCost` takes `startCell`; every forbidden zone containing `startCell` (by `regionId`) is passable for that move; every other forbidden zone stays barred. The mover's whole footprint at the start counts for a large creature.
- Players are unchanged: no restriction and no warning on player drags. No module overlay.
- A forced move stops at the last allowed cell, as it does at a wall; a teleport or summon destination in a forbidden cell is never chosen; the carry-adjacent search treats it as not free.
- A route that only a forbidden zone cuts off reports `blocked-by-terrain` with `terrainKind: "forbidden"` (the existing #973 path); the AI log's `gmNote` for that status says the target was unreachable because of a forbidden zone when `terrainKind === "forbidden"`.
- Out of scope: default zones for generated templates (#1928), overlays, player warnings. `TERRAIN_KINDS` in `scripts/npc-prose-table.mjs` (the `onTerrain:` requirement vocabulary) is a separate list and is not changed.
- Foundry 14 only. Deployment impact: none. Architecture impact: none (no new file or import edge).
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **Zone identity.** `terrainAt` zones carry no region id today; Task 1 adds `regionId: region.id` to each zone object (additive, other readers ignore it).
- **Placement-site inventory (builder confirms and extends; each gets a test):**
  - `planNpcTeleport` candidates (`dungeon-combat.mjs` near line 15649) and the placement writes at lines 18002 and 21415 (`{ teleport: true }` token updates).
  - Forced movement: `pushTokenAway`/`planStraightLine` through `forcedMoveContext` (near line 11819, its `isBlocked` and `occupants`) and `pullTokenToward` (near line 10689).
  - Carry-adjacent squares: `finishCarry`'s `isFree` (near line 15227).
  - Summon squares: the near-spot search `spawnCreatures`/`freeSpot` use for summons (`scripts/foundry-api.mjs`, `scripts/placement.mjs`), reached from `executeNpcSummonCandidate`.
  - Other `{ teleport: true }` writers: `scripts/mount.mjs:108`, `scripts/dungeon-scene.mjs` (scene-build placement: out of scope, generation is #1928), `scripts/dungeon-follow.mjs` (marching/follow movement of players: out of scope, players are unrestricted).
  The shared helper is `forbiddenCellChecker(combat)`: returns `(cell, footprint) => boolean`, built from `makeTerrainContext`, `null` fast path when the scene has no terrain Regions.
- **Why blocked-by-terrain already works:** `planPostureWalk` re-plans ignoring terrain and reports `blocked-by-terrain` with the first Infinity cell's kind (`blockingTerrainKind`), which reads kinds from the scene, so `forbidden` flows through unchanged.

## Review Focus

- A mover starting inside a zone with a second, separate forbidden zone adjacent: leaves its own zone but cannot enter the other.
- A flyer, swimmer and burrower each blocked by a forbidden Region over their medium.
- A forbidden Region over water while a swimmer routes: barred.
- A Large mover whose footprint touches one forbidden cell: barred (worst-cell rule already in `buildCellCost`).
- A push that would end inside a zone stops one cell short; a push starting inside a zone moving to another cell of the same zone: allowed only if that is the zone it started in (forced moves use the same start rule).
- Scene with no terrain Regions: every code path is the literal no-cost-function path (unchanged).
- A malformed `forbidden` behavior (disabled behavior, unknown kind): ignored as today.

---

### Task 1: The kind, the mode rules and the start-inside rule

**Files:**
- Modify: `scripts/terrain.mjs` (`TERRAIN_KINDS` gains `"forbidden"`; zones gain `regionId`), `scripts/terrain-region-behavior.mjs` (choices follow `TERRAIN_KINDS`; confirm no extra edit is needed), `scripts/terrain-modes.mjs` (`MODE_RULES` and `buildCellCost`: `startCell`, forbidden-first), `lang/en.json` (the kind's display label if kinds are localized; check `PF2EDC.Region.Terrain.Kind` choices)
- Test: `tests/terrain-modes.test.mjs` (add), `tests/terrain.test.mjs` (add: `regionId`, unknown-kind handling)

**Interfaces:**
- Produces: `buildCellCost(terrainContext, mode, actor, elevation, { tokenId, footprint, startCell })`; zones `{ kind, regionId, ... }`.

- [x] **Step 1: Write failing tests:** `Infinity` for forbidden in each of the five modes (including climb with a `climbable` zone and swim in water); a path routes around a zone (use `findPath` with the cost function); a path exists from a start inside a zone and cannot enter a different forbidden zone; a footprint touching a zone is barred; `regionId` appears on zones.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/terrain-modes.test.mjs tests/terrain.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts lang tests
git commit -m "feat: a forbidden Terrain kind barred in every movement mode (Refs #1843)"
```

### Task 2: AI movement and the log note

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`buildMoverCellCost` passes `startCell: tokenCell(combatant.token, gridSize)`), `scripts/agent-action-display.mjs` (the `blocked-by-terrain` `gmNote` names a forbidden zone when `terrainKind === "forbidden"`; the worker finds how `terrainKind` reaches the display and passes it through)
- Test: `tests/dungeon-combat-terrain-forbidden.test.mjs` (new), `tests/agent-action-display.test.mjs` (add)

- [x] **Step 1: Write failing tests:** a posture walk toward a target behind a forbidden strip returns `blocked-by-terrain` with `terrainKind: "forbidden"`; a combatant standing in a zone walks out; a route around the zone is taken when one exists; the display note for `forbidden` names the zone and other kinds keep today's note.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-terrain-forbidden.test.mjs tests/agent-action-display.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify pass:** same command plus the existing terrain movement tests (`tests/dungeon-combat*terrain*.test.mjs`). Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: AI movement honors forbidden zones and explains the block (Refs #1843)"
```

### Task 3: Module placements skip forbidden cells

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (new `forbiddenCellChecker`; the sites in the planner inventory), `scripts/foundry-api.mjs`/`scripts/placement.mjs` only where summon placement lives (extend `freeSpot`'s `accept` predicate, which already exists for Large steeds)
- Test: `tests/dungeon-combat-forbidden-placements.test.mjs` (new)

**Interfaces:**
- Produces: `forbiddenCellChecker(combat): ((cell, footprint) => boolean) | null`.

- [ ] **Step 1: Write failing tests**, one per site: teleport never picks a forbidden destination; a push stops at the last allowed cell; a pull stops short of a zone; a carried captive is not placed in a zone (and the grab releases with the GM note when that leaves no open square); a summon spawns on the nearest non-forbidden square; a scene with no terrain Regions behaves exactly as before.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-forbidden-placements.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement**, recording the final site list in the PR body (every site checked, and any left out with the reason).
- [ ] **Step 4: Run to verify pass:** same command plus `tests/npc-carry-move.test.mjs` and the push/pull/teleport suites. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: teleport, push, carry and summon placements skip forbidden zones (Refs #1843)"
```

### Task 4: Full suite, version bump, PR

- [ ] **Step 1:** `npx vitest run` Expected: PASS.
- [ ] **Step 2:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 3: PR.** Body says "Refs #1843" (no closing keyword) and lists the placement sites. It needs a live check (draw a forbidden Region over an art-only wall, run a combat, confirm the AI paths around it), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open.
```bash
git add module.json
git commit -m "chore: bump module version for #1843"
```
