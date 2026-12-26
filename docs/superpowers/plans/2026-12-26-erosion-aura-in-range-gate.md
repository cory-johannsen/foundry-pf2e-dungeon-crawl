# Erosion Aura: A Separate In-Range Gate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Erosion Aura's turn-start save and damage depend only on the target being in range, not on the aura text having a readable reduction number: an aura with an unreadable number still rolls its save and damage for a creature in range, applies no resistance or Hardness reduction, and keeps its one-time GM whisper.

**Architecture:** `scripts/strike-equipment-riders.mjs` gains `auraInRange(combat, bearer, target, radiusFeet): boolean`; `auraHardnessReduction` (~line 300) is rewritten on top of it with unchanged behaviour; `applyErosionAuraTurnStart` in the frozen `scripts/dungeon-combat.mjs` (~6796) swaps one call for `auraInRange` and the name joins the existing import (~line 209).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-erosion-aura-in-range-gate-design.md` (Refs #3730, #3636, #3635, #979, #2388).

**Depends on:** nothing unmerged.

## Global Constraints

- **`auraInRange(combat, bearer, target, radiusFeet = DEFAULT_AURA_RADIUS_FEET)`:** true only when both tokens exist, the bearer is not defeated, and `gapSquares(bearer.token, target.token, gridSize) <= Math.floor(radiusFeet / gridDistanceFt) + 1e-6` (the measurement `auraHardnessReduction` makes today, grid size default 100, distance default 5). It reads no aura text.
- **`auraHardnessReduction`:** the parsed number (`parseErosionAura(item)?.reduction ?? 0`) when `auraInRange` holds, else 0. Its signature and every existing result are unchanged.
- **The frozen file:** line ~6796 becomes `if (!auraInRange(combat, bearer, creature, aura.radiusFeet)) continue;` and `auraInRange` is added to the existing import from `strike-equipment-riders.mjs`; nothing else in `dungeon-combat.mjs` changes. The implementing PR runs every test that `readFileSync`s `dungeon-combat.mjs` (source pins), keeping pinned lines verbatim.
- **Result:** an aura with an unreadable reduction rolls its save and damage at turn start for a creature in range, applies no resistance or Hardness reduction, and the existing one-time `noteUnreadableReduction` GM whisper still fires.
- **Left out:** the radius default and the reduction parse. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| bearer / target | combatants with `token` (a TokenDocument with `x`, `y`, `width`, `height`), `isDefeated` | n/a | strike-equipment-riders.mjs:300 |
| grid | `combat.scene.grid.size`, `.distance` numbers | n/a | strike-equipment-riders.mjs:305 |
| aura item | the bearer actor's action item named "Erosion Aura" (`EROSION_AURA`), read by `parseErosionAura(item)` returning `{ reduction, radiusFeet, save, dc, damage }` or null | the pack items (Guthallath 10, Numerian Guthallah 10, Avatar of Yig 15) | tests/erosion-aura.test.mjs |

## Review Focus

- In range and out of range give true and false from `auraInRange`; a defeated bearer or a missing token gives false.
- `auraHardnessReduction` returns 10 or 15 in range and 0 out of range, exactly as before; a large footprint at the radius edge gives the same result as today.
- A copy of the aura with no readable number: `auraInRange` true (the damage runs), reduction 0, and the one-time GM whisper still fires.
- Nothing else in `dungeon-combat.mjs` changed; the source-pin tests pass.

## File Structure

- Modify `scripts/strike-equipment-riders.mjs`, `scripts/dungeon-combat.mjs` (one call and one import name), `tests/erosion-aura.test.mjs`.

---

### Task 1: The predicate and the call-through

**Files:** Modify `scripts/strike-equipment-riders.mjs`, `scripts/dungeon-combat.mjs`; Test `tests/erosion-aura.test.mjs`.

**Interfaces:**
- Produces: `export function auraInRange(combat, bearer, target, radiusFeet?): boolean`; `auraHardnessReduction` unchanged in signature.

- [ ] **Step 1: Write the failing tests** (the real Guthallath and Avatar of Yig Erosion Aura items on unlinked actors, as the existing file builds them): `auraInRange` true in range and false out of range; `auraHardnessReduction` 10 and 15 in range and 0 out; an aura copy whose text has no readable number: `auraInRange` true and `auraHardnessReduction` 0; a defeated bearer false; a 2x2 footprint at the radius edge matches today's result; `applyErosionAuraTurnStart` for the unreadable aura rolls the save, applies the damage and whispers the unreadable-aura note once (and never applies a reduction).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/erosion-aura.test.mjs` Expected: FAIL (the unreadable-aura case skips the damage today).
- [ ] **Step 3: Implement** `auraInRange` beside `auraHardnessReduction`, rewrite `auraHardnessReduction` on top of it, and make the one-line call-through and import change in `dungeon-combat.mjs`.
- [ ] **Step 4: Run to verify pass:** `tests/erosion-aura.test.mjs`, `tests/iwr-adjustments*.test.mjs`, `tests/combat-module-cycles.test.mjs`, every test that `readFileSync`s `dungeon-combat.mjs` (`grep -ln "dungeon-combat.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "fix(#3730): the Erosion Aura turn-start damage no longer needs a readable reduction"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: none (a name added to an existing import; no `update-architecture-docs` run needed).
- No live check beyond CI: none of the real pack auras has an unreadable number, so behaviour live is unchanged; the owner may confirm an Erosion Aura turn in play.

## Self-review

- Spec coverage: `auraInRange` and the rewritten reduction (Task 1); the frozen-file call-through only (Task 1); the unreadable-aura result (Task 1); the five spec tests (Task 1); radius default and parse left out.
- Found beyond the spec: none; the sole existing test file for the function is `tests/erosion-aura.test.mjs`.
- Left to code reads at implementation: how `tests/erosion-aura.test.mjs` builds its fixtures, so the unreadable copy uses the same builder.
- Types: `auraInRange`, `auraHardnessReduction`, `noteUnreadableReduction` are named the same in every step.
