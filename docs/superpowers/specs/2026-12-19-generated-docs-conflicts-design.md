# Conflict-free generated docs, and an alert for a stuck auto-merge (#2806)

Refs #2806, #2787, #2752, #2699, #1574. Builds on `tools/combat-symbol-graph.mjs`, `tools/generate-architecture-graph.mjs`, `.github/workflows/release.yml` (the `assign-version` job and its release token), `.github/workflows/test.yml`, `tools/classify-pr-paths.mjs` and the docs-only definition in `tools/lib/docs-only.mjs`. High priority (owner, 2026-12-19).

## Problem

Generated docs conflict on nearly every concurrent PR, and auto-merge silently waits on a conflicting PR (PR #2787 sat CONFLICTING/DIRTY for hours with auto-merge armed; PR #2752 conflicted twice; PR #2699's feat-audit report went stale after a rebase). The generated files and what pins them:

- `docs/dungeon-combat-clusters.md`: written by `tools/combat-symbol-graph.mjs`, changed 68 times in the last week. `tests/combat-symbol-graph.test.mjs` deliberately does not compare it to the live file, so `--check` is the only guard.
- `docs/architecture.md`: a 4,054-line hand-written document with a generated Mermaid block (from line 1474) pasted in from `tools/generate-architecture-graph.mjs`, changed 147 times in the last week. The tool's `GROUPS` list is hand-maintained and is a second conflict site. No test pins this file.
- `docs/audits/*-feat-audit.md` (6 files): written by the feat audit tools and pinned by `tests/feat-audit-report.test.mjs` ("committed reports are current"). They change only when audit inputs change and rarely conflict.
- A `.gitattributes` `merge=ours` driver does not help: it applies only where git is configured with the driver, and GitHub's server-side merge, which decides whether auto-merge can fire, ignores it.

## Design

1. **PRs stop regenerating `docs/dungeon-combat-clusters.md` and the Mermaid block.** A new job on every push to `main` regenerates them and commits the result as `chore(docs): regenerate generated docs`, using the release token and push pattern of `assign-version`. The commit writes only `docs/`, so it is docs-only and bumps no version. The job is idempotent (no change, no commit) and skips its own commits. A small PR check rejects a PR that hand-edits the generated regions, so the conflict cannot come back.
2. **In-place block replacement.** `docs/architecture.md` gets marker comments around the Mermaid block and the job replaces only what is between them. The prose stays hand-written; the `update-architecture-docs` skill keeps checking the prose in the PR and drops its "paste the graph" step.
3. **`GROUPS` stops being a PR edit.** A file that fits no group already appears under "Other", so PRs no longer touch the list; grouping new files is an occasional docs-only PR.
4. **The currency guarantee stays.** The feat audit reports keep their test. For the two regenerated files, the nightly run on `main` runs `combat-symbol-graph.mjs --check` and a new `--check` on the architecture graph and fails if either is stale, so the reporter's nightly check files a ticket as for any failing nightly.
5. **The alert.** A scheduled workflow (every 15 minutes, `pull-requests: write`, no secrets) lists open PRs with auto-merge armed and `mergeStateStatus` DIRTY. The first time it sees one it adds a `needs-rebase` label and a comment; if the label is still there 30 minutes later (read from the label's timeline event) it posts a second comment. It uses no `@` mentions, because every agent's PRs are authored by the owner's login and a mention would notify the owner. The dispatcher's poll can read the `needs-rebase` label and tell the worker. The label is removed when the PR is no longer DIRTY.
6. **Guidance updates.** The plan edits CLAUDE.md's architecture-docs line, the `update-architecture-docs` skill and the `extract-combat-cluster` skill so workers no longer regenerate those files in a PR (a docs-only change).
7. **Left out.** The golden audit fixtures under `tests/fixtures` (they conflict only when two PRs change the same audit input) and a bot that rebases PRs.

## Owner-review points

A CI job commits to `main` after each merge: the same mechanism as the release commit, but a second bot commit on `main`. The alternative, regenerating in PRs and only adding the alert, does not remove the conflicts. Until the job's commit lands, a few minutes after each merge, `main`'s generated docs lag by one merge.

## Testing

The job's script replaces only the block between the markers and is idempotent; the generated-region check rejects an edit inside the markers and accepts one outside; the nightly `--check` fails on a stale file and passes on a current one. The alert labels and comments on a DIRTY PR with auto-merge, posts the second comment after 30 minutes, ignores a non-DIRTY or non-auto-merge PR and removes the label when the PR is clean. The feat audit currency test still passes. Fixtures carry the real shape of the `gh` PR list output (`mergeStateStatus`, `autoMergeRequest`) as well as a hand-written one.

## Architecture impact

`docs/architecture.md` gets the markers and the workflow description.

## Deployment impact

CI only; no container restart.
