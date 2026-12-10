# pf2e Data Directory Version Check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Audit tools and tests that read `~/pf2e-data` fail loudly when it is not the pinned pf2e version (8.7.2) instead of using stale data silently, then regenerate the mechanical fixtures from correct data.

**Architecture:** A shared `tools/lib/pf2e-data-dir.mjs` resolves the packs directory, reads the version from the parent `package.json` (and `system.json` where present) and requires an exact match with `EXPECTED_PF2E_VERSION`. Six audit tools and eight tests call it. Fixture regeneration is a separate, later PR that waits on the owner's ops work (Part A). Nothing under `scripts/` changes.

**Tech Stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-pf2e-data-dir-version-check-design.md` (#1909; related #1805, #1402, #1118)

## Global Constraints

- `EXPECTED_PF2E_VERSION = "8.7.2"`. Resolution order: `PF2E_DATA_PACKS_DIR`, else `~/pf2e-data/packs/pf2e`. Exact match required; a mismatch fails naming the directory, the version found and the version expected. `PF2E_DATA_ALLOW_VERSION=<x>` is the deliberate override (accepts version `<x>`). Whoever upgrades the live system bumps the constant in the same PR and regenerates.
- Tests: a missing directory skips (as today); a present directory at the wrong version fails with the helper's message. The hardcoded `/home/cjohannsen/pf2e-data` paths go.
- Audit tools print the version read and fail on a mismatch.
- Reviewed tables whose text drifted are NOT re-pinned: each gets its own ticket (filed by the specifier). Mechanical audit outputs are regenerated and their diffs reviewed.
- The 18 specs and plans that cite the path stay as history.
- **Ordering gate (Part A):** moving `~/pf2e-data` to the 8.7.2 tag is an owner-approved ops task, not part of this plan. Because the tests now fail on a stale checkout, Tasks 1 to 4 must not merge before Part A is confirmed done (the worker runs `node -e "console.log(require('/home/cjohannsen/pf2e-data/package.json').version)"` and sees `8.7.2`); if not, stop, tell the dispatcher, and leave the branch unmerged. Task 5 also waits on Part A.
- Foundry 14 only. Deployment impact: none for Part B. Architecture impact: `tools/lib/` is outside the architecture generator's scan (`tools/generate-architecture-graph.mjs` walks `scripts/` and `tools/agent-service/`), so `docs/architecture.md` is not expected to change; the worker runs `update-architecture-docs`, commits any diff and otherwise records "no change".
- Runtime-adjacent change: `tools/` and `tests/` count as non-docs, so the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **Tests that also read `~/pf2e-data` but are not in the spec's list:** `tools/audit-archetype-feats.mjs`, `tools/audit-character-reactions.mjs`, `tools/audit-creature-environments.mjs`, `tools/audit-toggle-marked-effects.mjs`, `tools/build-creature-art-pack.mjs`, `tests/feat-audit-report.test.mjs`, `tests/character-reaction-coverage.test.mjs`. This plan follows the spec's list of six tools and eight tests only and tells the specifier about the rest; adding them later is one-line each once the helper exists.
- **Helper shape** (pure, injectable for tests): `resolvePf2eDataDir({ env, home, fs }): { packsDir, root }`; `readPf2eVersion({ root, fs }): { version, source }`; `checkPf2eDataDir(opts): { ok, packsDir, version, expected, reason? }` (never throws); `requirePf2eDataDir(opts)` throws an Error with the failure message; `describePf2eDataDir(result)` is the one-line "pf2e data 8.7.2 at <dir>" text the tools print. A missing directory returns `{ ok: false, missing: true }` so tests can skip.
- **Test pattern:** each test file computes `const data = checkPf2eDataDir()` at module top, uses `describe.skipIf(data.missing)` / `it.skipIf`, and calls `requirePf2eDataDir()` inside the guarded test so a wrong version fails there with the message.

## Review Focus

- Directory missing: tests skip, tools exit with a clear "set PF2E_DATA_PACKS_DIR" message (not a stack trace).
- `package.json` missing or unparseable in the parent: fails naming the file, not a skip.
- `PF2E_DATA_ALLOW_VERSION` set to the found version: passes with a printed note; set to a different version: still fails.
- A path given with a trailing slash or a `~` in `PF2E_DATA_PACKS_DIR`: resolves to the same root.
- `system.json` disagreeing with `package.json`: fails naming both.

---

### Task 1: The shared helper

**Files:**
- Create: `tools/lib/pf2e-data-dir.mjs`
- Test: `tests/pf2e-data-dir.test.mjs`

**Interfaces:**
- Produces: `EXPECTED_PF2E_VERSION`, `resolvePf2eDataDir`, `readPf2eVersion`, `checkPf2eDataDir`, `requirePf2eDataDir`, `describePf2eDataDir` as above.

- [x] **Step 1: Write failing tests** with a fake `fs` (map of path to content) for every Review Focus line plus the happy path and the exact failure message ("`<dir>` is pf2e `<found>`, expected `<expected>` ...").
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/pf2e-data-dir.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement** the helper.
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add tools/lib tests/pf2e-data-dir.test.mjs
git commit -m "feat: shared pf2e data directory version check (Refs #1909)"
```

