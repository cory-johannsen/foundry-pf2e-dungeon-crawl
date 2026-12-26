# Transformation Audit Names the Four Modelled Change Shape Groups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The transformation audit classifies the four modelled `assumeForm` groups (Quasit, Barrow Quasit, Greater Barghest, Kinzaruk) as `table-clean`, so `PENDING_REGENERATION` in `tests/npc-transformation-coverage.test.mjs` can be deleted.

**Architecture:** `tools/audit-transformations.mjs` gains a hash-keyed reviewed list `NAMED_CLEAN_BY_GROUP` (`"<name>|<descriptionHash>"` to a one-line note) checked in `classifyTransformation` BEFORE the Change Shape and battle-form early returns (~lines 100-110), so exactly those four groups become `table-clean` (reason `named-entry`) and every other Change Shape stays unsupported. The fixture and report are regenerated once in the same PR.

**Tech Stack:** Node ESM tool, vitest, pf2e 8.7.2 packs at `~/pf2e-data/packs/pf2e`.

**Spec:** `docs/superpowers/specs/2026-12-26-transformation-audit-named-groups-design.md` (Refs #2180, #1931, #1909, #1077, #2082).

**Depends on:** nothing unmerged.

## Global Constraints

- **Finding (specifier's regeneration):** a fresh regeneration against pf2e 8.7.2 is byte-identical (612 groups), so the four stay `needs-battleform` / `unsupported` until the tool names them; the premise behind `PENDING_REGENERATION` was wrong.
- **`NAMED_CLEAN_BY_GROUP`:** keys are the real name and `descriptionHash` of the four table entries (data/npc-prose-abilities.json `fixture.descriptionHash`; the audit hashes the item description with `descriptionHash` from `npc-prose-table.mjs`, line 41 of the tool) read in Task 1, never typed from memory. Checked before the early returns; exactly four groups change class. A changed text for one of the four (a different hash) falls back to its old class, so a text change cannot stay silently clean. `NAMED_CLEAN` (by name) is unchanged.
- **Regeneration (same PR):** `npm run audit:transformations` with `PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e`; the diff to `tests/fixtures/npc-transformation-audit.json` and the Markdown report must move ONLY those four rows: counts `table-clean` 13 to 17, `needs-battleform` 39 to 37, `unsupported` 560 to 558. Anything else moving fails review (stop and report).
- **Test change:** delete `PENDING_REGENERATION` (`tests/npc-transformation-coverage.test.mjs:31`) and its branch (~line 70) so each of the four keys must be `table-clean` like the rest.
- **Left out:** the audits outside the six fixture tools (#2182); #2082 (Turn to Mist drift) has its own ticket (the regeneration showed no drift). Agents never bump `module.json`. Deployment impact: none (tools, tests and fixtures only).

## Live data shape

| Field | Shape | How checked |
|---|---|---|
| audit group | `{ name, hash, cls, reason, ... }` in `tests/fixtures/npc-transformation-audit.json` `groups` | the fixture |
| table entry | `{ key, name, fixture: { descriptionHash }, ... }` in `data/npc-prose-abilities.json` | npc-transformation-coverage.test.mjs |
| classifier input | a pack item (`system.description.value`, `system.actionType`); the hash is computed in `transformationRows` (~151) | tools/audit-transformations.mjs |

## Review Focus

- Exactly the four groups become `table-clean`; a different Change Shape (a different hash) stays `unsupported`; an altered text for one of the four falls back to its old class.
- The regenerated fixture and report differ only in those four rows and the counts above.
- The coverage test passes with no tolerance set.

## File Structure

- Modify `tools/audit-transformations.mjs`, `tests/audit-transformations.test.mjs`, `tests/npc-transformation-coverage.test.mjs`, `tests/fixtures/npc-transformation-audit.json`, and the generated report (found by Task 1).

---

### Task 1: Read the four keys

**Files:** none (read-only; the keys go into Task 2).

- [ ] **Step 1:** From `data/npc-prose-abilities.json` read the four entries (keys `change-shape|quasit`, `change-shape|barrow-quasit`, `change-shape|greater-barghest`, `fold-form|kinzaruk`): their item name and `fixture.descriptionHash`; confirm each `name|hash` appears in the audit fixture's `groups` with the class the spec names (Quasit `needs-battleform`, Barrow Quasit `unsupported`, Greater Barghest `unsupported`, Kinzaruk `needs-battleform`); locate the Markdown report the tool writes and how it is regenerated.

### Task 2: The list, the regeneration and the test

**Files:** Modify the tool, the two tests, the fixture and report.

**Interfaces:**
- Produces: `NAMED_CLEAN_BY_GROUP` (exported or module-level in the tool) consulted by `classifyTransformation`.

- [ ] **Step 1: Write the failing tests** (`tests/audit-transformations.test.mjs`, items built from the real four texts): each of the four classifies `table-clean` with reason `named-entry`; a different Change Shape (another hash) stays `unsupported`/`needs-battleform`; an altered text of one of the four falls back to its old class; `NAMED_CLEAN` entries unchanged. In the coverage test delete `PENDING_REGENERATION`.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/audit-transformations.test.mjs tests/npc-transformation-coverage.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** `NAMED_CLEAN_BY_GROUP` with the Task 1 keys and the check before the early returns, then regenerate: `PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e npm run audit:transformations`; inspect `git diff --stat` and the diff: only the four rows and the three counts may move.
- [ ] **Step 4: Run to verify pass:** the same files plus the other audit tool tests (`ls tests | grep audit`) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "fix(#2180): the transformation audit names the four modelled groups"`.

## Gate

- Targeted tests pass; the regeneration diff is exactly the four rows; CI `test` is green.
- **Deployment impact:** none (tools, tests and fixtures only). Architecture impact: none.
- No live check; the ticket may close on CI.

## Self-review

- Spec coverage: the hash-keyed list (Task 2); regenerate once with the counts check (Task 2); `PENDING_REGENERATION` removed (Task 2); the three tool tests (Task 2); Task 1's key read.
- Found beyond the spec: the classifier sees an item, not a hash, so the list is matched on `descriptionHash(html)` computed the way `transformationRows` does; the tool is a node CLI so the data path variable must be set for the regeneration.
- Left to code reads at implementation: the four real hashes and the report path (Task 1).
- Types: `NAMED_CLEAN_BY_GROUP`, `PENDING_REGENERATION` are named the same in every task.
