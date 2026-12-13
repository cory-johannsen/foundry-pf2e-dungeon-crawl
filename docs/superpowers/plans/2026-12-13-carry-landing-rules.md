# Landing Rules For A Released Carried Creature Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a carried creature is released in the air, a `water` Terrain Region on its landing square makes the fall 20 ft shorter (down to no fall), and a creature on the landing square makes a DC 15 Reflex save and takes bludgeoning damage by degree from the faller's fall damage.

**Architecture:** `settleCarry` (`scripts/dungeon-strike-riders.mjs`) already reads the fall (`carryFall`), restores elevation and calls `applyCarryFall` (#1868). A new pure `softLandingFeet(feet, kinds)` shortens the fall when the landing square is water; a second registry callback `setCarryLandingApplier` (the same registry pattern as `setCarryFallApplier`, so the riders file still does not import combat code) lets `dungeon-combat.mjs` run the save and damage on the occupant, registered beside `registerCarryFallApplier`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-carry-landing-rules-design.md`; builds on #1868 (`docs/superpowers/plans/2026-12-12-carry-release-fall-damage.md`).

## Global Constraints

- Order inside `settleCarry`, each step isolated (a failure is logged with `console.error`, the GM gets a "resolve by hand" whisper, the release is never undone): (1) read the fall BEFORE the elevation is restored (unchanged), (2) restore elevation (unchanged), (3) the soft-landing reduction on the fall distance, (4) the faller's fall damage and Prone (unchanged `applyCarryFall`, now fed the reduced distance), (5) the landing-on-a-creature save and damage.
- Soft landing: when `terrainAt(scene, { x, y, elevation: restoreElevation }).kinds` (from `scripts/terrain.mjs`, read at the centre of the landing square the way `makeTerrainContext` builds its point) contains `"water"`, the fall distance is `max(0, feet - 20)`; then `fallDamage` (`feet > 5` gives `floor(feet / 2)`) applies as before, so a 15 ft drop does nothing and a 30 ft drop is treated as 10 ft (damage 5). Every water Region counts as at least 20 ft deep (no depth model); the 30 ft intentional-dive reading never applies. The GM whisper says "soft landing: water, fall reduced by 20 ft". A non-water landing is unchanged.
- Landing on a creature: another, living, non-captive combatant whose token footprint overlaps the landing square (the captive's own cell) and whose elevation is within 5 ft of `restoreElevation`, other than the carrier. It rolls a DC 15 Reflex save (`rollSaveWithReactions(combat, faller, occupant, "reflex", 15)`, so reactions apply); damage is bludgeoning of the faller's computed `fall.damage` (after the soft-landing reduction) by degree: critical success none, success a quarter (rounded down), failure half (rounded down), critical failure the full amount. Applied through the same path as `applyFallToCombatant` (a `DamageRoll`, `actor.applyDamage`, `applyDefeatIfReducedToZero`) with no Prone. A missing save result or a thrown error becomes a GM "resolve by hand" note. When the faller's fall damage is 0 (a short or fully cushioned fall) nobody is landed on.
- The faller's own fall damage and Prone stay as #1868 has them.
- Left out: soft substances other than water (no Terrain kind), a water depth model.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2220, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium has no fields here (it is token and Region state); shapes from the module's own sources, confirmed by Task 2 Step 1 (the worker's read-only live check).

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| `captive.token.elevation` | n/a | Number on the TokenDocument (Task 1 reads it before restore, as `settleCarry` does) |
| `carry.restoreElevation` | n/a | Number stored in the grab record's carry block (flag data) |
| landing Terrain | n/a | `terrainAt(scene, point).kinds` is a **Set** of strings (`kinds.add(system.kind)`), not an Array; `zones` an Array of objects; scene `regions` a Collection (`.contents`) |
| token footprint | n/a | `token.x`, `token.y` (px), `width`, `height` (grid units) on the TokenDocument; grid size from `combat.scene.grid.size` |
| save result | n/a | `rollSaveWithReactions` resolves to an outcome string (`"criticalSuccess"`, `"success"`, `"failure"`, `"criticalFailure"`) or `null` |
| fall | n/a | `fallDamage(feet)` returns `{ formula, damage, damageType: "bludgeoning", prone }` (Number damage) |

Type branches: water vs non-water vs no Terrain at all (`makeTerrainContext` null path: scene has no terrain Regions); occupant present vs absent vs at a different elevation; the four save degrees; missing save result; a failing step. Each is in the tests, with the Set shape for `kinds`.

## Review Focus

- A 15 ft drop over water causes no damage and no Prone; a 30 ft drop over water takes the 10 ft figure (Task 1).
- A non-water landing is exactly as #1868 left it (Task 1).
- The occupant takes none/quarter/half/full by degree and the faller still takes its own damage and Prone (Task 2).
- No occupant, an occupant at another elevation, or the carrier itself on the square does nothing (Task 2).
- A throwing save or applier never undoes the release and leaves a GM note (Task 2).

## Planner findings

- `terrainAt(...).kinds` is a **Set**; the tests must use a Set, not an Array.
- `settleCarry` already reads the fall before restoring elevation, so the landing square is the captive's own cell at `restoreElevation`; no extra position lookup is needed.
- The landing save needs `rollSaveWithReactions`, which lives in `dungeon-combat.mjs`; the riders file must not import it, so the second registry callback mirrors `setCarryFallApplier` (registered at `ready` in `registerCarryFallApplier`).
- Importing `scripts/terrain.mjs` into the riders file adds one edge to `docs/architecture.md`; Task 2 runs `update-architecture-docs` and records the result.

---

### Task 1: The soft landing

**Files:**
- Modify: `scripts/dungeon-strike-riders.mjs` (`softLandingFeet`, `applyCarryFall` caller in `settleCarry`)
- Test: `tests/dungeon-strike-riders.test.mjs` (or the file #1868 added; name it in the PR)

**Interfaces:**
- Produces: `export function softLandingFeet(feet, kinds) => number`: `max(0, feet - 20)` when `kinds` (a `Set` or an Array) includes `"water"`, else `feet`; non-finite input gives 0. Pure.
- `settleCarry` computes `landingKinds` once (the Terrain kinds at the captive's cell centre at `restoreElevation`, `new Set()` when the scene has no readable Terrain), passes `softLandingFeet(feet, landingKinds)` to `applyCarryFall`, and adds the soft-landing sentence to the whisper.

- [x] **Step 1: Write the failing tests:** `softLandingFeet(15, new Set(["water"]))` is 0; `(30, new Set(["water"]))` is 10; `(30, new Set(["lava"]))` is 30; Array input works; `(NaN, ...)` is 0. A `settleCarry` test with a water Region at the landing cell (Region fixture with `behaviors` as a Collection-shaped `{ contents }`, `testPoint` true, behavior `type: "pf2e-dungeon-crawl.terrain"`, `system.kind: "water"`): a 15 ft release applies no damage and no Prone; a 30 ft release applies 5 damage and Prone; a release over no Region applies the full #1868 figure; an unreadable scene (no `regions`) falls back to the unreduced fall.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/dungeon-strike-riders.test.mjs` FAIL.
- [x] **Step 3: Implement** in `scripts/dungeon-strike-riders.mjs` (import `terrainAt` from `./terrain.mjs`; the point is the cell centre `{ x: gx * gridSize + gridSize / 2, y: ..., elevation: restoreElevation }`, as `makeTerrainContext` builds it).
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2220): water softens a released carried creature's fall`.

---

### Task 2: Landing on a creature, architecture and version

**Files:**
- Modify: `scripts/dungeon-strike-riders.mjs` (`setCarryLandingApplier`, `applyLandingOnCreature`, `settleCarry`), `scripts/dungeon-combat.mjs` (`applyLandingOnCombatant`, `registerCarryFallApplier`), `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/dungeon-strike-riders.test.mjs`, `tests/dungeon-combat-carry-landing.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `setCarryLandingApplier(fn)` with `fn(combat, faller, occupant, fall) => Promise<void>`; `applyLandingOnCombatant(combat, faller, occupant, fall)` in `dungeon-combat.mjs` (the DC 15 Reflex save and the by-degree damage; returns nothing; throws on failure so the riders file isolates it). `settleCarry` finds the occupant (living, not the captive, not the carrier, footprint overlapping the landing cell, elevation within 5 ft of `restoreElevation`) after the faller's own fall damage.

- [x] **Step 1 (live gate, worker, read-only):** on the live world confirm a Terrain water Region's `behaviors` entry (`type`, `system.kind === "water"`) and `terrainAt(...).kinds` is a Set; print a token's `elevation`, `x`, `y`, `width`, `height`; confirm `rollSaveWithReactions` returns an outcome string for a PC target and an NPC target (read-only call with a non-mutating DC check, or the existing Ostovite save as a reference). Record on the ticket. (Done partially: no water Region or running combat exists on the live world, so only token/Region-collection shapes were read; see the PR notes.)
- [x] **Step 2: Write the failing tests:** an occupant on the landing cell at the same elevation rolls DC 15 Reflex (`rollSaveWithReactions` called with `"reflex"`, 15); critical success takes 0, success a quarter, failure half, critical failure the full fall damage, using a 30 ft fall (damage 15: 0, 3, 7, 15); the soft-landing reduction applies first (a 30 ft water fall is damage 5: quarter 1); no occupant, an occupant 10 ft above or below, the carrier on the cell, and a defeated creature each cause no save; a `null` save result posts a GM "resolve by hand" note and does not throw; the applier throwing is logged and the release stands (elevation restored, faller damaged); a zero-damage fall skips the occupant. Fixtures give tokens the live shape (TokenDocument-like `x`, `y`, `width`, `height`, `elevation`) and the save result a string.
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement.** Register the landing applier in `registerCarryFallApplier`. Run `update-architecture-docs` (expected: the `dungeon-strike-riders.mjs` to `terrain.mjs` edge is new; record it in `docs/architecture.md` in the same PR).
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/dungeon-strike-riders.test.mjs tests/dungeon-combat-carry-landing.test.mjs` and the #1868 fall tests (name the real file); PASS; one full suite on the branch before the PR. (Skipped: #2386 assigns versions at merge.)
- [ ] **Step 6: Commit** `feat(#2220): landing on a creature and water landings for released carried creatures (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2220, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** one new import edge (`dungeon-strike-riders.mjs` to `terrain.mjs`); Task 2 updates `docs/architecture.md` through `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** release a carried creature over a water Region (a 30 ft drop does 5 damage, a 15 ft drop none) and over another creature (that creature saves at DC 15 and takes none/quarter/half/full of the fall damage while the faller still takes its own).
- **Owner-review points:** every water Region counts as at least 20 ft deep, so a GM-drawn shallow pool still softens a fall; the occupant test uses the same cell and an elevation within 5 ft (the spec does not state the elevation tolerance).
