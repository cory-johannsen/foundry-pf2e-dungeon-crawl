# Docs-only classifier misses renames (#2466)

Refs #2466, stays open as the tracker. Refs #2064 and #2462. Found by worker-2 while building #2462 (PR #2464).

**Builds on:** `tools/check-version-bump.mjs` (#2064), `tools/assign-version.mjs` (#2386), `tools/lib/docs-only.mjs` (`isDocsOnly`) and `tools/classify-pr-paths.mjs` (#2462).

## Problem

`tools/check-version-bump.mjs` (line ~128, push mode `HEAD^ HEAD`, PR mode `<base>...HEAD`) and `tools/assign-version.mjs` (line ~44, `<tagCommit> HEAD`) list changed paths with `git diff --name-only`, which collapses renames. A runtime file renamed into `docs/` (or another docs-only path) shows only its new docs path, so `isDocsOnly` classifies the PR as docs-only. That skips the version check, and once #2462 lands it would also skip the full test suite. The removed runtime path is a runtime change that should bump and be tested. `tools/classify-pr-paths.mjs` already uses `--no-renames` and is correct.

## Approaches

1. **One shared path-list helper using `--no-renames`, called by both tools (chosen).** A rename is read as a delete of the old path plus an add of the new one, so both are classified.
2. Add `--no-renames` inline in each call. Fixes today's two callers but leaves the next one to repeat the bug. Rejected.
3. Read `--name-status` and parse both sides of a rename. More parsing for the same result. Rejected.

## Design

1. **The helper.** One function in `tools/lib/` builds the changed-path list with `git diff --name-only --no-renames <range>` and is the only place a docs-only decision reads paths from. `check-version-bump.mjs` and `assign-version.mjs` both call it.
2. **No other callers.** At implementation time the worker re-greps `tools/`, `.github/`, `scripts/` and `.claude/` for any other `--name-only` or `--name-status` feeding a docs-only decision, and routes it through the helper.
3. **Behaviour.** A runtime file renamed into `docs/` is non-docs: the PR bumps and runs the full suite. A pure docs rename (docs to docs) stays docs-only. The definition in `tools/lib/docs-only.mjs` does not change.
4. **Tests.** A real temporary git repo renames a script into `docs/`; the classification must be non-docs and a version bump required. It covers `check-version-bump.mjs` and `assign-version.mjs`, and a docs-to-docs rename still classifies as docs-only.
5. **Left out.** Any change to what counts as docs-only.

## Testing

As above; the tests use a real temp repo, not mocked git output, because the bug is in git's own rename detection.

## Architecture impact

None: a new helper in `tools/lib/`.

## Deployment impact

`tools/` change: a code-module version bump, no container restart.
