# Release Manifest From the Release Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Foundry's update check never sees a manifest whose zip 404s: the code module's `manifest` URL becomes `releases/latest/download/module.json`, which moves only when a release is published.

**Architecture:** `.github/workflows/release.yml` uploads `module.json` as a second asset of the code release and passes `--latest`; the art release passes `--latest=false`; the code job ends by posting a `release` commit status on the `chore(release)` commit; a new `workflow_dispatch` dry-run job proves the asset and the latest pointer without publishing. `module.json`'s `manifest` field, `tests/module-manifests.test.mjs` and the README install line change in the SAME PR. `tools/assign-version.mjs` and its lib are untouched.

**Tech Stack:** GitHub Actions, `gh`, Node ESM, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-release-manifest-from-release-design.md` (#3149, owner-approved 2026-12-20; HIGH priority, the owner's top annoyance)

## Global Constraints

- Workers change NO secret, repository setting or label. The workflow-file edits (`permissions: statuses: write`, flags, steps) are the only configuration this plan touches. Running the dry-run workflow and checking the first live release are the ops-verifier's, not the worker's (a workflow dispatch and a Foundry update are outward-facing).
- The exact new manifest URL is `https://github.com/cory-johannsen/foundry-pf2e-dungeon-crawl/releases/latest/download/module.json`. `assign-version` rewrites only `version` and `download` (`applyVersion`), so it leaves the new `manifest` line alone; `module.json` keeps its other fields; the art module's own manifest (`modules/art/module.json`, and the `relationships` entry pointing at it) stays on raw `main` unchanged (spec: left out, the small window remains for art).
- Code release: `gh release create "v${VERSION}" "$RUNNER_TEMP/module.zip#module.zip" "module.json#module.json" --latest ...` (the `module.json` of the checked-out head commit, the very file at the zip root). Art release: add `--latest=false`. So `releases/latest` is always the code module.
- A draft release (assets uploading) is not "latest"; `gh release create` uploads then publishes, so latest moves only at publication. Do not change the job ordering (art, then code).
- Completion signal: the last step of the `code` job (always, whether the release was created or already existed) posts `gh api "repos/$GITHUB_REPOSITORY/statuses/$HEAD_SHA" -f state=success -f context=release -f description="v${VERSION} published"`; a final `if: failure()` step posts `state=failure` with the same context so a verifier can tell a failed release from a slow one (a small addition beyond the spec, noted in Review notes). The `code` job gets its own `permissions: { contents: write, statuses: write }` (a job-level block replaces the workflow-level one, so `contents: write` is repeated).
- Existing installs: an installed copy keeps reading raw `main`'s `module.json` (old URL, unchanged shape: `manifest` field aside) until it updates once; that update installs the `module.json` carrying the new manifest URL, and from then on it reads the release. Nothing breaks if an install never updates.
- **First-release failure modes (state them in the PR description):** the PR's own merge makes `assign-version` commit `chore(release): vN` (raw `main` now has the new `manifest` line and `download` vN), then the jobs publish vN with the `module.json` asset. (a) If the release fails before publishing: raw `main` says vN with a zip that 404s, the same window as today; no install is on the new URL yet (nothing carried it before vN), so nobody is newly broken; re-run the failed workflow (`gh run rerun <id> --failed`, the jobs skip what exists) to finish it. (b) If vN publishes but without the `module.json` asset: installs updating to vN end up with the new manifest URL and `releases/latest/download/module.json` 404s on their NEXT check (they stay on vN, nothing uninstalls); fix by uploading the asset to the release (`gh release upload vN module.json`) by the dispatcher or owner. The ops-verifier checks the asset BEFORE asking the owner to update any install. (c) Rollback of the whole change is a one-line revert of the `manifest` field; installs already on the new URL keep working as long as the latest release carries the asset.
- Runtime/tooling change (`.github/`, `module.json`, tests, README): not docs-only, versioned by the job as usual; no world reload beyond each install's one update.

## Live data shape

| Field | Shape | How checked |
|---|---|---|
| latest release | `gh api repos/<repo>/releases/latest` `{ tag_name, draft, assets: [{ name }] }`; drafts and releases created with `--latest=false` never appear | Task 2 and the ops-verifier's checks; Task 1 Step 1 reads it now, read-only, and pastes the current `tag_name` (expected `v0.134.355` or later, a code tag) on #3149 |
| commit status | `gh api repos/<repo>/commits/<sha>/status` `{ state, statuses: [{ context, state }] }` | Task 1 Step 4 asserts the workflow text; the live status is read after the first release |
| workflow text | read as text by the tests (as `tests/release-workflow-assign-version.test.mjs` does with its `job(name)` helper) | Task 1 |

## Review Focus

- The code release carries both `module.zip` and `module.json`, `--latest`; art carries `--latest=false`. Task 1.
- The `manifest` field, `RAW` constants and README agree on the new URL; `version` and `download` still agree; the art manifest is unchanged. Task 3.
- `assign-version` still touches only `version` and `download`: a manifest line change survives a release commit. Task 3.
- The dry run publishes nothing and cleans up, and proves `releases/latest` is unchanged while a draft with both assets exists. Task 2.
- The first live release: asset present, latest moves, status posted, old and new URL both update correctly. Task 4.

---

### Task 1: The release workflow

**Files:**
- Modify: `.github/workflows/release.yml`
- Test: `tests/release-workflow-manifest-asset.test.mjs` (create; reuse the `job(name)` text helper pattern of `tests/release-workflow-assign-version.test.mjs`), `tests/release-workflow-assign-version.test.mjs` (unchanged and green)

