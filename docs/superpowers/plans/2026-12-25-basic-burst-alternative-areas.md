# Basic-Save Bursts with More Than One Area Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rain of Arrows (Archer Regiment: a 15-ft burst within 200 ft for 4d8, or a 10-ft burst within 100 ft for 6d8) and Reflective Arrows (Qadiran Camel Corps: a -1 circumstance penalty to the save in bright light) run as reviewed `basicBurst` rows; the mechanisms for alternative areas, a conditional save modifier and damage by actions spent land with them for the rows that wait.

**Architecture:** Three optional row fields in `scripts/npc-basic-burst.mjs` and its executor (`scripts/npc-basic-burst-execute.mjs`): `modes` (one candidate per alternative area, a burst or a cone), `saveModifier` (`{ value, type, when: "targetInBrightLight" }`, the target's light read at its token) and `damageByActions` (one candidate per affordable cost). Cone placement reuses the module's `computeConePlacements` the way `npc-area-degree-execute.mjs` (#2846) does; the light read reuses `lightFactsForActor`'s scene and token lookup with `lightAt` (`light-model.mjs`).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-basic-burst-alternative-areas-design.md` (Refs #3650, #3481, #3649, #3651, #3653, #3671).

**Depends on:** nothing hard: #3481's family is on `main`. **Shared seam:** the plans for #3647 (`recharge`, `gmNote`, `rangeBonus`, `after.move`), #3648 (`whenSquaresAtMost`) and #3649 (`riders`) edit the same validator, executor and table; whichever merges later rebases onto the others' `noExtra` lists and `BASIC_BURST_CORE` line. If Rain of Arrows' pack text says "squares" rather than segments, its rows use #3648's alias (check in Task 3); that makes the ticket depend on #3648's code only then.

## Global Constraints

- **Texts (pf2e 8.7.2; read each from the pack, never memory):** Rain of Arrows (Archer Regiment, 2 actions): two alternatives, a 15-ft burst within 200 ft for 4d8 or a 10-ft burst within 100 ft for 6d8, each reduced by 5 ft at 2 segments, Reflex DC 29. Reflective Arrows (Qadiran Camel Corps, 2 actions): one 10-ft burst, 3d6; "In areas of bright light ... the targets take a -1 circumstance penalty to the save." **Rows that wait (mechanisms ship here):** Tine and Tide (Tide Giant: a 15-ft cone or 5-ft burst within 100 ft, 9d8 bludgeoning; a 30-ft cone or 10-ft burst with the cloak of high tide active; waits on a cloak-state ticket, not guessed from turn parity), Fire Shortbows! (Watchmage Squadron: damage by actions spent; waits on #3651 and #3653), Windstorm (Blustering Gale: waits on #3671's forced move and #3649's `riders`).
- **`modes`:** `modes: [{ shape: "burst" | "cone", rangeFeet?, size: [{ feet, whenSegmentsAtMost? }], damage: [...] }]`, two to four modes; a row with `modes` has no top-level `rangeFeet`, `burst` or `damage` (the validator rejects both forms together); a row without `modes` is one implicit default mode built from its existing fields (every shipped row unchanged). A burst mode needs `rangeFeet`; a cone mode has none (it starts at the caster). `save` stays row-level. Each mode's `size` has exactly one unconditional entry (the existing rule). The offer emits one candidate per mode with its own best placement and a distinct summary ("15-foot burst, 4d8" / "10-foot burst, 6d8"), carrying `modeIndex` on the candidate; execution re-reads the mode by that index, so a stale index (the row changed) is a no-op.
- **`saveModifier`:** `{ value: -1, type: "circumstance", when: "targetInBrightLight" }` (closed: one `when`, `type` in status/circumstance/item/untyped, a non-zero integer `value`). The target's light is read at its token with `lightAt(readLightSources(scene), point)`; the penalty goes into that creature's save only (as a roll modifier, `rollSaveWithReactions`'s DC-side or check-side option per Task 1). Unreadable light (no scene, no token, a throw) applies no penalty (the smaller effect), never a guessed one.
- **`damageByActions`:** `damageByActions: [{ actions: 1|2|3, damage: [...] }]`, each entry's lines validated like `damage`, the `actions` values unique and within the item's own action range; the offer emits one candidate per affordable cost with that cost's lines; a row with it has no top-level `damage`. No row uses it yet.
- **Audit:** `tools/audit-basic-burst-saves.mjs` gives the five texts their own reasons: "alternative areas (covered)" (Rain of Arrows), "bright-light save modifier (covered)" (Reflective Arrows), "needs cloak state" (Tine and Tide), "needs frequency and two lines" (Fire Shortbows!), "needs forced movement" (Windstorm). A changed pack text (its `descriptionHash`) disables its row.
- `dungeon-combat.mjs`: one edit only, adding `computeConePlacements` and the light reader to the `BASIC_BURST_CORE` object literal (~14390). Source-pin tests `readFileSync` it: run them after. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| burst placement | `core.computeAreaPlacements(combat, centers, foes, allies, radiusFeet)` gives placements `{ centerType, centerId, affected[], affectedAllies[] }` | n/a | npc-basic-burst-execute.mjs:61 |
| cone placement | `computeConePlacements` (`combat-leaves.mjs:1465`), used by `conePlacements` in `npc-area-degree-execute.mjs`: placements from the caster toward a facing | n/a | npc-area-degree-execute.mjs:26 |
| area for save | `saveAreaFor(combat, caster, shape, ctx)` returns `{ origin, shape }` or undefined; `shape` `"burst"` or `"cone"` | n/a | combat-leaves-2.mjs:1937 |
| light | `lightAt(sources, point)` gives `{ level: "dark"\|"dim"\|"bright", magical, rank }`; sources from `readLightSources(scene)`; the token point from `tokenPoint(scene, token)` | n/a | affliction-halt.mjs:37-58 |
| row | `{ name, descriptionHash, rangeFeet, burst[], save, damage[] }` plus the new optional fields | the item description HTML | npc-basic-burst.mjs |
| candidate | an npcSelf vocabulary entry with `targetId`, `centerType`, `centerId`, `affectedIds`, `summary` (+ new `modeIndex`, `cost`) | n/a | npc-basic-burst-execute.mjs:82 |

## Review Focus

- Rain of Arrows offers two candidates with the right sizes, ranges and damage; both shrink by 5 ft at 2 segments (10 ft burst at 2 for the 15-ft mode, 5 ft for the 10-ft one: read the exact pack sizes); a mode with no foe in its range is not offered.
- A cone mode places from the caster toward a foe (no range), never from a foe's square.
- The -1 applies only to a target standing in bright light; absent in dim, dark or unreadable light; one target's penalty never leaks into another's save.
- A changed pack text disables the row; a row with both `modes` and top-level `burst`/`damage` is rejected; every shipped row is unchanged.
- A stale `modeIndex` at execution is a no-op that costs nothing; the AI choosing one mode never applies the other's damage.
- The three waiting rows are not shipped and the audit says why.

## File Structure

- Modify `scripts/npc-basic-burst.mjs`, `scripts/npc-basic-burst-execute.mjs`, `scripts/dungeon-combat.mjs` (one line), `data/npc-basic-burst-saves.json`, `data/schema/npc-basic-burst-saves.schema.json`, `tools/audit-basic-burst-saves.mjs`, `tests/fixtures/npc-basic-burst-slice.json`, `docs/architecture.md`.
- Create `tests/npc-basic-burst-modes.test.mjs`; extend `tests/npc-basic-burst*.test.mjs` and `tests/audit-basic-burst-saves.test.mjs`.

---

### Task 1: Live reads

**Files:** none (read-only; the results are a ticket comment and a PR-body note).

- [ ] **Step 1: Read-only live check** (the ops-verifier or a read-only REST query; no writes): (a) on a live Qadiran Camel Corps and a scratch target in a bright-lit square, what `lightAt(readLightSources(scene), point)` returns for that token (level, magical) in a lit and an unlit scene, and whether global illumination/darkness level changes the answer (`lightFactsForActor` reads `environment.darknessLevel`); (b) how a per-target save modifier is passed to `rollSaveWithReactions` (an options bag `{ traits, area, modifiers? }`) or whether it must go through the DC; record the option that exists and use it in Task 3; (c) the `computeConePlacements` input shape from `npc-area-degree-execute.mjs:26` (centres, facing, length) so a cone mode can reuse it; (d) the real item sizes of Rain of Arrows (`@Template` entries) to confirm the two modes and the 5-ft reductions.

### Task 2: The fields

**Files:** Modify `scripts/npc-basic-burst.mjs`, `data/schema/npc-basic-burst-saves.schema.json`; Test `tests/npc-basic-burst-modes.test.mjs`.

**Interfaces:**
- Produces: validation for `modes`, `saveModifier` and `damageByActions`; `modesOf(row): Mode[]` (the explicit modes, or one default mode built from `rangeFeet`/`burst`/`damage` with `shape: "burst"`); `burstFeetFor(row, segments)` generalised to `sizeFeetFor(mode, segments)` (`burstFeetFor` stays as a wrapper for rows without `modes`); `damageLinesFor(row, targetActor, { mode, actions })`; `saveModifierFor(row, { brightLight }): { value, type } | null`.

- [ ] **Step 1: Write the failing tests:** `validateBasicBurstTable` accepts a Rain of Arrows row (two burst modes), a cone+burst row and a `damageByActions` row; rejects `modes` with top-level `burst`/`damage`/`rangeFeet`, a burst mode without `rangeFeet`, a cone mode with `rangeFeet`, one mode (use the plain row), more than four, a mode without exactly one unconditional size, an unknown `when`, `value: 0`, a duplicate `actions`, `damageByActions` with top-level `damage`; `modesOf` of every shipped row returns one mode equal to its fields; `sizeFeetFor` shrinks at 2 segments and gives the larger at an unreadable count; `saveModifierFor` is null unless `brightLight` is true.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-basic-burst-modes.test.mjs tests/npc-basic-burst.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** in `rowProblems` (the `noExtra` allow-list gains the three fields; a `modeProblems` helper reusing the `burst` entry checks), `modesOf` and the helpers, and the schema file.
- [ ] **Step 4: Run to verify pass:** the same files and `tests/npc-basic-burst-execute.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3650): basic-burst rows take modes, a save modifier and damage by actions"`.

### Task 3: The executor, the two rows and the live check

**Files:** Modify `scripts/npc-basic-burst-execute.mjs`, `scripts/dungeon-combat.mjs` (the `BASIC_BURST_CORE` line), `data/npc-basic-burst-saves.json`, `tools/audit-basic-burst-saves.mjs`, `tests/fixtures/npc-basic-burst-slice.json`, `docs/architecture.md`; Test `tests/npc-basic-burst-modes.test.mjs`, `tests/audit-basic-burst-saves.test.mjs`.

- [ ] **Step 1: Write the failing tests** (unlinked Archer Regiment, Qadiran Camel Corps and Tide Giant built from the real pack items; `core` spies; the light reader injected): Rain of Arrows offers two candidates with the right sizes, ranges, damage and distinct summaries and `modeIndex` 0 and 1; both shrink by 5 ft at 2 segments; executing mode 1 rolls only 6d8; a mode with no foe in range is not offered; a cone mode (a test row) places through `computeConePlacements` from the caster; Reflective Arrows applies the -1 only to a target the light reader reports bright, not to dim, dark or an unreadable one, and only to that target's save; a stale `modeIndex` is a no-op (`performed: false`); `damageByActions` (a test row) offers one candidate per affordable cost; a changed pack text disables each row; Tine and Tide, Fire Shortbows! and Windstorm (real items) match no row; the audit gives each of the five texts its own reason; each shipped row's `descriptionHash` equals the pack item's.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-basic-burst-modes.test.mjs tests/audit-basic-burst-saves.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** `basicBurstEntries` loops `modesOf(entry)` (placements per mode by shape, cost per `damageByActions`, candidate `modeIndex`); `executeBasicBurst` reads `candidate.modeIndex` and the mode, applies `saveModifierFor` per victim through the option Task 1 recorded; add `computeConePlacements` and the light reader to `BASIC_BURST_CORE`; the two rows (hashes by `descriptionHash` in a throwaway script from the pack items, never typed, each with a `reviewer` line citing the pack text and this plan); the audit's reasons; add the real items to the slice fixture.
- [ ] **Step 4: Run to verify pass:** the two files, `tests/npc-basic-burst*.test.mjs`, `tests/npc-area-degree*.test.mjs`, the `dungeon-combat.mjs` source-pin tests (`grep -ln "dungeon-combat.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: the executor's new light-model import (`light-model.mjs` or the `lightFactsForActor` helper through the core, whichever the cycle check allows; the module never imports `dungeon-combat.mjs`); extend the #3481 paragraph; GROUPS only if an import changed; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Archer Regiment lists both Rain of Arrows alternatives and uses the chosen one, each at its own size and range; a Camel Corps' Reflective Arrows save on a target in bright light is made at -1 and not on one in dim light.
- [ ] **Step 7: Commit** `git commit -m "feat(#3650): Rain of Arrows and Reflective Arrows basic-burst rows"`.

## Gate

- Targeted tests, the `dungeon-combat.mjs` source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`. After merge, when the dispatcher says: a File request to the reporter to track the Cloak of High Tide state (Tine and Tide); the three waiting rows are added when #3651, #3653, #3671 and #3649 land.

## Self-review

- Spec coverage: `modes` with burst and cone shapes (Tasks 2-3); `saveModifier` with bright light and the unreadable case (Tasks 2-3); `damageByActions` (Tasks 2-3); the two rows now and three waiting (Task 3); the audit's five reasons (Task 3); the live reads first (Task 1); the four spec tests plus stale mode, cone and `damageByActions` cases.
- Found beyond the spec: the burst placement helper takes a radius only, so a cone mode reuses `computeConePlacements` the way #2846's `conePlacements` does; the candidate needs a `modeIndex` so execution re-reads the right mode; `BASIC_BURST_CORE` gets the cone and light collaborators in the one `dungeon-combat.mjs` line; this ticket shares its validator and core line with #3647, #3648 and #3649.
- Left to code reads at implementation: the Task 1 results (the save-modifier option, the cone input shape, the exact Rain of Arrows sizes), the pack text's "squares" or segments wording, and the exact import that keeps the light read cycle-free.
- Types: `modes`, `modeIndex`, `modesOf`, `sizeFeetFor`, `saveModifier`, `saveModifierFor`, `damageByActions` are named the same in every task.
