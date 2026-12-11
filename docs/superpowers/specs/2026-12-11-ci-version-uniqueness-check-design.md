# CI version-uniqueness check (#2064)

Refs #2064, stays open as the tracker. Follow-up to #2037 (the `test` workflow, `.github/workflows/test.yml`). Owner OK given in the dispatcher session on 2026-12-10.

**Builds on:** CLAUDE.md's Versioning section, `.github/workflows/test.yml`, `.github/workflows/release.yml` (#1992: tags `v<version>` and `art-v<version>`), and the branch protection that requires the `test` check with `strict` off.

## Problem

Two PRs that bump `module.json` to the same version both go green, which is how 0.131.210 shipped twice. Branch protection requires only the `test` check and does not require branches to be up to date, and auto-merge lands a PR when its checks pass, so a PR that passed against an older main can merge after main took its number.

## Approaches

1. **A step in the existing `test` job (chosen).** Branch protection needs no change and a bad PR fails before `npm ci`.
2. A separate job. It would only gate merges if the owner added it to branch protection. Rejected.
3. Compare against main's version only. Misses reuse of a number from before release tags began (#1992). Rejected by the owner in favour of the full comparison.

## Design

1. **Where it runs.** The first step of the `test` job, with the logic in `tools/check-version-bump.mjs` (a pure comparison function that the tests cover). The step needs `fetch-depth: 0` and tags fetched.
2. **Docs-only exemption.** The step diffs the PR against current `origin/main` (three-dot, so only the PR's own changes). If every changed file is documentation the step passes: `docs/`, `README.md`, `CLAUDE.md`, `CLAUDE.local.md` and `.claude/` guidance, exactly CLAUDE.md's list. A PR that mixes docs and any other file is not docs-only. #2065 reuses this classification, so it is one shared function.
3. **The rule.** For a non-docs PR the `module.json` version must be well-formed `x.y.z`, strictly greater than the version on current `origin/main` (this fails both a duplicate and a forgotten bump), and never used before: not equal to any `v*` or `art-v*` tag and not equal to any version `module.json` has had on main (a `git log -G` search over the file's history). The same rules apply to `modules/art/module.json` when a PR changes files that module ships; the plan reads which paths belong to the art module from #1992's spec.
4. **When main moves.** The step compares against `origin/main` as fetched when the run starts, not the PR's merge base, so every re-run uses the latest main. GitHub does not re-run a PR's checks when main moves, so a PR that passed can still merge after main takes its number. The same check therefore also runs on pushes to `main`, comparing `HEAD` with its parent, so a duplicate that gets through fails the main run immediately and is visible. This is detection, not prevention. Fully closing the gap needs "require branches to be up to date before merging" in branch protection, which costs a rebase per PR; that is the owner's call and this spec does not change it.
5. **Output.** A failure names the PR's version, the conflicting source (main, a tag, or the commit that last used it) and the next free patch version.

## Testing

The same version as main fails, a lower one fails, a higher one passes, a version found in an old commit or a tag fails, a malformed version fails, a docs-only change is exempt and a mixed change is not; the workflow step runs first and uses the shared classifier; a push-to-main run compares against its parent.

## Architecture impact

None.

## Deployment impact

CI only; no container restart.
