# Warding Shift: a Single-Creature Forced Move and a Free Step Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Warding Shift (Knight and Hellknight Field-Maralictor, both hashes already reviewed) executes: the AI moves an adjacent willing ally 5 ft to a legal neighbour cell and the user Steps into the vacated square when that does not worsen its exposure, with no reactions for either move.

**Architecture:** A new leaf `scripts/forced-move-single.mjs` exposes `chooseForcedCell` (legal neighbour cells and the pick) and `moveCreatureTo` (a scripted placement, no wall-collision drift); `scripts/willing-card-abilities.mjs` (`cardTargets`, `applyWillingCard`) uses them for the `wardingShift` card kind; the card's GM note and "the GM moves the tokens" wording go. Windstorm (#3650) can reuse the leaf later; it is not built here.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-warding-shift-forced-move-design.md` (Refs #3671, #3377, #3650).

**Depends on:** nothing unmerged (#3377's rows and the willing-card family are on `main`).

## Global Constraints

- **Text (pf2e 8.7.2; read from the pack):** Warding Shift, 1 action: "The knight is adjacent to a willing ally" (requirement); "The knight moves an adjacent willing ally 5 feet in any direction and can Step into the space the ally vacated." The Step is optional and inside the ability (no action); the Step's own text exempts it from reactions triggered by move actions. Both hashes (`1f435e5103a839` Knight, `00e7579b9dcfaa` Field-Maralictor) keep their `descriptionHash` pins in `data/npc-grab-save-abilities.json`; a changed text turns the row back into a card (existing behaviour).
- **Destination (the AI picks; specifier calls):** candidates are the 8 neighbours of the ally's square, kept only if: a free square (no combatant footprint), no wall between the ally's square and it, passable terrain, not a hazard or damaging region cell, not lava. Best by: (1) the filter above; (2) the fewest foes able to reach the ally there; (3) the cell nearest another ally; (4) the first cell in a fixed grid order (row-major from north-west), so the result is repeatable.
- **The Step:** the user Steps into the vacated square unless that square is a hazard cell or would leave the user in reach of more foes than it stands in reach of now; otherwise it stays. Exactly 5 ft; triggers no reactions.
- **No reactions** for either move (a forced reposition and a Step): no Reactive Strike or move-triggered reaction is offered or run.
- **No legal cell, no offer:** `cardTargets` for `wardingShift` requires the user adjacent to a willing ally (`allyRuleHolds`, unchanged: an NPC ally counts as willing, a PC ally needs `isWilling`) with at least one legal cell. The GM-note fallback is removed.
- **Write:** both moves go through `moveCreatureTo(token, cell, gridSize)`: the module's scripted placement (`token.move({ action: "displace" })` where it exists, else `update` with `{ teleport: true }`, as `scripts/bond-lifecycle.mjs` `moveToken` does); never a wall-constrained update. One card: "the knight moves <ally> 5 ft <direction> and Steps" (or "and stays put").
- `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| entry | the `willingCard` row, `cardKind: "wardingShift"`, `card { text, gmNote }` (`gmNote` goes) | `data/npc-grab-save-abilities.json` | willing-card-abilities.mjs:61 |
| targets | `combatantAllies(combat, combatant)` Combatant documents, `token` with `x`, `y`, `width`, `height`, `elevation` | n/a | combat-leaves-3.mjs:2197 |
| grid | `combat.scene.grid.size` px, `.distance` ft | n/a | combat-leaves-3.mjs:2192 |
| occupants | `otherCombatantFootprints(combat, combatant, gridSize)` | n/a | combat-leaves-3.mjs:1757 |
| cell | `{ gx, gy }`; `tokenCell(token, gridSize)`, `pixel(cell, gridSize)` | n/a | combat-primitives.mjs |
| terrain | `terrainAt(scene, point).kinds` a Set (lava), regions with hazard behaviours | n/a | terrain.mjs:56 |

## Review Focus

- Offered only next to a willing ally with a legal cell; a PC ally that is not `isWilling` is never a target; with every neighbour blocked there is no offer.
- The ally ends exactly 5 ft away on a legal cell: never a hazard or lava cell, a wall, an occupied square, or off the scene.
- The Step puts the knight into the vacated square unless that increases the foes in reach or the square is a hazard; the move never leaves both creatures on one square.
- No reaction is offered or run for either move.
- A changed pack text keeps the row a card; both hashes execute.
- A throwing token write is caught: the card posts a GM note naming what did not move, and the action is spent (never a silent half-move).

## File Structure

- Create `scripts/forced-move-single.mjs`, `tests/forced-move-single.test.mjs`.
- Modify `scripts/willing-card-abilities.mjs`, `scripts/combat-leaves-3.mjs` (the collector's deps and the executor's `deps`), `data/npc-grab-save-abilities.json` (the two rows' `limitations` and `card.gmNote`, hashes unchanged), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS; extend `tests/willing-card-abilities.test.mjs`.

---

### Task 1: Live reads

**Files:** none (read-only; results go in the PR body).

- [ ] **Step 1: Read-only live check** (ops-verifier or a read-only REST query, no writes): (a) `token.move({ action: "displace" })` exists on a v14 TokenDocument and how `moveToken` in `bond-lifecycle.mjs` behaves for a visible token; (b) how Reactive Strike is triggered (the hook or the module's own move-reaction path) and what flag or option marks a forced, scripted move so it is not offered, from `scripts/` (a code read: `grep -rn "reactiveStrike\|Reactive Strike" scripts`); (c) which existing helper answers "foes able to reach this cell" for an ally (the `inReach` and `npcMeleeReachFeet` reads in `combat-leaves-3.mjs:2190`) and which answers hazard, lava and wall edges (`movementBlockedEdges`, `isHazardousCell`, `terrainAt`).

### Task 2: The leaf

**Files:** Create `scripts/forced-move-single.mjs`, `tests/forced-move-single.test.mjs`.

**Interfaces:**
- Produces: `neighbourCells(cell): { gx, gy }[]` (8 cells, fixed row-major order); `chooseForcedCell({ ally, user, foes, allies, deps }): { cell, direction } | null` where `deps = { gridSize, isFree(cell), wallBetween(a, b), isHazard(cell, creature), isLava(cell), foesReaching(cell, creature, foes): number, nearestAllyDistance(cell, creature, allies): number }`; `stepInto(user, vacated, deps): { step: boolean }` (the exposure rule); `moveCreatureTo(token, cell, gridSize, deps?): Promise<boolean>` (pixel placement through the scripted write; false when it throws, never throws).

- [ ] **Step 1: Write the failing tests** (an unlinked Knight, an NPC ally and a PC ally, foes, in the live shape): all 8 neighbours free picks the cell with the fewest foes reaching, ties broken by the nearest other ally, then row-major order; a wall edge, an occupied square, a hazard cell, a lava cell and an off-scene cell are each never chosen; every neighbour blocked returns null; the chosen cell is exactly one square from the ally's own (never farther); `stepInto` is true when the vacated square has equal or fewer foes in reach and not a hazard, false otherwise; `moveCreatureTo` calls the scripted write once and returns false (without throwing) when it throws.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/forced-move-single.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the four functions as a pure leaf (no `dungeon-combat.mjs` import; every read through `deps`).
- [ ] **Step 4: Run to verify pass:** the same file. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3671): a single-creature forced move primitive"`.

### Task 3: Warding Shift executes

**Files:** Modify `scripts/willing-card-abilities.mjs`, `scripts/combat-leaves-3.mjs`, `data/npc-grab-save-abilities.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`; Test `tests/willing-card-abilities.test.mjs`.

- [ ] **Step 1: Write the failing tests** (an unlinked Knight and Field-Maralictor from the real pack items, an NPC ally and a PC ally): `cardTargets` for `wardingShift` returns an ally only with a legal destination (none when all neighbours are blocked); a PC ally not `isWilling` is never offered; `applyWillingCard` moves the ally 5 ft to the chosen cell and the Knight into the vacated square, one card text "moves <ally> 5 ft <direction> and Steps"; with more foes in reach of the vacated square the Knight stays and the card says so; no reaction call (`deps.offerReactions` spy) happens for either move; a throwing write posts a GM note and returns `performed: true`; a changed pack text keeps the row a card (the loader test); both hashes execute.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/willing-card-abilities.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** in `cardTargets` the `wardingShift` branch also calls `chooseForcedCell` (through `deps.forcedCell`); `describeCardOffer` drops "the GM moves the tokens"; `applyWillingCard` re-reads the target and the cell, moves the ally, applies `stepInto`, then moves the user, using the Task 1 finding to avoid any reaction path; the collector in `combat-leaves-3.mjs` builds `deps` (`forcedCell`, `moveCreatureTo`) from the existing footprint, wall, terrain and reach helpers; the two rows' `limitations` and `gmNote` are rewritten (hashes untouched, so the pins hold).
- [ ] **Step 4: Run to verify pass:** the two test files, `tests/npc-grab-save*.test.mjs`, `tests/combat-module-cycles.test.mjs`, the `combat-leaves-3.mjs` source-pin tests and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `forced-move-single.mjs` imported from `willing-card-abilities.mjs`/`combat-leaves-3.mjs`; confirm no cycle; the #3377 paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Knight beside a scratch NPC ally moves it 5 ft to a legal square (never into a hazard region) and Steps into the vacated square; a PC ally without the willing flag is untouched; with walls on every side no offer appears.
- [ ] **Step 7: Commit** `git commit -m "feat(#3671): Warding Shift moves the ally and Steps"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the AI-picked destination and order (Task 2); the conditional Step (Task 2); no reactions (Tasks 1, 3); no legal cell no offer (Task 3); one write path (Task 2); the reusable leaf (Task 2); both hashes (Task 3); the five spec tests (Tasks 2-3).
- Found beyond the spec: the executor must stop calling the old GM-note card path, and the rows' `limitations` text still says the module moves no token; Windstorm (#3650) is the next consumer.
- Left to code reads at implementation: Task 1 (the reaction seam, the reach helper, the displace write).
- Types: `neighbourCells`, `chooseForcedCell`, `stepInto`, `moveCreatureTo`, `forcedCell` are named the same in every task.
