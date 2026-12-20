# Scope the `minor` and `major` Labels to the Module's Own Paths Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `tools/assign-version.mjs` counts a PR's `minor` (and, once it exists, `major`) label toward a module only when that PR's own commit changed paths needing that module's manifest, so a code-PR `minor` no longer bumps the art module and the reverse.

**Architecture:** `planOnce` reads each commit's own changed paths (`changedPathsIn(cwd, [sha + "^", sha])`), skips commits whose `requiredManifests(paths)` does not include the module's manifest before any `gh` call, and replaces the boolean `minorLabelSeen` with the highest label seen (`major` over `minor` over none).

**Tech Stack:** Node ESM (built-ins only), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-assign-version-label-scope-design.md` (#3139)

**Depends on / coordination:** Land this BEFORE the #1574 plan (`2026-12-19-1-0-release-criteria.md`, Task 1), which is amended in the same PR to build on this lookup. If #1574 Task 1 is already merged when this is worked, extend its `major` support instead as Task 2 below describes.

## Global Constraints

- Docs-only commits never contribute a label (`requiredManifests` returns `[]`); a PR touching both modules counts for both (CLAUDE.md "Versioning": a change to both gets both).
- Commits that do not touch the module are skipped BEFORE the API call: fewer `gh` calls, not more.
- Unreadable diff (root commit, or `changedPathsIn` throws): not counted, and one `::warning::` line in the job log naming the sha, never a failed job (a failed job blocks every release) and never a minor from a misread.
- `labelsFor(sha)` is unchanged (label names of the PRs a commit belongs to). The new pure helper `highestLabel(labels): "major" | "minor" | null` ranks them.
- No world reload; `tools/` is a tooling change that gets a version from the release job, so this PR carries no `minor`/`major` label.
- Left out: reading labels from PRs touching neither module, and correcting tags already cut.

## Live data shape (per field)

| Field | Shape | How checked |
|---|---|---|
| labels from the API | `commits/<sha>/pulls` returns an Array of PR objects with `labels: [{ name }]` (`labelNames` handles strings too) | the existing `tests/assign-version-cli.test.mjs` fixtures |
| per-commit paths | `changedPathsIn(cwd, ["<sha>^", "<sha>"])` returns an Array of repo-relative paths; squash merges have one parent; a root commit has no `<sha>^` | `tools/lib/changed-paths.mjs`; the tests use real git history in a temp repo, as today |

## Review Focus

- A `minor` code PR then an art-only PR: art gets a patch. Task 1.
- A `minor` art PR then a code PR: code gets a patch. Task 1.
- A `minor` PR touching both modules: both get a minor. Task 1.
- A docs-only commit carrying `minor`: neither. Task 1.
- An unreadable diff: not counted, warning logged, job succeeds. Task 1.

---

### Task 1: Scope the lookup

**Files:**
- Modify: `tools/lib/assign-version.mjs` (add `highestLabel(labels)`; `decideModule`/`nextVersion` keep their current `minor` boolean input, fed by Task 1's `highest === "minor"`)
- Modify: `tools/assign-version.mjs` (`planOnce`: for each sha, `const paths = tryPaths(sha)` (null with a `console.log("::warning::...")` on failure); skip unless `paths` and `requiredManifests(paths).includes(manifest)`; only then `await labelsFor(sha)`; keep the best label seen; `minorLabelSeen = best === "minor"`; import `requiredManifests` from `./check-version-bump.mjs` via `./lib/assign-version.mjs`'s existing re-exports or directly)
- Test: `tests/assign-version.test.mjs`, `tests/assign-version-cli.test.mjs`, `tests/release-workflow-assign-version.test.mjs` (unchanged and green)

**Interfaces:**
- Produces: `highestLabel(labels: string[]): "major" | "minor" | null`.

- [ ] **Step 1: Write the failing tests:** `highestLabel` ranks major over minor over none and ignores other labels; the CLI tests (real git history in a temp repo, `labelsFor` stub returning `["minor"]` for the labelled PR commit): the five Review Focus cases above, plus: the existing minor and no-label cases still pass, and `labelsFor` is NOT called for a commit that does not touch the module (assert the call list); the warning case makes `changedPathsIn` throw for one sha (inject via a `deps` seam on `runAssignVersion`, or a commit with no parent) and asserts one `::warning::` line and a normal patch.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/assign-version.test.mjs tests/assign-version-cli.test.mjs`, FAIL.
- [ ] **Step 3: Implement. Step 4: Run** those plus `tests/release-workflow-assign-version.test.mjs` and the version-bump check test, PASS. **Commit** `fix(#3139): count minor and major labels only from PRs that changed the module's paths`.

### Task 2: Gate and PR

- [ ] **Step 1:** Run the files above through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`; green; `node tools/check-version-bump.mjs` reports no hand-edited version.
- [ ] **Step 2:** PR "Refs #3139, #1574, stays open" (no closing keyword), automerge with explicit `--subject/--body`; #3139 to `in review`, then `verification` (the ops-verifier confirms by reading the next release job's log on main: no live Foundry check). Deployment impact: none.

## Self-review

Spec design 1 and 2 Task 1; 3 Task 1 (`highestLabel`, with `major` handled by #1574's amended Task 1); 4 Review Focus. Testing paragraph: Task 1 Step 1. Architecture impact none.

## Review notes

- Interaction with the 1.0 cut (#1574): with path scoping, a `major` PR that also touches `modules/art/` would give the art module a major bump (2.0.0), contradicting the owner's decision that art stays at 1.0.0. So the cut PR must touch only code paths, and the #1574 plan keeps its rule that `major` is read for the code module only.
