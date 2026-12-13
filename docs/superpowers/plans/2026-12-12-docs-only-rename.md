# Docs-Only Classifier Rename Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** A runtime file renamed into `docs/` (or another docs-only path) is classified as a runtime change by every tool that makes a docs-only decision, so the PR bumps, versions and runs the full suite.

**Architecture:** One helper `changedPathsIn(cwd, rangeArgs)` in `tools/lib/changed-paths.mjs` runs `git diff --name-only --no-renames <rangeArgs>` and is the only place a docs-only decision reads paths from. `tools/check-version-bump.mjs`, `tools/assign-version.mjs` and `tools/classify-pr-paths.mjs` all call it. `tools/lib/docs-only.mjs` does not change.

**Tech Stack:** Node 20 ESM (built-ins only: these tools run before `npm ci`), git, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-docs-only-rename-design.md`; builds on #2064, #2386 and #2462.

## Global Constraints

- The helper uses only `node:child_process`; `--no-renames` lists both sides of a rename (the old runtime path as a deletion and the new docs path as an addition).
- Call sites (current): `tools/check-version-bump.mjs:128` (push `HEAD^ HEAD`; PR `origin/main...HEAD`), `tools/assign-version.mjs:44` (`<tagCommit> HEAD`; `git ls-files` stays as is for the no-tag case, it is not a diff), `tools/classify-pr-paths.mjs:20` (`<base>...HEAD`, already `--no-renames`, now routed through the helper so there is one copy).
- The worker re-greps `tools/`, `.github/`, `scripts/` and `.claude/` for `--name-only` and `--name-status` before editing; the planner's grep found only the three above (none in `.github/`, `scripts/` or `.claude/`). Any other caller found is routed through the helper.
- Behavior: runtime file renamed into `docs/` is not docs-only; docs-to-docs rename stays docs-only; empty diff stays docs-only; a git failure still throws in `check-version-bump` and `assign-version` and still fails safe (`docs_only=false`) in `classify-pr-paths`.
- Runtime/tooling change (`tools/`, `tests/`): a code-module version from #2386's assign-version job (the worker does not hand-bump). This plan PR is docs-only. "Refs #2466, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

These tools read git, not Foundry data. The shape that matters is git's own output, checked by a real temporary repository: `git diff --name-only <a> <b>` after `git mv scripts/x.mjs docs/x.mjs` lists only `docs/x.mjs`; with `--no-renames` it lists `docs/x.mjs` and `scripts/x.mjs`. For a copy detection config (`diff.renames=copies`) `--no-renames` also disables it. No actor, item or spell field is read.

## Review Focus

- A rename of a script into `docs/` makes both `check-version-bump` and `assign-version` require a bump (Tasks 1, 2).
- A docs-to-docs rename is still docs-only (Task 1).
- A user git config with `diff.renames` set cannot change the result (Task 1).
- An empty diff and a git error behave as before (Tasks 1, 2).

## Planner findings

- `classify-pr-paths.mjs` is already correct; routing it through the helper removes the only duplicated copy of the flag so the next caller cannot drift.
- The `ls-files` branch in `assign-version.mjs` (no tag yet) lists current files, so renames do not arise there and it stays.
- `diff.renames` in a runner's git config could re-enable rename detection for a caller that omits the flag, which is why the flag is explicit in the one helper.

---

### Task 1: The helper and `check-version-bump`

**Files:**
- Create: `tools/lib/changed-paths.mjs`
- Modify: `tools/check-version-bump.mjs` (line ~128), `tools/classify-pr-paths.mjs` (`changedPaths`)
- Test: `tests/changed-paths.test.mjs` (new), `tests/check-version-bump.test.mjs`, `tests/classify-pr-paths.test.mjs`

**Interfaces:**
- Produces: `changedPathsIn(cwd: string, rangeArgs: string[]) => string[]` (trimmed, non-empty lines of `git diff --name-only --no-renames ...rangeArgs`; throws on a git error).

- [x] **Step 1: Write the failing tests** with a real temp repository (the pattern in `tests/classify-pr-paths.test.mjs`: `mkdtempSync`, `git init -b main`, set user, commit): after `git mv tools/example.mjs docs/example.mjs`, `changedPathsIn(dir, ["HEAD^", "HEAD"])` lists both paths; a docs-to-docs rename lists two docs paths and `isDocsOnly` is true; with `git config diff.renames true` set in the repo the result is unchanged; an empty range returns `[]`; a bad ref throws. In `check-version-bump.test.mjs`: `runCheck({ mode: "push", cwd })` on the rename commit returns a required manifest (not "docs-only or empty diff"), and the PR mode on a branch with the rename does too; a docs-to-docs rename still returns the docs-only message.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/changed-paths.test.mjs tests/check-version-bump.test.mjs` FAIL.
- [x] **Step 3: Implement** the helper, then change the `check-version-bump.mjs` call (`changedPathsIn(cwd, pushMode ? ["HEAD^", "HEAD"] : [`${baseRef}...HEAD`])`) and make `classify-pr-paths.mjs` `changedPaths` call it (its catch-and-fail-safe behavior stays).
- [x] **Step 4: Run to verify they pass,** plus `tests/classify-pr-paths.test.mjs`. PASS.
- [x] **Step 5: Commit** `fix(#2466): list changed paths without rename detection`.

---

### Task 2: `assign-version` and the final grep

**Files:**
- Modify: `tools/assign-version.mjs` (line ~44)
- Test: `tests/assign-version.test.mjs`

**Interfaces:**
- Consumes: `changedPathsIn`.

- [x] **Step 1: Write the failing tests:** in a real temp repo with a `v1.0.0` tag, a commit that renames `scripts/a.mjs` to `docs/a.mjs` makes `planOnce`/the exported planner return a bump edit for the code manifest (not a docs-only skip); a docs-to-docs rename since the tag still skips with the docs-only reason; a repo with no tag still uses `ls-files`.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement** the call-site change (`tagCommit ? changedPathsIn(cwd, [tagCommit, "HEAD"]) : lines(run(cwd, ["ls-files"]))`); then re-grep `tools/`, `.github/`, `scripts/`, `.claude/` for `--name-only` and `--name-status` and add a test in `tests/changed-paths.test.mjs` that reads the three tool files and asserts none contains `"--name-only"` outside the helper (so a future caller cannot reintroduce the bug).
- [x] **Step 4: Run to verify they pass,** plus `tests/assign-version-cli.test.mjs`, `tests/check-version-bump-cli.test.mjs`, `tests/test-workflow-docs-only.test.mjs` and `tests/docs-only.test.mjs`. PASS.
- [x] **Step 5: Commit** `fix(#2466): assign-version reads renames as runtime changes`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2466, stays open"); no hand version bump (#2386); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none (`docs/architecture.md` covers `scripts/` and `tools/agent-service/`; a `tools/lib/` helper is outside it).
- **Deployment impact:** `tools/` change: a code-module version from the assign-version job, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a throwaway PR that renames a script into `docs/` shows `docs_only=false` in the `test` workflow and the full suite runs; a pure docs PR still reports docs-only.
- **Owner-review points:** none.
