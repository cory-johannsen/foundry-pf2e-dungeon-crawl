# Count the `minor` and `major` labels only from PRs that changed the module's paths (#3139)

Refs #3139, #1574, #2386. Builds on `tools/assign-version.mjs`, `tools/lib/assign-version.mjs` (`decideModule`, `nextVersion`), `tools/lib/changed-paths.mjs` and `docs/superpowers/specs/2026-12-19-1-0-release-criteria-design.md` (the `major` label).

## Problem

In `planOnce`, `shas` is every commit since a module's last tag, and the loop `for (const sha of shas) if ((await labelsFor(sha)).includes("minor"))` counts a `minor` label from any of them. A code PR labelled `minor` therefore also makes the next art-only change a minor bump of `pf2e-dungeon-crawl-art`, and the reverse. Found in the planner's #1574 plan review and confirmed by the reporter.

## The module's own path rule

`decideModule` asks `requiredManifests(changedPaths).includes(manifest)`: docs-only changes need none, `modules/art/` needs the art manifest, the rest of the repo outside the docs list needs the code manifest, and a change to both needs both (CLAUDE.md "Versioning").

## Design

1. **Per-commit paths.** For each commit in `shas`, read the paths that commit changed (`changedPathsIn(cwd, [`${sha}^`, sha])`, the helper already used for the module's total). The merges are squash commits with one parent. A root commit or an unreadable diff falls back to "not counted" with a `::warning::` line in the job log, so a patch is never turned into a minor by a misread and the log says why.
2. **Scoped label count.** A commit's label counts toward a module only when `requiredManifests(thoseCommitPaths).includes(manifest)`. A PR touching both modules counts for both, matching the Versioning rule that a change to both gets both. Commits that do not touch the module are skipped before the API call, so there are fewer `gh` calls, not more.
3. **The same scoping for `major`.** The #1574 design adds a `major` label read the same way. The label lookup returns the highest label seen (`major` over `minor` over none) instead of a boolean, with the same scope rule. If `major` is not built yet when this lands, the helper returns `minor` or none and the #1574 plan extends it.
4. **No other change.** A `minor` code PR followed by an art-only change now gives the art module a patch, and the reverse; docs-only commits never contribute a label.

## Left out

Reading labels from PRs that touched neither module's paths (they carry no release), and re-running history to correct tags already cut (a `minor` that leaked into an art tag earlier stays as released).

## Owner-review points

None. The judgment call is the unreadable-diff fallback (not counted, warned in the log) rather than failing the release job, because a failed job blocks every release.

## Testing

In `tests/assign-version.test.mjs`: a `minor` code PR plus a later art-only PR gives the art module a patch; a `minor` art PR plus a later code PR gives the code module a patch; a `minor` PR touching both modules gives both a minor; a docs-only commit carrying `minor` counts for neither; an unreadable diff is not counted and logs the warning; the existing minor and no-label cases still pass. Fixtures use the live `gh api .../pulls` label shape and real git history in a temp repo, as the current tests do.

## Architecture impact

None.

## Deployment impact

`tools/` change only (CI-run): no world reload. Per CLAUDE.md, `tools/` is a tooling change and gets a version from the job as usual.
