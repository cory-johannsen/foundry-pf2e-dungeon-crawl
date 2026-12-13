# Merge-Time Version Assignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** PRs stop hand-bumping `version`/`download`; a first job `assign-version` in `release.yml` bumps each module on `main` after a merge and pushes one `chore(release): v<version>[, art v<version>]` commit, so a slow `test` run can no longer leave a PR stale.

**Architecture:** Pure decision functions in `tools/lib/assign-version.mjs` (changed paths to modules, next patch/minor, tolerant skip, loop guard, text edit of the two manifest fields), a git-and-GitHub CLI `tools/assign-version.mjs` that the workflow runs, a relaxed `tools/check-version-bump.mjs` (tolerant PR mode, optional strict mode, push mode without a required bump), and `release.yml` rewired so the art and code release jobs run on the commit the version job produced.

**Tech Stack:** GitHub Actions, Node 20 built-ins (no `npm ci` before the version steps), `git`, `gh`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-merge-time-version-assignment-design.md`; builds on #2064 (`tools/check-version-bump.mjs`, `tools/lib/docs-only.mjs`), #1992 (`release.yml`, two modules), `tests/module-manifests.test.mjs`.

## Global Constraints

- Tags: code `v<version>`, art `art-v<version>`; manifests `module.json` and `modules/art/module.json`; each bump edits `version` and the `download` URL together (`.../releases/download/v<version>/module.zip`, `.../releases/download/art-v<version>/module.zip`); never reuse a number (`tests/module-manifests.test.mjs` keeps failing on a disagreement).
- Next version: the patch above `max(manifest version, latest tag)`; the minor (`x.Y+1.0`) when any PR merged since the module's last tag carries the label `minor`. Docs-only changes bump nothing (`requiredManifests`, `tools/lib/docs-only.mjs`).
- Changes since the last tag come from `main`'s history, not from the triggering merge. Tolerant skip: a manifest version that is above its latest tag and has no tag itself is fresh; the job does nothing for that module.
- One commit, subject `chore(release): v<version>[, art v<version>]`, pushed with the repository secret `RELEASE_TOKEN`; the job skips a push whose head commit subject starts `chore(release):`; a rejected push is retried (fetch, recompute, push) a few times (3), then the job fails red.
- `RELEASE_TOKEN` is used only on `push` to `main` and `workflow_dispatch`, never on a pull request event. No GitHub setting, label or secret is changed by this plan or by a worker: the owner steps go on an `ops` ticket (Task 5).
- The commit identity is the generic `github-actions[bot]` (no personal name or email).
- Runtime impact: none for worlds (`.github/`, `tools/`, tests, `CLAUDE.md`). The implementation PR bumps the code version once by hand (the last hand bump); this plan PR is docs-only. "Refs #2386, stays open".

## Live shape of the fields read

No actor, item or spell fields are read. The live shapes here are git's and GitHub's, checked read-only on 2026-12-12 against this repository; fixtures use them as-is.

| Field | Shape (checked) |
|---|---|
| `gh api repos/<repo>/commits/<sha>/pulls` | an **Array** of full PR objects (36 keys each); labels are `labels: [{ name, ... }]` objects, **not** strings; a direct-to-main commit returns `[]`; the merge commit of a squash returns the one merged PR with `state: "closed"` |
| tags | `git tag -l 'v*' 'art-v*'` plain names; latest code tag `v0.134.76`, art `art-v1.0.0`; sort numerically per part (`compareVersions`), never lexically |
| manifests | top-level `"version"` (module.json line 5, art line 5) and `"download"` (last line); module.json has exactly one `"version"` key (grep-checked), so a line-anchored edit is safe; art `version` is `1.0.0` |
| repo permissions with the owner's token | `permissions.admin: true`; branch protection `main`: required check `test`, `enforce_admins: false`, `strict: false` |
| label `minor` | **does not exist** in the repo yet (checked): the owner or an `ops` step creates it (Task 5) |

## Review Focus

- A run replaced by a newer pending run (GitHub keeps one pending) still catches the earlier merge's bump (Task 1, Task 2).
- A PR that still hand-bumps (tolerant) is not bumped twice, and its stale hand-bump never fails the PR check (Tasks 1, 3).
- Both modules needing a bump in one run produce one commit with both versions (Task 2).
- A `minor` label on a merge older than the triggering push is still honoured (Task 2).
- The release jobs run on the commit the version job pushed, not on the pre-bump trigger sha (Task 4).
- A missing `RELEASE_TOKEN` must not turn `main` red or block merges before the owner finishes setup; a present-but-rejected token must (Task 4).

## Planner findings (spec/repo drift)

- **`CLAUDE.local.md` is untracked** (`git ls-files` finds none; it is the owner's private file) and the copy loaded in this session holds only subagent progress-file rules, no versioning text. It cannot change in a PR. The plan changes `CLAUDE.md` only; if the owner's local file mentions bumping, that is the owner's edit.
- **A throwaway branch does not prove the token passes `main`'s protection** (branch protection does not apply to it). The dry-run (Task 4) proves what it can: a push of a throwaway branch (contents write) and, from the API, `permissions.admin` and `enforce_admins: false`. The first real merge is the final proof, and a rejection there is harmless (job red, nothing released).
- **Missing secret.** Before the owner stores `RELEASE_TOKEN`, every push to `main` would fail the job. The plan makes an *absent* secret a notice-and-skip (agents still hand-bump, which the tolerant job accepts) and a *rejected* secret red, as the spec says for a bad token.
- **CLAUDE.md change moves out of the job's PR.** The spec puts the instruction change in the same PR; but telling agents "do not bump" before the token exists would stop versions moving. Task 5 is a separate docs-only PR, done only after the owner confirms the dry-run. Owner-review point 1.
- **Release jobs checkout.** Today both release jobs check out `$GITHUB_SHA` and `--target "$GITHUB_SHA"`; with a bump commit pushed after the trigger, the new version's tag must target the pushed commit. The version job outputs `head`; both release jobs check out and target it. Because the workflow-level concurrency group is serialised, the version job of a later run never overlaps a release.
- **`minor` label** is read per commit since the tag through the pulls API (shape above); the label does not exist yet.

---

### Task 1: Pure decision functions

**Files:**
- Create: `tools/lib/assign-version.mjs`
- Test: `tests/assign-version.test.mjs` (new)

**Interfaces:**
- Consumes: `parseVersion`, `compareVersions`, `requiredManifests`, `CODE_MANIFEST`, `ART_MANIFEST` from `tools/check-version-bump.mjs`.
- Produces:
  - `latestTagVersion(tagNames, prefix) => string | null` (prefix `"v"` or `"art-v"`; the `v` prefix must not match `art-v` names).
  - `nextVersion({ manifestVersion, latestTag, minor }) => string` (patch above the max of the two, or `x.Y+1.0` above the max when `minor`).
  - `decideModule({ manifest, manifestVersion, tagNames, changedPaths, minorLabelSeen }) => { bump: false, reason } | { bump: true, version }`: no bump when `requiredManifests(changedPaths)` omits `manifest`, or when the manifest version is fresh (above its latest tag and untagged) with reason `"fresh"`.
  - `isReleaseCommit(subject) => boolean` (starts `chore(release):`); `releaseSubject({ code, art }) => string` (`chore(release): v1.2.3`, `chore(release): art v1.0.1`, or `chore(release): v1.2.3, art v1.0.1`).
  - `applyVersion(manifestText, version, downloadPrefix) => string`: replaces the top-level `"version"` line and the `"download"` line only (line-anchored, formatting and every other line untouched); throws when either line is not found exactly once.

- [ ] **Step 1: Write the failing tests** (names and assertions):
  - `latestTagVersion(["v0.134.9","v0.134.76","art-v1.0.0"], "v")` is `0.134.76` (numeric, not lexical; ignores `art-v`); with `"art-v"` it is `1.0.0`; no tags is null.
  - `nextVersion({ manifestVersion: "0.134.76", latestTag: "0.134.76" })` is `0.134.77`; with manifest `0.134.70` and tag `0.134.76` it is `0.134.77` (tag wins); manifest above tag `0.134.80` vs `0.134.76` is `0.134.81`; `minor: true` from `0.134.76` is `0.135.0`; null tag works.
  - `decideModule`: docs-only paths give `bump: false`; a code path with the manifest equal to its latest tag gives `{ bump: true, version: "0.134.77" }`; a code path with manifest `0.134.80` above tag `0.134.76` and no `v0.134.80` tag gives `bump: false, reason: "fresh"`; a `modules/art/` path bumps only the art manifest; `.github/` and `tools/` paths bump the code manifest; `minorLabelSeen: true` gives the minor; a manifest version that has a tag is never fresh.
  - `isReleaseCommit("chore(release): v1.2.3")` true; `"feat: x (#1)"` false; `"Revert \"chore(release): v1\""` false. `releaseSubject` the three forms.
  - `applyVersion` on the real `module.json` text (read from the repo in the test) changes exactly two lines (diff of line lists), result parses, `download` matches `.../releases/download/v<new>/module.zip`; on text with two `"version"` lines at top level it throws; the art manifest with prefix `art-v` works.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/assign-version.test.mjs` FAIL (module missing).
