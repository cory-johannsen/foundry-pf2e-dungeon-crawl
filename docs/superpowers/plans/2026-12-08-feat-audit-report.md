# Published Feat Audit Report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `tools/audit-archetype-feats.mjs` also writes a deterministic Markdown report per audit group under `docs/audits/`, built from the same rows as the JSON fixture, and a test fails when a committed report is stale.

**Architecture:** A pure exported `renderAuditReport(fixture, group)` in the tool turns a fixture object (`{ source, group?, counts, entries }`) into Markdown; the tool's write loop writes `docs/audits/<group>-feat-audit.md` next to each fixture write (same code path for all five groups); a vitest renders each committed fixture and compares to the committed report. The reports are generated once from the committed fixtures (no pf2e install needed for that step).

**Tech Stack:** Node ESM tooling, vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-feat-audit-report-design.md` (#1229)

## Global Constraints

- Publish the tool's real ranking (outcome, then cost, then slug): the report preserves the fixture's row order and groups consecutive rows into outcome sections in `OUTCOME_RANK` order; no value score, no value column, no feat description text.
- Deterministic: no timestamps, no absolute paths, a trailing newline, `\n` line endings; an unchanged fixture renders identical text.
- Cells escape `|` (as `\|`) and newlines (to a space); a missing field renders an empty cell; an empty group renders its header and `_No rows._`.
- Regeneration still needs `PF2E_SYSTEM_PACKS_DIR` (the tool's own requirement); the staleness test needs only committed files.
- No change to classification or ranking.
- Version: a tools/tests/docs-only PR. Follow the repository's current version rule at merge time (CLAUDE.md as amended by #1823; until then docs-only merges do not bump and any runtime change does). Nothing here touches `scripts/` or `module.json` runtime files.

## Deployment impact

None. Tooling, tests and docs only; no `ops` ticket. Fully verifiable by tests, so the worker closes #1229 by hand after merge (no `verification` step).

## Architecture impact

None: a tool and docs, not a `scripts/` file.

## Planner decisions

- **File names:** `docs/audits/<group>-feat-audit.md` using the group keys of `GROUPS` (so `archetype-mythic-feat-audit.md`, `kineticist-feat-audit.md`, `caster-feat-audit.md`, `ancestry-skill-feat-audit.md`, `magus-gunslinger-feat-audit.md`), matching `GROUPS[group].fixture` with `.json` → `.md`; export `reportFileFor(group)` returning that name.
- **Columns:** `Feat | Slug | Cost | Mythic Points | Detail`. Cost: `free` for `actionType === "free"`, else the number in `actions`, `?` when absent. Mythic Points: `mythicCost` when present (a number, plus ` +extra` when `extraSpend` is set), empty otherwise (only archetype-mythic rows carry it). Detail: `reason` when set; otherwise for the parse outcomes the `shape` (`parses`, `override`, `parses-with-state` as `shape: <shape>`, with `requires` appended when set) or `modification` (`parses-with-modification` as `modification: <kind>`); empty when none.
- **Header:** `# Feat audit: <group>`, a line with `source`, a counts line in section order (`override`/`parses`... as `outcome: N` joined by `, `) and the regenerate command (`PF2E_SYSTEM_PACKS_DIR=... node tools/audit-archetype-feats.mjs <group>`). The archetype-mythic fixture has no `group` field: the group key is passed in by the caller, never read from the fixture.
- **Section titles:** the outcome code itself as an H2 with the row count (`## partial (195)`), in `OUTCOME_RANK` order; an outcome with no rows has no section; an unknown outcome code (not in the rank table) is appended after the known ones in first-seen order rather than dropped.
- **Test location:** a new `tests/feat-audit-report.test.mjs` beside `tests/archetype-mythic-audit.test.mjs`.
- `OUTCOME_RANK` is exported (it is currently module-private) so the renderer and tests share it.

## Review Focus

- A row whose reason contains `|` or a newline: the table stays four-column intact (Task 1 test).
- A row with no `reason`, with `modification`, with `requires`: the Detail cell is meaningful (Task 1 test).
- An empty group and a fixture with an unknown outcome code (Task 1 test).
- Mutating one committed fixture row makes the staleness test fail with the regenerate command in the message (Task 2 test, via an in-memory modified copy).
- Two renders of the same fixture, and a render of the reversed row order's fixture, behave as specified: identical for equal input; the report order follows the fixture order, which the existing #998 test already pins as ranked (Task 1 test).

### Task 1: The renderer

**Files:**
- Modify: `tools/audit-archetype-feats.mjs` (export `OUTCOME_RANK`; add `reportFileFor(group)` and `renderAuditReport(fixture, group)`)
- Test: `tests/feat-audit-report.test.mjs`

**Interfaces:**
- Produces: `renderAuditReport(fixture, group): string`; `reportFileFor(group): string`; exported `OUTCOME_RANK`.

- [ ] **Step 1: Write the failing tests** on a small synthetic fixture (5 to 6 rows across `parses`, `partial`, `unsupported`, `mythicPointExcluded`, one `parses-with-modification`): section order follows `OUTCOME_RANK`; counts line; the row cells (cost `free`, `1`, `?`; mythic `2` and `2 +extra`); escaping of `|` and newline; Detail rules from Planner decisions; empty group → header plus `_No rows._`; unknown outcome appended; output ends with exactly one `\n`; two renders identical; no `description` text appears even when a row carries one.
- [ ] **Step 2: Run** `npx vitest run tests/feat-audit-report.test.mjs` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1229: feat audit report renderer"`

### Task 2: Write path, generated reports, staleness test

**Files:**
- Modify: `tools/audit-archetype-feats.mjs` (the write loop and its header usage comment)
- Create: `docs/audits/<group>-feat-audit.md` x5 (generated)
- Test: `tests/feat-audit-report.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: the tool writes `join(root, "docs/audits", reportFileFor(group))` (creating the directory) right after each fixture write, for every group; the usage comment names the new output.

- [ ] **Step 1: Write the failing tests:** for each of the five groups, `renderAuditReport(JSON.parse(fixture), group)` equals the committed `docs/audits/<group>-feat-audit.md`, failing with a message that includes `PF2E_SYSTEM_PACKS_DIR=<path> node tools/audit-archetype-feats.mjs <group>`; an in-memory copy of one fixture with one row's outcome changed renders differently from the committed file (the negative control).
- [ ] **Step 2: Run** → FAIL (files absent). **Step 3: Implement** the write loop change, then generate the five reports from the committed fixtures with a one-off `node -e` that imports `renderAuditReport` and `reportFileFor` and writes them (no pf2e install needed; do not rerun the full tool, which would rewrite the fixtures). **Step 4: Run** `npx vitest run tests/feat-audit-report.test.mjs tests/archetype-mythic-audit.test.mjs` → PASS, and check `git diff --stat` shows only the new files and the tool/test edits.
- [ ] **Step 5: Gate:** full `npx vitest run` → PASS.
- [ ] **Step 6: Commit** `git add -A && git commit -m "#1229: write and test the published feat audit reports"`; open the PR (body "Refs #1229"); merge; since nothing needs a live check, close #1229 by hand after the merge with a comment naming the PR; release `in progress` and `claimed`.
