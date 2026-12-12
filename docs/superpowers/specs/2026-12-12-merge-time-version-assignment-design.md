# Assign the module version at merge time (#2386)

Refs #2386, stays open as the tracker. Owner decision ("yes, spec the merge-time version assignment", relayed by the dispatcher 2026-12-12); approach, label, cutover and token chosen by the owner in the foreground session.

**Builds on:** `tools/check-version-bump.mjs` (#2064), `tools/lib/docs-only.mjs`, `.github/workflows/release.yml` (#1992), `.github/workflows/test.yml`, `tests/module-manifests.test.mjs`, and CLAUDE.md's Versioning rules.

## Problem

A slow `test` run lets another PR merge first. The waiting PRs then fall below `main`, fail the version check (`check-version-bump.mjs --pr` compares a PR with the tip of `main`) or conflict on the `module.json` version line, and workers re-bump by hand. About eight PRs hit this on 2026-12-12 (#2138, #2142, #2157, #2125, #2322, #2328, #2319, #2337; #2267 conflicted and never started its check). The owner's goal: no hand-bumping of versions in PRs.

Facts that shape the answer:
- Installed copies read each manifest's `manifest` URL, a raw URL on `main`, so the version on `main` must move on every runtime merge or installs never see an update.
- No merge queue is available (the repo is owned by a personal account, public; the ruleset "main" is disabled and the classic protection has no queue option), and transferring the repo to an organization is off the table (every manifest, download and release URL and every install's update check point at the current account).
- `main` is protected by the required check `test` (strict off, no required reviews, admins not enforced). The built-in `GITHUB_TOKEN` is not an admin and a PR opened with it never triggers `test`, so anything that commits to `main` needs a token of an admin.
- Today `check-version-bump.mjs --push` flags any non-docs merge that did not change the version, so a merge without a hand-bump would turn `main` red.

## Approaches

1. **A post-merge job assigns the version and commits it to `main` (chosen).** PRs stop touching the two fields, so there is nothing to conflict on or go stale. Needs a token of the owner's.
2. **No commits to `main`: the version lives only in release assets.** The manifest URLs would point at a release asset. No token, but it changes how every install finds updates, both modules share one `releases/latest`, and the repo's `module.json` would stop showing the real version, which tests and live-version checks rely on. Rejected.
3. **Keep hand-bumps and add a bot that re-bumps stale PRs.** Still needs the token, still conflicts on `module.json`, and still burns an 8.5-minute re-run per fix. Rejected.

## Design

1. **What PRs do.** A PR no longer changes `version` or `download` in either manifest. Which module bumps is inferred from changed paths by the check's existing `requiredManifests` rule: the code module for anything outside `modules/art/` and the docs list (`tools/lib/docs-only.mjs`), the art module for changes under `modules/art/`; docs-only changes bump nothing. A PR that is a minor release carries a `minor` label (CLAUDE.md's rule: larger features or architecture-level changes); the default is a patch.
2. **The version job.** A new first job, `assign-version`, in `release.yml`, runs on every push to `main`, serialised by a concurrency group that never cancels a run.
   - Per module it computes the changes since that module's last release tag (`v*` for code, `art-v*` for art) from `main`'s history, not from the single merge that triggered it, so a run replaced by a newer pending one cannot lose a bump.
   - If the module needs a bump, the next version is the patch above the highest of (its manifest version, its latest tag), or the minor (`x.Y+1.0`) when any PR merged since the tag carries `minor` (read through the GitHub API). It never reuses a number.
   - It is idempotent and tolerant: when the manifest version is already fresh (not yet tagged or used), as with a PR that still hand-bumped, the job does nothing for that module.
   - It makes one commit, `chore(release): v<version>[, art v<version>]`, editing `version` and the `download` URL together (`tests/module-manifests.test.mjs` fails when they disagree), and pushes it with `RELEASE_TOKEN`. A token push triggers the existing `release` and `test` runs as an ordinary push would, and the existing art-then-code release order is unchanged.
   - Loop guard: the job skips any push whose head commit is a `chore(release):` commit. If the push is rejected because another merge landed first, it fetches, recomputes and retries a few times, then fails red.
3. **The checks.**
   - The PR check, during the cutover, accepts a hand bump and no longer requires one, so no PR fails for being stale. After the cutover it fails any PR that changes `version` or `download`, compared against the merge base (`origin/main...HEAD`), never the tip of `main`.
   - The push check on `main` keeps flagging a version duplicate but stops requiring a bump on a runtime merge.
4. **Cutover.** Tolerant, with no flag day: the job and the relaxed check land together; after a settling period (a week, or when no open PR carries a bump) the PR check flips to forbidding changes to the two fields. In-flight PRs keep working throughout.
5. **Instructions.** CLAUDE.md's Versioning section and CLAUDE.local.md change in the same PR as the job: agents must not bump, the `minor` label is the one signal, and the art rule stays "changes under `modules/art/`". Plans written before the cutover may keep their bump task, which the tolerant job accepts.
6. **The token.** A fine-grained personal access token of the owner's, this repository only, Contents read and write, stored as the repository secret `RELEASE_TOKEN`. It is used only by the version job on pushes to `main`, never on pull request events, so forks and PRs cannot reach it. `main`'s protection accepts an admin's push because admins are not enforced.
7. **Failure modes.** A rejected or expired token fails the job red on `main` and leaves versions where they are, so nothing is released wrongly; the nightly run also reports it. A manual dry-run mode (`workflow_dispatch`) computes the next versions and pushes to a throwaway branch to prove the token before the first real merge.
8. **Setup steps for the owner** (no GitHub setting or secret is changed by this spec or its PR): create the fine-grained token, store it as `RELEASE_TOKEN`, run the dry-run, record the token's expiry date, and later close the settling period.
9. **Left out.** A version-bump summary comment on each merged PR, and moving the art module to its own cadence: filed by the reporter if the owner wants them.

## Testing

The pure functions the job uses are tested: changed paths to modules, next patch and minor, the tolerant skip of a fresh hand-bumped version, the `chore(release):` loop guard, and a replaced run still catching an earlier merge. The PR check is tested in tolerant and strict modes, the push check no longer requires a bump and still flags a duplicate. `tests/check-version-bump.test.mjs`, `tests/check-version-bump-cli.test.mjs`, `tests/test-workflow-version-check.test.mjs` and `tests/module-manifests.test.mjs` are updated or kept. After merge and the dry-run the ticket goes to `verification`: several PRs merged close together with no hand-bump produce one correct version commit per module and the matching releases, with no red check on `main`.

## Architecture impact

None for `docs/architecture.md` (workflow and tooling only).

## Deployment impact

None for running worlds. The change is under `.github/` and `tools/`, so it bumps the code version once (hand-bumped, the last time).
