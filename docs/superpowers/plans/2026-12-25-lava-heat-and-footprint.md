# Lava Heat Before Contact, Elevation and Footprint Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lava surface damage (#3472) reaches creatures near the lava (a `lavaHeatFeet` world setting, default 5 ft), marks heat as area damage, treats a flier as airborne by token elevation rather than fly Speed, and counts a Large token's whole footprint (half or more of its squares in lava = immersed, some = heat). One plan, one PR for #3668 and #3669.

**Architecture:** `scripts/lava-surface.mjs` gains pure reads (`lavaSquaresUnder`, `nearLava`, `airborne`, `lavaStateFor`) and the `onLavaTurnStart` flow uses them; `scripts/module.mjs` registers `lavaHeatFeet` and passes the area option for heat only. No dungeon-combat.mjs edit.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-lava-heat-and-footprint-design.md` (Refs #3668, #3669, #3472, #3385, #3256).

**Depends on:** nothing unmerged (#3472, #3385 and #3256 are on `main`).

## Global Constraints

- **Rules text (GM Core, Lava Flows):** lava "emanates heat that deals minor fire damage even before it comes into contact with creatures"; "immersion in lava deals massive fire damage each round". No distance, save or interval is given; the calls below are owner-approved (2026-12-25).
- **Heat before contact:** setting `lavaHeatFeet` (world, restricted, Number, default 5, 0 = off; invalid or negative falls back to 5 with a console warning). A creature whose footprint is within that many feet of a lava square, but not on one, takes Minor heat (`lavaHeatDice`, default 2d6) at the start of its turn. Fire immunity and resistance apply (the shared applier, no bypass). A creature already on lava takes its own damage and no extra. No per-region distance.
- **Area option:** heat passes `areaDamageOptionsFor({ area: "emanation" })` (`scripts/area-damage-option.mjs`) as `rollOptions` to `applyBasicSaveDamage` (which already takes `rollOptions`); immersion passes none.
- **Airborne by elevation:** a creature is airborne when its token elevation is above 0 (`elevationOf` of `scripts/flyer-fall.mjs`; `n > 0`, a negative or unreadable value is 0) and takes only heat; a creature with a fly Speed at elevation 0 on lava is on it and takes immersion unless it walks on liquid (`walksOnLiquid`). `hasFlySpeed` stops deciding anything.
- **Footprint:** a token's squares come from `footprintCells(token, gridSize)` (`combat-primitives.mjs`); a square is lava when `terrainAt(scene, centre-of-square)` has `lava`. Lava squares at least half of the footprint: immersed (a liquid-walker or airborne creature takes heat); some but fewer than half: in contact, heat; none: the proximity rule.
- **Entry is not tracked:** state is read at turn start only; the card names what applied (immersion / contact / proximity).
- The existing dice settings, the `hazard-routine-room.mjs` Lava Flume Tube (#3448) and the lava walkability guard are untouched. Agents never bump `module.json`. Deployment impact: world reload (a new world setting).

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| token elevation | `token.elevation` a number on the TokenDocument (the flyer code writes it); `elevationOf` accepts a token or its document | n/a | flyer-fall.mjs:42 |
| fly Speed | `actor.system.movement.speeds.fly.value` (#3694; no `attributes.speed` live) | `system.attributes.speed.otherSpeeds` | lava-surface.mjs:41 |
| terrain | `terrainAt(scene, {x,y,elevation}).kinds` a Set | n/a | terrain.mjs:56 |
| footprint | `footprintCells(token, gridSize)` -> `[{gx,gy}]`, `token.width/height` squares, `scene.grid.size` px | n/a | combat-primitives.mjs:2289 |
| setting | `game.settings.get(MODULE_ID, "lavaHeatFeet")` a Number | n/a | module.mjs:483 |
| applier | `applyBasicSaveDamage(roll, "failure", target, attacker, { rollOptions })` | n/a | dungeon-combat.mjs:10817 |

## Review Focus

- A flier at elevation 0 on lava takes immersion; at elevation 10 only heat. A fly-Speed creature no longer gets heat from standing on lava.
- A 2x2 token with 3 of 4 squares on lava: immersion; 1 of 4: heat; 0 of 4 but within reach: heat by proximity; farther: nothing.
- A creature 5 ft from lava takes heat, one 10 ft away none, `lavaHeatFeet` 10 reaches it, 0 turns the reach off (on-lava damage unchanged).
- Heat carries the area option, immersion does not; a creature on lava takes one hit only, never heat and immersion together.
- Fire immunity prevents the damage; an invalid setting falls back with a warning; an unreadable scene, token or terrain never throws.
- Vertical reach: a flier above lava at elevation 10 still takes the heat (elevation does not escape the heat).

## File Structure

- Modify `scripts/lava-surface.mjs`, `scripts/module.mjs`, `lang/en.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS (if an import changes); extend `tests/lava-surface.test.mjs` and, if it lists settings, the setting-registry guard test.

---

### Task 1: Live reads

**Files:** none (read-only; results go in the PR body).

