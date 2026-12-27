# First-Attack Toggle Driver Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A driver for the `first-attack` roll option so Mark for Death, Hunt Will and the Hunt Prey family's first-hit precision damage reaches the AI's Strikes, from a hash-pinned table of reviewed texts, with a ratchet over every text.

**Architecture:** A reviewed table `data/npc-first-attack-toggles.json` (one row per text, `descriptionHash`, whole-or-nothing; the `npc-prose-table.mjs` pattern) and a new leaf `scripts/first-attack-toggle.mjs` with `withFirstAttackToggle(combat, combatant, target, action, run)`: find the actor's matching rows, check `target` is a marked target, flip options with `actor.toggleRollOption(domain, option, itemId, true)` on the carrier item's id, run the Strike, clear them in `finally`. The Strike path takes it with a one-line call-through next to `withMarkedToggle` (`combat-leaves-2.mjs:2608`, called at `dungeon-combat.mjs:10656`; `dungeon-combat.mjs` frozen, #2388). `markedTargetsOf(actor)` returns mark sources: effects with `markTargetTokenUuid` (Mark for Death, Hunt Will) plus a new flag `designatedPrey { tokenUuid, source }` for the Hunt Prey family.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, JSON data, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-first-attack-toggle-driver-design.md` (Refs #3352, #3233, #3268, #1046, #1760; follows `2026-12-20-mark-for-death-entries-design.md`).

**Depends on:** nothing unmerged.

## Global Constraints

- **Sizing (pf2e 8.7.2, every item whose rules carry `first-attack`):** Mark for Death (1d12 precision; Hryngar Skull Collector, Executioner; rule disabled unless `self:effect:mark-for-death`); Effect: Hunt Will (1d8; 1 steed; `TokenMark` `hunt-will`, `target:mark:hunt-will` +2 Seek and Track); Hunt Prey (1d8; 28 creatures carry `first-attack`; the left-out table counts 40 distinct texts, 45 rows; also `hunted-prey` +2 Seek/Track and ignored range penalty); On the Hunt (3); Precision Edge (6, "their hunted prey"); Hunter's Edge (1); Precision (1). Seven distinct items on about 41 creatures plus one effect. Stalk Prey (Strix Hunter) uses a different option name: Task 1 sizes it; not driven here.
- **Row classes:** each item text is decided `row` or `left out + reason` and recorded in the ratchet `tests/fixtures/first-attack-review.json` (fails on a new unlisted text or a changed hash); audit tool `tools/audit-first-attack-rows.mjs` (new, modelled on `tools/audit-toggle-marked-effects.mjs`). A row names the carrier item, the options to flip (`first-attack`, and where present `hunted-prey` or `target:mark:hunt-will`), the domain, the scope (`firstPerRound`; `perAction` for Seek/Track/range options) and the mark source. A text whose designation rules or other benefits the table cannot carry stays left out with its reason. The `descriptionHash` of every row comes from a throwaway script over the pack text, never typed.
- **Used only on a hit (the specifier's call, flagged for the owner):** the texts say "the first time ... hits". The toggle is set before the roll and the damage rider rolls only on a hit, so a miss must not consume it: the per-round used flag is written only when the Strike hits (the existing `withMarkedToggle` writes it whenever the roll resolves, which would spend it on a miss; the driver takes the outcome back).
- **Designation:** the Hunt Prey texts need a `designate` entry in the marked-target family (`scripts/npc-marked-target.mjs`, `data/npc-marked-target-abilities.json`) that writes `designatedPrey` when the creature uses its designate ability; `LEFT_OUT` (`npc-marked-target.mjs:27`) entries for Mark for Death, Hunt Will and Hunt Prey lose the "nothing flips the option" reason for each text that becomes a row.
- **Left out:** Stalk Prey, Lawbringer's speed toggle, any Hunt Prey text with other unmodelled benefits.
- A flag clear on an unlinked token's synthetic actor uses the empty-form write, never `actor.unsetFlag`. `dungeon-combat.mjs` gets only the one-line call-through (run the source-pin tests after). New `module.mjs` lines (if any, e.g. table load) obey the module-load test (no `game` or socket reads at load; `safeRegister`). Agents never bump `module.json`.
- Architecture impact: new leaf and table; refresh `docs/architecture.md` (`update-architecture-docs`). Deployment impact: world reload (code and `data/`).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| carrier item | the creature's ability item; options are item-sourced `RollOption` toggles keyed by the item id | Task 1 (not the effect case) |
| Mark for Death toggle | `disabledIf` on `self:effect:mark-for-death` | Task 1 |
| mark records | effects with `markTargetTokenUuid` (flags); `designatedPrey { tokenUuid, source }` new flag | npc-marked-target.mjs |
| per-round used flag | a module flag stamped with the round | combat-leaves-2.mjs:2608 |

## Review Focus

- The first hit in a round against the mark gets the precision damage and a second does not; a miss does not spend it; a different target gets none.
- The toggle is cleared after the Strike even when the roll throws; the Seek/Track and range-penalty options flip only for the designated prey.
- Mark for Death's rule stays disabled without its effect; a changed description drops only its own row; the ratchet fails on an unlisted text.
- `withMarkedToggle` users (Harsh Judgement, Nothing Personal) are unchanged.

## File Structure

- Create `scripts/first-attack-toggle.mjs`, `data/npc-first-attack-toggles.json`, `tools/audit-first-attack-rows.mjs`, `tests/first-attack-toggle.test.mjs`, `tests/first-attack-review.test.mjs`, `tests/fixtures/first-attack-review.json`.
- Modify `scripts/npc-marked-target.mjs` and `data/npc-marked-target-abilities.json` (designate entry, `LEFT_OUT`), the Strike path (one-line call-through), `module.mjs` only if the table loader needs registering, `docs/architecture.md`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Confirm `toggleRollOption` takes the carrier item's id for an item-sourced `RollOption` (live shape, not the effect case); the live shape of the `disabledIf` on Mark for Death's toggle; size Stalk Prey's option; run the audit to list every text and its class decision; read `withMarkedToggle` (`combat-leaves-2.mjs:2608`) for the used-flag write and how the outcome can be taken back.

### Task 2: The table, the audit and the ratchet

**Files:** create the table, tool, fixture and tests.

- [ ] **Step 1: Write the failing tests:** `tests/first-attack-review.test.mjs` (every item text listed as `row` or `left out + reason`; fails on a new unlisted text and on a changed hash; reads `~/pf2e-data` tag `pf2e-8.7.2`); table validator tests (unknown field, bad hash).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/first-attack-review.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the audit tool, the table loader/validator and the rows (batches per item family, one commit each).
- [ ] **Step 4: Run to verify pass** (same file). Expected: PASS.

### Task 3: The driver and designation

**Files:** create the leaf and its test; modify the files above.

**Interfaces:**
- Produces: `withFirstAttackToggle(combat, combatant, target, action, run, deps?): Promise<unknown>`; `markedTargetsOf(actor): { tokenUuid, source }[]`; flag `designatedPrey { tokenUuid, source }`.

- [ ] **Step 1: Write the failing tests** (a live NPC with the real ability item, real marks and a live combat): the Review Focus lines.
- [ ] **Step 2: Run to verify failure:** the same command with `tests/first-attack-toggle.test.mjs` (plus `grep -ln "withMarkedToggle\|npc-marked-target" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the leaf, the designate entry, `markedTargetsOf`, the used-only-on-hit write, the `LEFT_OUT` edits and the one-line call-through.
- [ ] **Step 4: Run to verify pass:** the same files, the source-pin tests that read `dungeon-combat.mjs`, the module-load test, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf, table, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Hunt Prey creature designates a scratch target and strikes twice: precision damage on the first hit only, none on a forced miss; a Mark for Death scratch Executioner likewise.
- [ ] **Step 7: Commit** `git commit -m "feat(#3352): first-attack toggle driver"`.

## Gate

- Targeted tests, the source-pin, module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload (code and `data/`). Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: table, audit and ratchet (Task 2); driver, designation and mark sources (Task 3); used-only-on-hit (Task 3); `LEFT_OUT` edits (Task 3); the seven spec tests (Tasks 2-3); Task 1's reads and Stalk Prey sizing.
- Found beyond the spec: this is a large data PR (about 41 creatures across seven items, 40 distinct Hunt Prey texts), so Task 2 commits per item family; the driver must not reuse `withMarkedToggle`'s used-flag write (it spends on a miss); the table loader may need a `module.mjs` line.
- Left to code reads at implementation: Task 1's item-sourced toggle shape and the full text classification.
- Types: `withFirstAttackToggle`, `markedTargetsOf`, `designatedPrey` named the same in every task.
