# Lava Damage for a Creature on a Liquid Surface Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A creature that can stand on liquids in general may cross lava and takes Minor fire heat at the start of its turn there; a creature immersed in lava takes Massive fire damage each turn; nothing else may walk on lava.

**Architecture:** `water-walking.mjs` gains `walksOnLiquid(actor)` beside `walksOnWater`; `terrain-modes.mjs` lets a liquid-walker's land move cross `lava` too; a new leaf `scripts/lava-surface.mjs` applies the start-of-turn damage; two world settings hold the dice; a scan guard keeps `lava` impassable to every other mover.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-lava-surface-damage-design.md` (Refs #3472, #3258, #3385, #3448).

**Depends on:** nothing blocking. The damage wants #3385's area option only if the GM marks the lava area; #3385's code may not have merged, so apply it only when `areaDamageOptionsFor` exists (a dynamic check is not needed: add no option now, and the GM-marked-area case waits for #3385; say so in the PR).

## Global Constraints

- Rules (GM Core, Lava Flows): lava "emanates heat that deals minor fire damage even before it comes into contact"; "immersion in lava deals massive fire damage each round". Environmental Damage ranges: Minor 1d6-2d6, Massive 16d6-24d6. The text gives no save, no contact distance and no interval.
- **Defaults (owner-approved specifier calls):** heat **2d6** fire, immersion **20d6** fire, at the **start of the creature's turn**, automatic (no save). Adjustable by world settings `lavaHeatDice` and `lavaImmersionDice` (strings like `2d6`, validated as a single `NdM` term; an invalid value falls back to the default with a console warning). Fire immunity and resistance apply through the normal damage path (never bypassed).
- **Who may cross lava:** `walksOnLiquid(actor)`: the Water Walk spell entry (`isConstantWaterWalk`, `water-walking.mjs`) and any reviewed passive whose own pack text says "other liquids". **The pack text decides, not the name:** Bog Strider's Water Stride and the Quoppopaks' Water Glide say "water or other liquids" (hashes `1d2a1f395f16c7` and `17c411e673f54d`), but the Tok-Nikrat Scouts' Water Stride ("stride over watery surfaces, ignore difficult terrain caused by water or swamps") does not (its hash is the other Water Stride entry; the implementer reads each hash's text from the pack and records which are liquid). A creature that only `walksOnWater` stays barred from lava; a flier crosses by its flying mode and takes only the heat. The Marvelous Mount's `walkOnWater` flag is water only.
- **Immersion:** a creature forced into lava, or whose liquid-walking ends while it stands on it, is immersed (Massive damage each turn start). The module detects "standing on a lava square without `walksOnLiquid` and not flying" at turn start; how it got there is not tracked.
- **Heat before contact:** nothing automated; a lava region's card says "lava emanates minor fire heat at a distance the GM sets".
- A whole-`scripts/` scan guard: no mover other than `walksOnLiquid` or flying may treat `lava` as walkable (`terrain-modes.mjs` land/climb `blockedBy` keep `lava`).
- `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| water walkers | `walksOnWater(actor)`: flag `walkOnWater` via `getFlag`, pinned passives (action items with `slug` and `descriptionHash`), constant spell entry (`type: "spell"`, `slug: "water-walk"`, name "(Constant)") | pack Water Stride / Water Glide texts (read at planning, quoted above) | water-walking.mjs:35-60 |
| terrain | `terrainAt(scene, { x, y, elevation })` returns `{ kinds: Set, ... }`; `makeTerrainContext(scene, gridSize).at({gx,gy}, elevation, mode)` returns `{ kinds, difficulty, zones }` | n/a | terrain.mjs:56,103 |
| mode rules | `land: { blockedBy: ["water","lava","chasm","climbable","forbidden"] }`; `walksOnWater` removes `water` for land (terrain-modes.mjs:113) | n/a | terrain-modes.mjs:15,113 |
| turn start | `pf2e.startTurn` hook on the active GM's client (`module.mjs:2059`); fliers read via the actor's flying movement | n/a | module.mjs |

## Review Focus

- A Water Walk creature may enter lava; a Water-Stride-from-Tok-Nikrat or a plain water-walker (a rank-3 Marvelous Mount) may not; Bog Strider (text says "other liquids") may.
- The liquid-walker takes 2d6 fire at the start of its turn on lava; a creature not walking on liquids that stands in lava takes 20d6; a fire-immune creature takes none; fire resistance reduces it.
- A flier over lava takes only the heat (2d6), not the immersion.
- A turn start off lava does nothing; a creature standing next to lava is untouched (no heat before contact automated).
- The two settings change the dice; an invalid setting falls back to the default.
- The scan guard fails if a mover other than a liquid-walker or flier gains passage through `lava`.

## File Structure

- Create `scripts/lava-surface.mjs`, `tests/lava-surface.test.mjs`, `tests/lava-walkability-guard.test.mjs`.
- Modify `scripts/water-walking.mjs` (`walksOnLiquid`, header), `scripts/terrain-modes.mjs:113`, `scripts/module.mjs` (settings and the start-turn call), `docs/architecture.md`, GROUPS.

---

### Task 1: Who may cross lava

**Files:** Modify `scripts/water-walking.mjs`, `scripts/terrain-modes.mjs`; Test `tests/lava-surface.test.mjs` (the walker cases) and the existing `tests/water-walking*.test.mjs`, `tests/terrain-modes*.test.mjs`.

**Interfaces:**
- Produces: `walksOnLiquid(actor): boolean` (the constant Water Walk entry, plus pinned passives marked `liquid: true` in a new `LIQUID_PASSIVES` list of `{ slug, descriptionHash }` for the texts that say "other liquids"; false for `walkOnWater`-flag-only creatures); `terrain-modes.mjs` removes `lava` from a land move's `blockedBy` when `walksOnLiquid(actor)`.

- [x] **Step 1: Write the failing tests** (live-shaped NPC: spell item `type: "spell"`, `slug: "water-walk"`, name "Water Walk (Constant)" as the module reads it; action items with the real pinned hashes): a Water Walk creature's land move enters a lava cell; a Bog Strider and a Quoppopak (their hashes) enter lava; a Tok-Nikrat-text Water Stride and a `walkOnWater`-flag mount do not (their land move is still blocked by lava) but still cross water; a plain creature does not.
- [x] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/lava-surface.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement** `walksOnLiquid` and the `terrain-modes.mjs` change; correct the header comment. Before pinning, read each `WATER_PASSIVES` hash's real pack text (the three listed hashes) and put into `LIQUID_PASSIVES` exactly those whose text says "other liquids"; record the result in the PR body.
- [x] **Step 4: Run to verify pass:** the new test, `tests/water-walking*.test.mjs`, `tests/terrain-modes*.test.mjs`, `tests/submerged-regions*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `git commit -m "feat(#3472): creatures that walk on liquids may cross lava"`.