- [ ] **Step 1: Read-only live check** (ops-verifier or a read-only REST query, no writes): (a) a live flier token's `elevation` after #3256's Fly flow (a number above 0) and a Large token's `width`/`height` (2) with `scene.grid.size` and `scene.grid.distance`; (b) that `terrainAt` at a square centre returns `lava` inside a Region with the Terrain behavior; (c) whether a grid square within `lavaHeatFeet` is best measured by square-centre distance (the plan's rule: the nearest lava square-centre to any footprint cell centre, in feet, minus nothing: adjacent squares are 5 ft) and that `footprintGapSquares` (`combat-primitives.mjs:437`) can be reused for it; (d) that `applyBasicSaveDamage(..., { rollOptions })` marks the damage as area (the #3635 plan's `applyAuraBasicDamage` precedent) and a fire-immune target takes none.

### Task 2: The reads and the new rules

**Files:** Modify `scripts/lava-surface.mjs`; Test `tests/lava-surface.test.mjs`.

**Interfaces:**
- Produces: `lavaSquaresUnder(scene, token, terrainAt): { total: number, inLava: number }`; `nearLava(scene, token, terrainAt, feet): boolean` (some footprint square within `feet` of a lava square, none of them on one is the caller's check); `isAirborne(token): boolean` (`elevationOf(token) > 0`); `lavaDamageFor(actor, token, squares, near, dice): { formula, kind: "immersion" | "contact" | "heat" } | null` (replaces the `kinds` signature; `kind` names what applied); `lavaHeatFeetFrom(setting): number` (valid non-negative finite number, else 5 with a warning).

- [ ] **Step 1: Write the failing tests** (an unlinked NPC with and without a fly Speed, a scene stub with a 3x3 lava region and a 2x2 token, in the live shape of the table above): a flier at elevation 0 takes immersion and at elevation 10 heat; a walks-on-liquid creature on lava takes heat; a 2x2 token with 3/4 squares in lava takes immersion, 2/4 immersion (half or more), 1/4 contact heat, 0/4 none; a creature 5 ft from lava takes heat, 10 ft none, `lavaHeatFeet` 10 reaches it, 0 disables the reach; an airborne creature above lava (elevation 10) still takes the heat; a creature on lava takes one result; `lavaHeatFeetFrom` accepts 0, 5, 10 and rejects "x", -5, NaN with a warning and the default; every existing `lava-surface.test.mjs` case still passes except the one that gave a fly-Speed creature heat (rewritten to elevation).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/lava-surface.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the helpers and rewire `onLavaTurnStart`: compute `lavaSquaresUnder` and `nearLava`, call `lavaDamageFor`, pass `rollOptions` through `deps.applyDamage(roll, combatant, undefined, { rollOptions })` (`kind === "heat"|"contact"` gets `areaDamageOptionsFor({ area: "emanation" })`, immersion `[]`), and word the card by `kind` (immersion, contact with the lava, the heat of the lava nearby); `hasFlySpeed` is removed; the leaf imports `area-damage-option.mjs`, `combat-primitives.mjs` (`footprintCells`, `footprintGapSquares`) and `flyer-fall.mjs` (`elevationOf`) only if Task 1 shows no import cycle, else the three come through `deps` with those defaults supplied by `module.mjs`.
- [ ] **Step 4: Run to verify pass:** `tests/lava-surface.test.mjs`, `tests/lava-walkability-guard.test.mjs`, `tests/combat-module-cycles.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3668,#3669): lava heat before contact, by elevation and by footprint"`.

### Task 3: The setting, docs and the live check

**Files:** Modify `scripts/module.mjs`, `lang/en.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`; Test `tests/lava-surface.test.mjs`.

- [ ] **Step 1: Write the failing test** `lavaHeatFeet is registered with the existing lava settings` (the settings registry test the repo uses for #3472, or a source read of `module.mjs`: world scope, Number, default 5, restricted, localised name and hint keys present in `lang/en.json`).
- [ ] **Step 2: Run to verify failure:** the same file. Expected: FAIL.
- [ ] **Step 3: Implement:** register `lavaHeatFeet` beside the dice settings (`PF2EDC.Settings.LavaHeatFeet.Name/Hint`; the hint says 0 turns the reach off and that elevation, not a fly Speed, decides who is airborne); the `lavaStartTurn` hook passes it (`heatFeet`) and the `rollOptions`-forwarding `applyDamage`; update the `PF2EDC.Region.Terrain.KindHint` and the `LavaHeatDice` hint, which still say "flies".
- [ ] **Step 4: Run to verify pass:** `tests/lava-surface.test.mjs`, the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), the `lang/en.json` key guards, and the `module.mjs` source-pin tests. Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: the #3472 paragraph (heat reach, elevation, footprint) and `GROUPS` if an import was added; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** on a scratch scene with a 3x3 lava region, a scratch NPC 5 ft away takes heat at turn start and 10 ft away none; a scratch flier at elevation 0 takes immersion and at elevation 10 heat; a Large token over 3 of 4 squares takes immersion.
- [ ] **Step 7: Commit** `git commit -m "feat(#3668,#3669): the lavaHeatFeet setting and docs"`.

## Gate

- Targeted tests, the cycle check, the scan guards and the `module.mjs` source pins pass; CI `test` is green.
- **Deployment impact:** world reload (a new world setting). Architecture: documented in the same PR.
- Live check (Task 3 Step 6); both tickets go to `verification`.

## Self-review

- Spec coverage: heat reach and setting (Tasks 2-3); area option for heat only (Task 2); elevation not fly Speed (Task 2); footprint half-or-more (Task 2); entry untracked (Global Constraints); the four spec test groups (Tasks 2-3).
- Found beyond the spec: `hasFlySpeed` becomes dead and is removed; two hint strings in `lang/en.json` still describe the old fly rule; a flier above lava at elevation 10 still takes heat (the proximity read ignores elevation), covered by a test.
- Left to code reads at implementation: the Task 1 results (import cycle, distance measure, rollOptions marking).
- Types: `lavaSquaresUnder`, `nearLava`, `isAirborne`, `lavaDamageFor`, `lavaHeatFeetFrom`, `lavaHeatFeet` are named the same in every task.