### Task 2: The six audit tools

**Files:**
- Modify: `tools/audit-area-heals.mjs`, `tools/audit-check-heals.mjs`, `tools/audit-prose-abilities.mjs`, `tools/audit-spell-outcomes.mjs`, `tools/audit-strike-long-tail.mjs`, `tools/audit-transformations.mjs`
- Test: `tests/pf2e-data-dir-tools.test.mjs` (new: each tool module exports or exposes no behavior change except that its directory resolution goes through the helper; assert by importing the tool's resolver where one is exported, or by running the tool with `PF2E_DATA_PACKS_DIR` pointed at a fake wrong-version dir and expecting a non-zero exit and the message)

- [x] **Step 1: Write failing tests** per tool: wrong version exits non-zero naming the directory, found and expected versions; correct version prints "pf2e data 8.7.2 at <dir>" first.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/pf2e-data-dir-tools.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.** Replace each tool's inline `process.env.PF2E_DATA_PACKS_DIR ?? ...` with `requirePf2eDataDir()` and print `describePf2eDataDir`.
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add tools tests/pf2e-data-dir-tools.test.mjs
git commit -m "feat: audit tools check the pf2e data version (Refs #1909)"
```

### Task 3: The eight tests

**Files:**
- Modify: `tests/afflictions-logic.test.mjs`, `tests/dungeon-critical-deck.test.mjs`, `tests/dungeon-strike-riders.test.mjs`, `tests/npc-area-move-abilities.test.mjs`, `tests/npc-prose-table.test.mjs`, `tests/npc-transformation-coverage.test.mjs`, `tests/npc-transformation-entries.test.mjs`, `tests/summon-derive.test.mjs`

- [x] **Step 1: Write the failing check:** with `PF2E_DATA_PACKS_DIR` pointed at a temp dir whose `package.json` says 7.11.3, each of the eight files' pack-dependent tests fail with the helper's message; with the directory absent they skip (run each file twice with the env set that way and assert the exit codes in a shell loop; record the results in the PR).
- [x] **Step 2: Run to verify failure:** `PF2E_DATA_PACKS_DIR=<fake 7.11.3 dir>/packs/pf2e npx vitest run tests/npc-prose-table.test.mjs` Expected: currently PASS (no check), which is the failure to fix.
- [x] **Step 3: Implement** the pattern from the planner decisions; remove every hardcoded `/home/cjohannsen/pf2e-data` path.
- [x] **Step 4: Run to verify pass:** the loop from Step 1 gives skip for absent, fail for 7.11.3, pass for a fake 8.7.2 dir with the needed files (for the real data, run the eight files against the real directory only after Part A).
- [x] **Step 5: Commit**
```bash
git add tests
git commit -m "test: pf2e-data-reading tests fail on a wrong pf2e version (Refs #1909)"
```

### Task 4: Docs, architecture check, bump, PR (after Part A)

- [ ] **Step 1:** Document the expected path, the version requirement and `PF2E_DATA_ALLOW_VERSION` where the audit tools are described (README.md section on the tools or the tools' own header comments, whichever lists them today).
- [ ] **Step 2:** Run the `update-architecture-docs` skill; commit a diff if any, else note "no change".
- [ ] **Step 3:** Confirm Part A is done (see the ordering gate), then `npx vitest run` Expected: PASS against the real 8.7.2 directory.
- [ ] **Step 4:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 5: PR.** Body says "Refs #1909" (no closing keyword). Merge with an explicit `--subject/--body`; the issue stays open for Task 5.
```bash
git add README.md docs module.json
git commit -m "chore: document the pf2e data requirement and bump version for #1909"
```

### Task 5: Fixture regeneration (separate PR, after Part A and Task 4)

**Files:**
- Modify: `tests/fixtures/npc-other-reaction-audit.json` (the 35 rows first), `tests/fixtures/phantom-mount-summoners.json`, and every fixture the six tools generate

- [ ] **Step 1:** Run each tool against the 8.7.2 directory and capture the diff of each fixture.
- [ ] **Step 2:** Review the diffs: mechanical changes (counts, newly present or removed rows) are kept; a reviewed table whose pinned item text changed is NOT re-pinned: leave the table, record each changed entry with the old and new text in the PR body and a comment on #1909 for the specifier to file one ticket per drifted table.
- [ ] **Step 3:** `npx vitest run` Expected: PASS; any reviewed-table test that now fails on drift is listed in the PR, not edited away.
- [ ] **Step 4:** Bump `module.json` as in Task 4, open the PR with "Refs #1909", merge with an explicit `--subject/--body`.
- [ ] **Step 5:** Set `verification` is not needed (no live behavior); the worker comments the drift list, removes `in progress` and `claimed`, and leaves the issue open for the specifier's drift tickets before closing.
```bash
git add tests/fixtures module.json
git commit -m "chore: regenerate audit fixtures from pf2e 8.7.2 (Refs #1909)"
```
