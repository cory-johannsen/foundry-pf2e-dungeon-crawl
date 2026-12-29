# Trap Library Sourcing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Traps can be picked from the adventure bestiary packs, not only `pf2e.hazards`, gated by one reviewed `on | off` row per trap, with a ratchet over all 122 pack trap hazards.

**Architecture:** Extend #4138's `data/trap-placement.json` rows with `pack` (default `pf2e.hazards`, so the 24 base rows are unchanged), `status` (`on | off`) and `reason`; the lookup key becomes `(pack, name)`. `HAZARD_PACKS` (`foundry-api.mjs:94`) is derived from the packs the table names. `selectTrap` (`trap-library.mjs`) keeps only traps with an `on` row, then #4138's site filter. The ratchet test enumerates every pack with trap-tagged hazards. `dungeon-combat.mjs` is not touched.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest, JSON schema.

**Spec:** `docs/superpowers/specs/2026-12-28-trap-library-sourcing-design.md` (Refs #756, #569, #4138, #229).

**Depends on:** #4138's code (plan PR #4141, code NOT on `main`: `scripts/trap-placement.mjs`, `data/trap-placement.json`, the ratchet and the site-filtered `selectTrap` do not exist yet). The ticket carries `blocked` until it merges; the dispatcher unblocks it. #4140 (door triggers) also extends the same table and generator: whichever merges second rebases onto the other's `trigger` or `pack`/`status` fields; neither plan renames the other's fields.

## Global Constraints

- **The pack (pf2e 8.7.2, counted from `~/pf2e-data/packs/pf2e`):** 122 trap-tagged hazards: `hazards` 24, `kingmaker-bestiary` 25, `crown-of-the-kobold-king-bestiary` 11, `hellbreakers-bestiary` 10, `seven-dooms-for-sandpoint-bestiary` 10, `hells-destiny-bestiary` 7, `rusthenge-bestiary` 7, `troubles-in-otari-bestiary` 6, `the-enmity-cycle-bestiary` 5, `prey-for-death-bestiary` 4, `the-slithering-bestiary` 4, `fall-of-plaguestone` 3, `night-of-the-gray-death-bestiary` 2, `pfs-introductions-bestiary` 2, `shadows-at-sundown-bestiary` 2. World pack ids are `pf2e.<directory>` (Task 1 confirms each exists).
- **Row shape:** `{ pack, name, tag, status, reason, minCells?, descriptionHash, reviewer }`; `status` is `on | off`; `reason` is required for `off` and records the rule that failed. The hash is computed by the generator from the pack text, never typed. A row with no matching hazard, or a changed text hash, disables itself (the existing drift behaviour of the other reviewed tables).
- **Row rules (applied at review, recorded in `reason`):** automatable (`classifyTrap`: a simple strike or basic-save trap with parseable disable checks; non-automatable and complex traps are `off`); standalone (text naming an adventure's NPCs, rooms or quests is `off`; story-bound examples: Kingmaker's four "Test of ..." hazards, the Prey for Death trials, Breeg's Traps); a name-and-level duplicate of an `on` row in an earlier pack is `off`, `pf2e.hazards` first (known duplicates: Spear Launcher in Fall of Plaguestone, Falling Debris in Crown of the Kobold King and Fall of Plaguestone, Spiked Pit in a PFS pack); an `on` row carries a #4138 placement tag.
- **Selection:** a trap is eligible only with an `on` row. `HAZARD_PACKS` is derived from the rows' packs (module-level, computed when the table loads; `findHazards` keeps its `packs` argument).
- **Ratchet:** the test enumerates every pack in `~/pf2e-data/packs/pf2e` that has trap-tagged hazards (not only the listed ones) and fails when any has no row, so a new pack or version is audited before anything is picked from it. All 122 are covered; excluded ones are recorded `off` with a reason.
- **Level band:** `LEVEL_TOLERANCE` stays 3 (the specifier's call); the wider pool only adds options. Task 1 reports the level distribution of the `on` rows so thin bands show.
- **Art and detection:** a new hazard uses the compendium default image when `findCreatureArt` has no match; detection and disable handling are unchanged.
- The hazard names in the table are real pack names (the existing precedent for hash-pinned tables); tests use made-up names otherwise. `dungeon-combat.mjs` untouched. Agents never bump `module.json`. Generated docs are never edited.
- Architecture impact: none beyond #4138's leaf (a one-line mention in `docs/architecture.md` if the `foundry-api.mjs` to `trap-placement.mjs` import changes the graph prose). Deployment impact: world reload (module scripts and data only).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| World pack ids | `game.packs.get("pf2e.kingmaker-bestiary")` and the 13 others exist | Task 1 |
| Index row | `{ _id, name, type: "hazard", system.details.level.value, system.traits.value }` | `foundry-api.mjs:450` |
| `classifyHazard` | `{ automatable }` per `{ pack, id }` over every candidate | Task 1 (the real automatable list) |
| Index cost | time of `getIndex` over the bestiary packs for `findHazards` | Task 1 |
| Level distribution | count of `on` rows per level -1..23 | Task 1 |

## Review Focus

- An `off` row is never picked, and a trap with no row is never picked.
- Two same-named traps in different packs resolve to their own rows (the key is `(pack, name)`).
- A changed text hash disables its row only; the other rows stand.
- A new pack with trap-tagged hazards fails the ratchet.
- The 24 base traps behave exactly as under #4138 (same tags, same `pack` default).
- A level band with no `on` row still returns null as before (a setpiece stub).
- Searching the bestiary packs does not slow trap selection noticeably (Task 1 reports the index cost; cache the index per world session if it does).

## File Structure

- Modify `data/trap-placement.json` (122 rows), `data/schema/trap-placement.schema.json`, `scripts/trap-placement.mjs` (key, `isOn`, `packsOf`), `tools/gen-trap-placement.mjs`, `scripts/foundry-api.mjs` (`HAZARD_PACKS` derived), `scripts/trap-library.mjs` (the `on` gate), `tests/trap-placement.test.mjs`, `tests/trap-library.test.mjs`.

### Task 1: Live reads (read-only; the ops-verifier does any live query in the zz scratch scope, `noRewards`, `holdAi`)

**Files:** none changed; the lists go in the PR body and feed Task 2's review.

- [ ] **Step 1:** Confirm each of the 14 adventure pack ids exists in the live world and list any missing (a missing pack's rows are `off` with that reason).
- [ ] **Step 2:** Run `classifyHazard` over every trap-tagged candidate in the existing packs and record the real automatable list (an offline count is unreliable: 9 of 24 against the ticket's 17).
- [ ] **Step 3:** Time `findHazards` with the bestiary packs listed; record the level distribution of the rows Task 2 will mark `on`.

### Task 2: Row shape, key and ratchet

**Files:**
- Modify: `data/schema/trap-placement.schema.json`, `scripts/trap-placement.mjs`, `tools/gen-trap-placement.mjs`, `data/trap-placement.json`
- Test: `tests/trap-placement.test.mjs`

**Interfaces:**
- Consumes: #4138's `validateTrapPlacementTable`, `getTrapPlacementTable`, `placementFor`.
- Produces: `rowKey(pack, name): string`; `placementFor(hazard, table?)` keyed by `(hazard.pack, hazard.name)` (a hazard with no `pack` is `pf2e.hazards`); `isOn(row): boolean`; `hazardPacksFromTable(table): string[]` (the distinct packs of the rows, `pf2e.hazards` first); `packNameOf(dir): string` (`pf2e.<dir>`).

- [ ] **Step 1: Write the failing tests:**
  - `it("every trap-tagged hazard in every pack has a row (122)")` (reads `~/pf2e-data/packs/pf2e`, every directory)
  - `it("an off row has a reason; an on row has a tag")`
  - `it("two same-named traps in different packs resolve to their own rows")`
  - `it("a changed pack text disables only its row")`
  - `it("the 24 base rows keep pack pf2e.hazards and their #4138 tags")`
  - `it("hazardPacksFromTable lists the table's packs, pf2e.hazards first")`
- [ ] **Step 2:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/trap-placement.test.mjs`. Expected: new cases FAIL.
- [ ] **Step 3: Implement** the schema fields, the key change, the helpers, the generator (reads every pack directory, prints a row per trap with the computed hash, keeping `tag`/`status`/`reason` from the existing table; a new trap defaults to `off` with reason "unreviewed"), and review the 98 new rows by the Global Constraints rules with Task 1's automatable list, committing `data/trap-placement.json` with all 122 rows.
- [ ] **Step 4:** Rerun Step 2 plus the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5:** Commit `feat(#756): reviewed rows for every pack trap`.

### Task 3: Selection from the table's packs

**Files:**
- Modify: `scripts/foundry-api.mjs` (`HAZARD_PACKS`, ~94 and ~455), `scripts/trap-library.mjs`
- Test: `tests/trap-library.test.mjs`

**Interfaces:**
- Consumes: `hazardPacksFromTable`, `placementFor`, `isOn`.
- Produces: `findHazards`' default `packs` is the table's packs once the table is loaded (`["pf2e.hazards"]` before); `selectTrap` drops any trap without an `on` row before the #4138 site filter and the automatable preference.

- [ ] **Step 1: Write the failing tests** (made-up hazard names via `setTrapPlacementTable`, the existing stub api):
  - `it("an off row is never picked; a trap with no row is never picked")`
  - `it("a pack-qualified row picks the right one of two same-named traps")`
  - `it("findHazards searches the table's packs")`
  - `it("with only the 24 base rows the pool is exactly #4138's")`
  - `it("an empty pool still returns null")`
- [ ] **Step 2:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/trap-library.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the derived `HAZARD_PACKS` (a getter or a function the `findHazards` default calls, so it follows the loaded table) and the `on` gate in `selectTrap`.
- [ ] **Step 4:** Rerun Step 2 plus `tests/trap-placement.test.mjs`, the dungeon-scene trap tests (`ls tests | grep -i "trap"`) and the scan guards. Expected: PASS.
- [ ] **Step 5:** Commit `feat(#756): select traps from the reviewed packs`.

## Gate

Targeted tests green; `test` green on the PR. Live check by the ops-verifier (zz scratch scope, `noRewards`, `holdAi`): generate dungeons across seeds and levels; a trap from an adventure pack appears, an `off` one never does, selection time is unchanged. Deployment impact: world reload. PR body "Refs #756, stays open" (no closing keyword). The ticket carries `1.0.0`; the milestone label stays.

## Self-review

- Spec coverage: row shape and key (Task 2), derived `HAZARD_PACKS` and the `on` gate (Task 3), row rules (Global Constraints, Task 2 Step 3), ratchet over all packs (Task 2), level band report and live reads (Task 1), art and detection unchanged.
- Spec vs plan: the ratchet reads pack directories while the live ids are `pf2e.<directory>`; `packNameOf` maps one to the other and Task 1 checks they exist in the world.
- Dependency: extends #4138's table, and #4140 extends it too; the plan names the rebase order.
- Types: `rowKey`, `isOn`, `hazardPacksFromTable`, `packNameOf` and `placementFor` are named the same throughout.
- Proportion: one table extension, one gate, one derived list.