- [ ] **Step 3: Implement** `tools/lib/assign-version.mjs` (Node built-ins only).
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2386): version-assignment decision functions`.

---

### Task 2: The assign-version CLI against real git

**Files:**
- Create: `tools/assign-version.mjs`
- Test: `tests/assign-version-cli.test.mjs` (new; throwaway repo plus a bare repo as `origin`, as `tests/check-version-bump-cli.test.mjs` does)

**Interfaces:**
- Consumes: Task 1; `runGit`-style helper copied from `check-version-bump.mjs` (execFileSync, large buffer).
- Produces: `runAssignVersion({ cwd, remote = "origin", branch = "main", pushBranch = branch, labelsFor, author, maxPushes = 3 }) => Promise<{ outcome: "pushed" | "skipped", reasons, versions: { code?, art? }, head }>`. `labelsFor(sha) => Promise<string[]>` returns the label names of the PRs a commit belongs to (the real one calls `gh api repos/$GITHUB_REPOSITORY/commits/<sha>/pulls --jq '[.[].labels[].name]'`; the label **objects** shape in the table is flattened there, and the test fixture feeds the object shape through that same flattening function, `labelNames(pullsJson)`). CLI flags `--branch <name>` (push target other than main, the dry-run), `--write-output` (appends `head=<sha>` and `versions=<text>` to `$GITHUB_OUTPUT`). Loop guard: head subject `chore(release):` returns `skipped` with reason `release-commit`. Per module: changed paths since the module's latest tag commit (`git diff --name-only <tagCommit> HEAD`; no tag means all tracked paths changed) and `minorLabelSeen` from `labelsFor` of each commit in `<tagCommit>..HEAD` (`git rev-list`). Edits both manifests when both need it, one commit with `releaseSubject`, `git push <remote> HEAD:<pushBranch>`; on rejection `git fetch`, `git reset --hard <remote>/<branch>`, recompute, push again, up to `maxPushes`, then throws (the job fails red).

- [ ] **Step 1: Write the failing tests** (each builds a repo with tags, then asserts the resulting `origin` history):
  - a code change since `v0.1.0` with no bump: one commit `chore(release): v0.1.1` on origin, manifest and `download` both updated, outcome `pushed`.
  - docs-only changes since the tag: `skipped`, origin unchanged.
  - a code change and an art change: one commit with both versions in its subject; art bumped from its own tag, not the code's.
  - an art-only change bumps only the art manifest.
  - the manifest was hand-bumped above the tag (fresh) and untagged: `skipped` for that module, no second bump.
  - **replaced run:** two merges since the tag, the job runs once at the second: the single bump covers both (one patch, not two).
  - a `minor`-labelled commit earlier than the head, with several unlabelled commits after it: `0.2.0`; the label fixture is the live object shape `[{ name: "minor" }]` run through `labelNames`.
  - head commit `chore(release): v0.1.1`: `skipped`, `release-commit`, no push even if the code changed since the tag.
  - a push rejected once (another commit lands on origin between fetch and push, simulated with a hook or a second clone pushing first): fetch, recompute, push succeeds with the version above the interloper's; a push rejected every time throws after 3 attempts.
  - `--branch dry-run/x` pushes the commit to that branch and leaves `main` untouched.
  - the commit author is the passed generic identity (no global git config read).
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement** `tools/assign-version.mjs` (Node built-ins and the `gh` CLI only; the file is executable as `node tools/assign-version.mjs`).
- [ ] **Step 4: Run to verify they pass.** `npx vitest run tests/assign-version.test.mjs tests/assign-version-cli.test.mjs` PASS.
- [ ] **Step 5: Commit** `feat(#2386): assign-version CLI`.

---

### Task 3: Relax the version check (tolerant, strict, push)

**Files:**
- Modify: `tools/check-version-bump.mjs` (`runCheck`, usage), `.github/workflows/test.yml` only if the flag is passed there (it is not in this task)
- Modify: `tests/check-version-bump.test.mjs`, `tests/check-version-bump-cli.test.mjs`, `tests/test-workflow-version-check.test.mjs` (kept passing; updated where a case changes meaning)

**Interfaces:**
- Consumes: existing exports.
- Produces: `runCheck({ mode: "pr" | "push", strict = false, cwd })`. **PR, tolerant (default):** compared with the merge base (`git merge-base origin/main HEAD`), not main's tip; passes when the version equals the merge base's; a changed version passes unless it is malformed or lower than the merge base's (a regression); a stale bump, a version main already used and a tagged version no longer fail. **PR, strict (`--pr --strict`):** fails any PR whose `version` or `download` differs from the merge base's for either manifest (message names the manifest and says the version is assigned at merge). **Push:** no bump required; when the version changed against `HEAD^` it is evaluated as today (above the parent, never released or used before) so a duplicate still fails; an unchanged version passes. Docs-only diffs pass in every mode.

- [ ] **Step 1: Write the failing tests:** tolerant: no bump on a code change passes (this replaces the old "same version fails" case); a hand bump above the merge base passes; a bump equal to a version main has since taken (merge base older) passes; a version below the merge base fails; malformed fails; strict: an unchanged version passes, a changed `version` fails naming the manifest, a changed `download` alone fails, the art manifest is only checked when `modules/art/` changed; push: a runtime change without a bump passes (replaces "an unchanged version fails"), a bump above the parent passes ignoring a tag on HEAD, a bump to an already-tagged or used version fails, a `chore(release):` commit that raises the version passes; the usage string lists `--strict`; `tests/test-workflow-version-check.test.mjs` still matches both existing steps.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement the modes in `runCheck` and `process.argv` parsing.**
- [ ] **Step 4: Run to verify they pass:** the three check tests above plus `tests/module-manifests.test.mjs`. PASS.
- [ ] **Step 5: Commit** `feat(#2386): tolerant version check`.

---

### Task 4: release.yml: the first job, the rewired release jobs, the dry-run

**Files:**
- Modify: `.github/workflows/release.yml`
- Test: `tests/release-workflow-assign-version.test.mjs` (new; reads the YAML text like `tests/test-workflow-version-check.test.mjs`)

**Interfaces:**
- Consumes: Task 2's CLI.
- Produces: the workflow, behaving as follows.
  - `on: push: branches: [main]` and `workflow_dispatch` (a dispatch is always the dry-run). Concurrency group and `cancel-in-progress: false` unchanged.
  - Job `assign-version` (runs first; `fetch-depth: 0`; checks out `ref: main` with `token: ${{ secrets.RELEASE_TOKEN }}` and `persist-credentials: true`; `permissions: contents: write, pull-requests: read`; `GH_TOKEN` for the label reads is `github.token`). A first step reads whether the secret is non-empty: **absent** prints a `::notice::` and sets `skipped=true`, leaving `head` as the checkout's HEAD so the release jobs still run on hand-bumped merges; **present** runs `node tools/assign-version.mjs --write-output` (push) or `--branch release-dry-run/${{ github.run_id }} --write-output` (dispatch). Outputs `head`. The dry-run step also prints `permissions.admin` from `gh api repos/$GITHUB_REPOSITORY` and `enforce_admins` from the protection API, using the same token, and deletes its throwaway branch afterwards.
  - `art` and `code` jobs: `needs: assign-version`, `if: github.event_name == 'push'`, check out `ref: ${{ needs.assign-version.outputs.head }}`, and `--target` that sha instead of `$GITHUB_SHA`; everything else (art-then-code order, the "exists" skip) unchanged.
  - No step in any job runs on a `pull_request` event.

- [ ] **Step 1: Write the failing tests** on the YAML text: `assign-version` is the first job and `art`'s `needs` contains it, `code` still `needs: art`; the checkout in `assign-version` uses `RELEASE_TOKEN` and `ref: main`; the secret appears only inside `assign-version`; both release jobs check out `needs.assign-version.outputs.head` and neither contains `$GITHUB_SHA` any more; `workflow_dispatch` is present, `pull_request` is not in `on:`; `concurrency` still has `cancel-in-progress: false`; a skip notice exists for the absent secret.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Edit the workflow.** Also lint it: `npx --yes actionlint` is not available offline; instead run `node -e "require('node:fs').readFileSync('.github/workflows/release.yml')"` and rely on the test; CI parses it on the PR.
- [ ] **Step 4: Run to verify they pass:** `npx vitest run tests/release-workflow-assign-version.test.mjs tests/test-workflow-version-check.test.mjs`. PASS.
- [ ] **Step 5: Hand-bump the code version once** (`module.json` `version` and the `download` URL; fetch first, never reuse a number; this change is under `.github/`, `tools/` and `tests/`, so it bumps the code module only), run `npx vitest run tests/module-manifests.test.mjs tests/check-version-bump.test.mjs tests/check-version-bump-cli.test.mjs tests/assign-version.test.mjs tests/assign-version-cli.test.mjs tests/release-workflow-assign-version.test.mjs tests/test-workflow-version-check.test.mjs`, then commit `feat(#2386): assign-version job (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2386, stays open").

---

### Task 5: Owner steps, the dry-run, and the cutover (separate, gated)

**Files:**
- Modify (after the gates): `CLAUDE.md` (Versioning section), `.github/workflows/test.yml` (`--pr` becomes `--pr --strict`), `tests/test-workflow-version-check.test.mjs` (the strict flag)

- [ ] **Step 1: File the ops ticket** (the worker asks the reporter; the specifier never runs `gh issue create`): kinds `ops` and `fast-track`, owner steps only: create the fine-grained token (this repository only, Contents read and write; plus Pull requests read if the `minor` read needs it), store it as the repository secret `RELEASE_TOKEN`, create the `minor` label, run the workflow with *Run workflow* (the dry-run) and read its log for `permissions.admin: true` and `enforce_admins: false`, record the token's expiry date. **Workers change no setting, label or secret.** The ticket stays `verification` until the owner confirms.
- [ ] **Step 2 (gate, owner):** after the dry-run passes and the first real merge produces a correct `chore(release):` commit and matching releases with no red `main` check, the owner confirms on the ticket.
- [x] **Step 3: Rewrite CLAUDE.md's Versioning section** in its own docs-only PR: agents do not bump `module.json` or `modules/art/module.json`; the `minor` label on a PR is the one signal for a larger release; the art rule stays "changes under `modules/art/`"; the docs-only list, the two-module explanation and the architecture-doc paragraph stay; plans written before the cutover may keep a bump task, which the tolerant job accepts. Also fix the `modules/` and `.github/` sentence the earlier #2064 review flagged if the owner approves that wording.
- [ ] **Step 4: After the settling period** (a week, or no open PR carries a bump; the owner decides), flip `test.yml` to `node tools/check-version-bump.mjs --pr --strict`, update `tests/test-workflow-version-check.test.mjs`, and bump nothing by hand (the assign job does it).
- [ ] **Step 5: Commit** each of Steps 3 and 4 in its own PR with "Refs #2386".

---

## Gate

- **Architecture impact:** none (workflow and tooling only), as the spec says; `docs/architecture.md` is not touched. If the worker adds a `tools/` file that imports another, no `scripts/` import changes, so no refresh.
- **Deployment impact:** none for running worlds; the code module version bumps once by hand in Task 4.
- **Verification (ticket to `verification`):** after the owner's steps and the dry-run, several PRs merged close together with no hand-bump produce one correct version commit per module and the matching releases, no red check on `main`.
- **Owner-review points:** (1) the CLAUDE.md "agents must not bump" change ships in a second PR after the dry-run, not in the job's PR (the spec said the same PR); (2) an absent `RELEASE_TOKEN` skips quietly so merges continue, only a rejected one fails red; (3) the dry-run cannot prove protection bypass on a throwaway branch: it reads `permissions.admin` and `enforce_admins`, and the first real merge is the final proof; (4) tolerant PR mode fails only malformed or regressed versions; (5) `CLAUDE.local.md` is untracked and not part of any PR; (6) the `minor` label must be created by the owner.