- [ ] **Step 1:** Read the current latest release read-only (`gh api repos/cory-johannsen/foundry-pf2e-dungeon-crawl/releases/latest --jq '.tag_name, .draft, [.assets[].name]'`) and paste on #3149.
- [ ] **Step 2: Write the failing tests:** the `code` job's `gh release create` passes `"module.zip#module.zip"` and `"module.json#module.json"` and `--latest`; the `art` job's passes `--latest=false` and no `module.json` asset; job order and `needs` unchanged; the `code` job has `permissions` with `contents: write` and `statuses: write`; its last success step posts the `release` status with `state=success` on `$HEAD_SHA` and an `if: failure()` step posts `state=failure`; the status steps run whether or not the release already existed (no `steps.check.outputs.exists` condition on the success status); `RELEASE_TOKEN` still appears only in `assign-version`.
- [ ] **Step 3: Run to verify failure:** `npx vitest run tests/release-workflow-manifest-asset.test.mjs`. **Step 4: Implement the workflow edits. Step 5: Run** it plus `tests/release-workflow-assign-version.test.mjs`, PASS. **Commit** `feat(#3149): publish module.json with the code release and post a release status`.

### Task 2: The dry-run job

**Files:**
- Modify: `.github/workflows/release.yml` (a new job `manifest-dry-run`, `if: github.event_name == 'workflow_dispatch'`, `permissions: { contents: write }`, `needs: assign-version` NOT required)
- Test: `tests/release-workflow-manifest-asset.test.mjs` (extend)

The job: packages the code module to `$RUNNER_TEMP`; records `BEFORE=$(gh api repos/$GITHUB_REPOSITORY/releases/latest --jq .tag_name)`; creates a DRAFT release `dry-run-${{ github.run_id }}` with `--draft --latest=false --target "$GITHUB_SHA"`, both assets `module.zip` and `module.json`; asserts `releases/latest` is still `$BEFORE` and the draft lists both assets; deletes the draft with `gh release delete "dry-run-..." --yes --cleanup-tag` in an `if: always()` step. It never publishes, never touches `main` and never uses `RELEASE_TOKEN`.

- [ ] **Step 1: Write the failing test:** the job exists, runs only on `workflow_dispatch`, uses `--draft` and never `--latest` without `=false`, never publishes (no `--draft=false`, no `gh release edit` publishing), deletes in an `if: always()` step, and does not mention `RELEASE_TOKEN`.
- [ ] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run, PASS. Commit** `feat(#3149): a release dry run that publishes nothing`.

### Task 3: The manifest, tests and README

**Files:**
- Modify: `module.json` (the `manifest` field only; do NOT touch `version` or `download`), `tests/module-manifests.test.mjs` (line 40: the code manifest equals the release URL; keep `version`/`download` agreement and the art assertions), `README.md` (the install line at ~line 9 and any other mention of the raw manifest URL for the CODE module; the art module's URL stays)
- Test: `tests/module-manifests.test.mjs`, `tests/assign-version.test.mjs` (add one case: `applyVersion` on a manifest text with the new `manifest` URL leaves that line byte-for-byte unchanged and rewrites only `version` and `download`)

- [ ] **Step 1: Write the failing tests** as above. **Step 2: Run to verify failure:** `npx vitest run tests/module-manifests.test.mjs tests/assign-version.test.mjs`. **Step 3: Implement. Step 4: Run** those plus `tests/check-version-bump.test.mjs` (real name via `ls tests | grep -i version-bump`), PASS. **Commit** `feat(#3149): the code manifest URL is the latest release`.

### Task 4: Gate, PR and the live check

- [ ] **Step 1:** Run the new and touched files through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`; green. Do NOT dispatch the workflow from the worker.
- [ ] **Step 2:** PR "Refs #3149, stays open" (no closing keyword), automerge with explicit `--subject/--body`; the PR body carries the first-release failure modes from the Global Constraints. #3149 to `in review`, then `verification`. Do not add the `minor` label.
- [ ] **Step 3 (ops-verifier, after merge; each live write needs the owner's approval through the ops-verifier):**
  1. Before the merge, or on any commit of `main` right after it: dispatch the Release workflow (`gh workflow run release.yml`) to run `manifest-dry-run`; confirm the log shows `releases/latest` unchanged and both assets listed, and that no `dry-run-*` release or tag remains.
  2. After the first real release vN (the `release` commit status on its `chore(release)` commit turns `success`): `gh api repos/cory-johannsen/foundry-pf2e-dungeon-crawl/releases/latest --jq '.tag_name, [.assets[].name]'` shows vN with `module.zip` and `module.json`; `curl -sL .../releases/latest/download/module.json | jq '.version, .manifest, .download'` shows vN, the new URL and vN's zip.
  3. Foundry, from an install still on the OLD manifest URL: "check for update" offers vN and installs it; afterwards the installed copy's manifest is the new URL and a second check reports up to date; a fresh install from the new URL works.
  4. If step 2 or 3 fails, apply the Global Constraints failure modes: do not ask the owner to update until the asset and status are correct.

## Self-review

Spec design 1 Task 1; 2 Task 1; 3 Task 3; 4 Global Constraints (existing installs); 5 Task 1; 6 Tasks 2 and 4. Sequencing: no shared file with #3139/#1574 except `module.json`'s other fields. Testing paragraph: Tasks 1 to 3. Architecture impact none.

## Review notes

- Beyond the spec: a `failure` status on the same context (a verifier cannot otherwise tell a failed release from a slow one) and the dry-run job; both are workflow-file only.
- The first release after this PR is the real test of the asset upload; the dry run proves the same commands with a draft first, so the risk left is GitHub-side behaviour only visible on a real publish (the latest pointer moving).
- The art module's window (raw `main` art manifest) is unchanged by design.