### Task 2: The damage, the settings and the guard

**Files:** Create `scripts/lava-surface.mjs`, `tests/lava-walkability-guard.test.mjs`; Modify `scripts/module.mjs`; Test `tests/lava-surface.test.mjs`.

**Interfaces:**
- Produces: `lavaDiceFrom(setting, fallback): string`; `lavaDamageFor(actor, kinds): { formula, kind: "heat"|"immersion" } | null` (kinds the terrain kinds at the token; null with no `lava`; heat for a `walksOnLiquid` or flying creature, immersion otherwise); `onLavaTurnStart(combatant, deps = {}): Promise<void>` (rolls the formula as fire damage through the shared damage path and posts one card; never throws); world settings `lavaHeatDice` (default `2d6`) and `lavaImmersionDice` (default `20d6`) registered in `module.mjs`, config true, GM-editable.

- [x] **Step 1: Write the failing tests** (live-shaped: a Water Walk NPC and a plain NPC with `system.attributes.immunities`/`resistances` Arrays as live, a scene with a `lava` region, a flier with a fly speed in `system.attributes.speed.otherSpeeds`): the Water Walk creature takes 2d6 fire at its turn start on lava; a plain creature on lava takes 20d6; a fire-immune creature takes none (the damage path applies immunity, assert via the recorded applyDamage args with `fire` typed damage and no `skipIWR`); a flier over lava takes 2d6 only; turn start off lava does nothing; each setting changes the dice and an invalid value falls back; the guard test reads `terrain-modes.mjs` and asserts `lava` stays in the `blockedBy` lists for `land` and `climb` and appears in `walksOnLiquid`-gated code only.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/lava-surface.test.mjs tests/lava-walkability-guard.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the module and wire it: register the two settings and call `onLavaTurnStart` from the existing `pf2e.startTurn` hooks area in `module.mjs` (a new `Hooks.on("pf2e.startTurn", ...)` with the active-GM gate the neighbours use). Use the shared damage path the module uses for ongoing damage (read how `applyErosionAuraTurnStart` applies its roll, `dungeon-combat.mjs:6763`, and reuse the same applier through the deps bag; do not edit `dungeon-combat.mjs`). Add the lava region card line ("lava emanates minor fire heat at a distance the GM sets") where the lava terrain is described to the GM; find it with `grep -rn "lava" lang scripts`.
- [x] **Step 4: Run to verify pass:** the two new tests, the existing terrain, water-walking and submerged tests, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [x] **Step 5: Architecture docs** via `update-architecture-docs`: `lava-surface.mjs` imported by `module.mjs`, importing `water-walking.mjs` and `terrain.mjs`; GROUPS and prose; no Mermaid edit.
- [x] **Step 6: Ops-verifier live check (DEFERRED to ops-verifier, not run by the worker) (zz scratch scope, `noRewards`, `holdAi`):** a scratch lava region with a Water Walk creature, a Bog Strider and a plain creature: the first two cross, the plain one is blocked; the Water Walk creature's turn start deals 2d6 fire, and a creature placed in the lava by hand takes 20d6.
- [x] **Step 7: Commit** `git commit -m "feat(#3472): lava heat and immersion damage at turn start"`.

## Gate

- Targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: `walksOnLiquid` with the pack text deciding (Task 1; **this departs from the spec's expectation that Water Stride and Water Glide stay water-only: the pack texts for Bog Strider and the Quoppopaks say "other liquids", so they are liquid walkers; only a text without "liquid" stays water-only**); heat 2d6 and immersion 20d6 with the two settings (Task 2); fliers take the heat only; fire immunity through the normal path; no automated pre-contact heat plus the card line (Task 2); the scan guard (Task 2); the seven spec tests (Tasks 1-2). #3385's area option is deferred until its code merges.
- Left to code reads at implementation: which of the three `WATER_PASSIVES` hashes say "other liquids", the shared damage applier to reuse, how a flier is read, and where the lava card text lives.
- Types: `walksOnLiquid`, `LIQUID_PASSIVES`, `lavaDiceFrom`, `lavaDamageFor`, `onLavaTurnStart` and the two setting keys are named the same in every task.
