# Conflict-Free Generated Docs and a Stuck-Auto-Merge Alert Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** PRs stop regenerating `docs/dungeon-combat-clusters.md` and the architecture Mermaid block; a job on `main` regenerates them; a check rejects hand edits; the nightly run keeps them current; and a 15-minute workflow flags auto-merge PRs stuck DIRTY.

**Architecture:** A shared helper `tools/lib/generated-docs.mjs` finds and replaces the marker-delimited block in `docs/architecture.md`. `tools/generate-architecture-graph.mjs` gains `--write` and `--check` (the default stdout output is unchanged). `tools/regenerate-docs.mjs` regenerates both files and pushes one docs-only commit, with the retry loop and bot author of `tools/assign-version.mjs`. A new workflow `generated-docs.yml` runs it on every push to `main` with `RELEASE_TOKEN`. `tools/check-generated-regions.mjs` is a PR check wired into `test.yml`; `test.yml`'s nightly run also runs both `--check`s. `tools/stuck-automerge.mjs` plus `stuck-automerge.yml` is the alert. Everything uses Node built-ins and `git`/`gh` only, so none of it needs `npm ci`.

**Tech Stack:** Node 20 ESM tools, GitHub Actions, `gh`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-generated-docs-conflicts-design.md` (#2806, HIGH PRIORITY per the owner)

## Global Constraints

- Generated files: `docs/dungeon-combat-clusters.md` (whole file, from `node tools/combat-symbol-graph.mjs`) and the Mermaid block of `docs/architecture.md` (from `node tools/generate-architecture-graph.mjs`, currently lines 1474 to 4002, a fenced `mermaid` block). The feat audit reports keep their own test and are not touched.
- Markers in `docs/architecture.md`, exact: `<!-- generated:architecture-graph:start -->` before the block's opening fence and `<!-- generated:architecture-graph:end -->` after its closing fence. Only text between them is generated.
- Regeneration commit: subject exactly `chore(docs): regenerate generated docs`, author `github-actions[bot]`, touches only `docs/dungeon-combat-clusters.md` and `docs/architecture.md` (so it is docs-only and bumps no version, per `tools/lib/docs-only.mjs`). No change, no commit. A push whose HEAD subject is that commit does nothing (loop guard).
- The token is `secrets.RELEASE_TOKEN`, used only by the regeneration job, never on a pull request event; while it is absent the job skips with a notice (as `release.yml` does).
- Alert comments contain no `@` character at all (every agent's PRs are authored by the owner's login). The label is `needs-rebase`.
- Alert timings: first sight adds the label and posts comment 1; 30 minutes after the label's `labeled` event, if the PR is still DIRTY, posts comment 2 once; a PR that is no longer DIRTY loses the label.
- Do not hand-edit generated regions in this PR except the one-time marker insertion in Task 1 and a regeneration by the tool. No version edits in `module.json`. Targeted tests only.

## Live data shape (per field)

| Field | Live shape | On-disk/hand-written shape | How checked |
|---|---|---|---|
| `gh pr list --json number,mergeStateStatus,autoMergeRequest,labels` | `mergeStateStatus` a string (`DIRTY`, `CLEAN`, `BLOCKED`, `BEHIND`, `UNKNOWN`, `UNSTABLE`, `HAS_HOOKS`, `DRAFT`); `autoMergeRequest` an object when armed, `null` when not; `labels` an Array of `{ name }` | same | Task 6 Step 1 prints the real output of `gh pr list --state open --limit 5 --json number,mergeStateStatus,autoMergeRequest,labels` and pastes it on #2806 |
| label timeline | `gh api repos/<repo>/issues/<n>/events` entries `{ event: "labeled", label: { name }, created_at: ISO }` | same | Task 6 Step 1 prints one for an existing labelled PR |
| the architecture block | the lines between the two markers, a fenced `mermaid` block | same | `docs/architecture.md` at the base commit |
| the push on `main` | `git` HEAD subject and author as above; the `assign-version` retry shape (`fetch`, `reset`, recompute, `push`, up to 3 times) | same | `tools/assign-version.mjs runAssignVersion` |

Fixtures in Tasks 4 and 6 carry the real `gh` shape beside a hand-written one.

## Review Focus

- A PR that edits prose in `docs/architecture.md` outside the markers must pass the region check; one that edits a line inside must fail. Task 4.
- A PR that adds the markers for the first time (this one) must not fail its own check. Task 4.
- A regeneration push that races an `assign-version` push: the retry loop recovers, never force-pushes. Task 2.
- The workflow's own commit must not trigger another regeneration or a version bump. Tasks 2 and 3.
- The alert on a PR with no auto-merge, a non-DIRTY PR, `UNKNOWN` (GitHub still computing), and a PR whose label was removed by a human. Task 6.

---

### Task 1: Markers, the block helper, and `--write` / `--check` on the graph tool

**Files:**
- Create: `tools/lib/generated-docs.mjs`
- Modify: `tools/generate-architecture-graph.mjs` (export `buildGraph(root?)` returning the fenced block text; keep `main()` printing it; add `--write`, `--check`; run `main` only when invoked as a script)
- Modify: `docs/architecture.md` (insert the two markers around the existing block, once)
- Test: `tests/generated-docs.test.mjs` (create)

**Interfaces:**
- Produces: `ARCH_START`, `ARCH_END` (the marker strings); `extractBlock(text, start, end): string | null` (text strictly between the markers, null when either is missing or out of order); `replaceBlock(text, start, end, body): string` (throws when the markers are missing); `insideRegions(text, start, end): [fromLine, toLine] | null`.
- Produces: `buildGraph(root = ROOT): string`; `--write` replaces the block in `docs/architecture.md` and exits 0; `--check` exits 1 with `docs/architecture.md graph block is out of date: run node tools/generate-architecture-graph.mjs --write` when the block differs, 0 otherwise.

- [ ] **Step 1: Write the failing tests:** `replaceBlock` replaces only what is between markers, leaves everything else byte-identical and is idempotent; `extractBlock` returns null for a missing, reversed or duplicated marker; the real `docs/architecture.md` contains each marker exactly once and the text between them starts with a mermaid fence and ends with a closing fence; `buildGraph()` on a small fixture tree (a temp `scripts/` with two importing files) returns the expected fenced block, and the `--write` then `--check` round trip on a temp copy of `docs/architecture.md` exits 0 (no test compares the live graph to the committed one: that would go red on any PR while `main` lags, so currency is the nightly `--check` of Task 5); running the tool with `--check` on a temp copy with a changed block exits 1.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/generated-docs.test.mjs`, expect FAIL (helper and markers missing).
- [ ] **Step 3: Implement** the helper, the tool flags and the refactor; run `node tools/generate-architecture-graph.mjs --write` once to insert the markers around the existing block and refresh it (the only allowed edit inside the generated region), after adding the two marker lines by hand outside the fences.
- [ ] **Step 4: Run** the new file plus `tests/combat-symbol-graph.test.mjs`, expect PASS.
- [ ] **Step 5: Commit** `feat(#2806): markers and --write/--check for the architecture graph`.

### Task 2: The regeneration script

**Files:**
- Create: `tools/regenerate-docs.mjs`
- Test: `tests/regenerate-docs.test.mjs` (create)

**Interfaces:**
- Produces: `export async function runRegenerate({ cwd = process.cwd(), remote = "origin", branch = "main", author = GENERIC_AUTHOR, maxPushes = 3, regenerate }): Promise<{ outcome: "pushed" | "skipped", reason?: string, head: string }>`. `regenerate(cwd)` defaults to writing both files (`combat-symbol-graph.mjs` output to `docs/dungeon-combat-clusters.md`, then `generate-architecture-graph.mjs --write`). Steps: `fetch` the branch; skip with `reason: "regeneration-commit"` when HEAD's subject is the commit subject; regenerate; skip with `reason: "unchanged"` when `git status --porcelain docs` is empty; commit only those two paths with the bot author and `commit.gpgsign=false`; `push`; on a rejected push `fetch`, `reset --hard` to the remote branch, regenerate again and retry up to `maxPushes`, then throw.
- CLI: `node tools/regenerate-docs.mjs [--branch <name>]` (`--branch` pushes to another branch for a dry run, as `assign-version` does).

- [ ] **Step 1: Write the failing tests** on throw-away git repos (see `tests/assign-version*.test.mjs` for the temp-repo helper pattern; `ls tests | grep assign-version`): a stale generated file gives one commit with exactly that subject and author and only the two paths; a second run is a no-op (`unchanged`); HEAD already the regeneration commit skips; a rejected push (a second clone pushes first) recovers by refetch and succeeds; three rejections throw; the commit never touches `module.json`; the commit is docs-only by `isDocsOnly` over its changed paths.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/regenerate-docs.test.mjs`.
- [ ] **Step 3: Implement** modelled on `runAssignVersion`.
- [ ] **Step 4: Run** the file, expect PASS.
- [ ] **Step 5: Commit** `feat(#2806): regenerate the generated docs on main`.

### Task 3: The workflow that runs it

**Files:**
- Create: `.github/workflows/generated-docs.yml`
- Test: `tests/generated-docs-workflow.test.mjs` (create; reads the workflow as text like `tests/release-workflow-assign-version.test.mjs`)

- [ ] **Step 1: Write the failing tests:** triggers are `push` to `main` and `workflow_dispatch` only (never `pull_request`); `permissions: contents: write`; a `concurrency` group `generated-docs` with `cancel-in-progress: false`; the checkout uses `ref: main`, `fetch-depth: 0` and `token: ${{ secrets.RELEASE_TOKEN || github.token }}`; a step that skips with a `::notice::` when `RELEASE_TOKEN` is empty; the run step is `node tools/regenerate-docs.mjs` on push; `RELEASE_TOKEN` appears only in this job's checkout and token check; no `npm ci` or `setup-node` with a cache.
- [ ] **Step 2: Run to verify failure.**
- [ ] **Step 3: Implement** the workflow like `release.yml`'s `assign-version` job (same checkout, token probe, `actions/setup-node@v4` with node 20, dry-run via `workflow_dispatch` to a throwaway branch that is deleted afterwards).
- [ ] **Step 4: Run** the file and `tests/release-workflow-assign-version.test.mjs`, expect PASS.
- [ ] **Step 5: Commit** `ci(#2806): regenerate generated docs on every push to main`.

### Task 4: The PR check that rejects hand edits

**Files:**
- Create: `tools/check-generated-regions.mjs`
- Modify: `.github/workflows/test.yml` (a PR-only step before the docs-only skip, Node built-ins, `git fetch origin main` first)
- Test: `tests/check-generated-regions.test.mjs` (create)

**Interfaces:**
- Produces: `export function violations({ changedFiles, diffFor }): string[]`, where `diffFor(path)` is `git diff --unified=0 origin/main...HEAD -- path`; and the CLI `node tools/check-generated-regions.mjs [--base origin/main]` printing one line per violation and exiting 1. Rules: any change to `docs/dungeon-combat-clusters.md` is a violation (message names the file and says CI regenerates it after merge); in `docs/architecture.md` a hunk whose changed lines fall between the two markers (line numbers read at the head) is a violation; a hunk outside, and hunks that only add or move the marker lines themselves, are not. A base without markers (this PR's migration) allows the marker insertion and the block refresh.

- [ ] **Step 1: Write the failing tests** with hand-built diff text and the real `git diff` shape: a change to the clusters file fails; an architecture prose edit passes; an edit inside the block fails; marker insertion against a marker-less base passes; a PR touching neither passes; an unreadable diff fails safe (reports a violation naming the cause, so a broken check is noticed).
- [ ] **Step 2: Run to verify failure.**
- [ ] **Step 3: Implement** and add the workflow step (`if: github.event_name == 'pull_request'`, run for docs-only PRs too).
- [ ] **Step 4: Run** the file and `tests/test-workflow-docs-only.test.mjs tests/test-workflow-version-check.test.mjs`, expect PASS.
- [ ] **Step 5: Commit** `ci(#2806): reject hand edits to the generated docs`.

### Task 5: The nightly currency check

**Files:**
- Modify: `.github/workflows/test.yml` (a step with `if: github.event_name == 'schedule'` running `node tools/combat-symbol-graph.mjs --check` and `node tools/generate-architecture-graph.mjs --check`)
- Test: `tests/test-workflow-nightly-docs.test.mjs` (create)

- [ ] **Step 1: Write the failing test:** the step exists, is schedule-only, runs both commands, and comes before `npm test` so a stale doc is named on its own.
- [ ] **Step 2: Run to verify failure.** **Step 3: Implement.** **Step 4: Run** the test and `tests/test-workflow-docs-only.test.mjs`, PASS.
- [ ] **Step 5: Commit** `ci(#2806): the nightly run checks the generated docs are current`.

### Task 6: The stuck-auto-merge alert

**Files:**
- Create: `tools/stuck-automerge.mjs`, `.github/workflows/stuck-automerge.yml`
- Test: `tests/stuck-automerge.test.mjs` (create)

**Interfaces:**
- Produces: `export function planActions({ prs, now, labeledAtOf, hasComment }): Action[]`, pure. `prs` is the `gh pr list` JSON; `labeledAtOf(number)` the ISO time of the PR's latest `needs-rebase` `labeled` event or null; `hasComment(number, marker)` whether a comment with that hidden marker (`<!-- stuck-automerge:1 -->`, `<!-- stuck-automerge:2 -->`) exists. Actions: `{ type: "label", number }`, `{ type: "comment", number, marker, body }`, `{ type: "unlabel", number }`.
- CLI: `node tools/stuck-automerge.mjs` reads the live `gh` output, performs the actions through `gh`, creates the `needs-rebase` label if missing, never throws on one PR failing (logs and continues). Comment 1 says the PR conflicts with main and auto-merge cannot fire until it is rebased; comment 2 says it has been 30 minutes. Neither contains an `@`.
- Workflow: `on: schedule: cron "*/15 * * * *"` and `workflow_dispatch`; `permissions: pull-requests: write, issues: write, contents: read`; no secrets; `GH_TOKEN: ${{ github.token }}`; a `concurrency` group so runs do not overlap.

- [ ] **Step 1 (read-only live gate):** run `gh pr list --state open --limit 5 --json number,mergeStateStatus,autoMergeRequest,labels` and one `gh api repos/<repo>/issues/<n>/events`, paste both on #2806, build the fixtures from them.
- [ ] **Step 2: Write the failing tests:** a DIRTY PR with `autoMergeRequest` set and no label gets `label` then comment 1; the same PR 31 minutes after `labeledAtOf` gets comment 2 once, and nothing more on the next run; at 29 minutes nothing; a DIRTY PR without auto-merge, a CLEAN or BLOCKED PR and an `UNKNOWN` one get nothing; a labelled PR that is now CLEAN gets `unlabel`; a human-removed label restarts the clock (comment 1 is not repeated if its marker exists, only the label returns); no comment body contains `@`; the action list is deterministic in PR order.
- [ ] **Step 3: Implement** the planner, the CLI and the workflow.
- [ ] **Step 4: Run** the file, expect PASS.
- [ ] **Step 5: Commit** `ci(#2806): flag auto-merge PRs stuck DIRTY`.

### Task 7: Guidance and the architecture prose

**Files:**
- Modify: `CLAUDE.md` (the "Run the `update-architecture-docs` skill ..." bullet: the Mermaid graph and `docs/dungeon-combat-clusters.md` are regenerated by CI after merge; the PR refreshes only prose and the `GROUPS` list when a new file needs a group)
- Modify: `.claude/skills/update-architecture-docs/SKILL.md` (Steps 1 and 2: do not paste the graph; run `--check` only to see the diff for review; Step 3's "Other" signal stays; Step 5 no longer commits the graph)
- Modify: `.claude/skills/extract-combat-cluster/SKILL.md` (Step 4: drop the redirect that writes `docs/dungeon-combat-clusters.md`; keep `--check`/`--needs` as read-only aids)
- Modify: `docs/architecture.md` (prose above the graph: it is generated between markers by the `generated-docs` workflow; the "Dependency graph" paragraph "regenerate and paste over the block" is replaced; add a short section on the workflow, the PR check, the nightly check and the alert)
- Test: `tests/generated-docs-guidance.test.mjs` (create)

- [ ] **Step 1: Write the failing test:** `CLAUDE.md` and both skills no longer tell a worker to write or paste the two generated files; each mentions the regeneration workflow; `docs/architecture.md` names `generated-docs.yml` and `stuck-automerge.yml`.
- [ ] **Step 2: Run to verify failure.** **Step 3: Edit** the four files (outside the generated block). **Step 4: Run** the test and `tests/generated-docs.test.mjs`, PASS.
- [ ] **Step 5: Commit** `docs(#2806): workers no longer regenerate the generated docs`.

### Task 8: Gate and PR

- [ ] **Step 1:** Run the new and touched tests through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/generated-docs*.test.mjs tests/regenerate-docs.test.mjs tests/check-generated-regions.test.mjs tests/stuck-automerge.test.mjs tests/test-workflow-nightly-docs.test.mjs tests/test-workflow-docs-only.test.mjs tests/test-workflow-version-check.test.mjs tests/release-workflow-assign-version.test.mjs tests/combat-symbol-graph.test.mjs tests/docs-only.test.mjs tests/classify-pr-paths.test.mjs tests/module-manifests.test.mjs`, all green; also `node tools/combat-symbol-graph.mjs --check` and `node tools/generate-architecture-graph.mjs --check` exit 0 on the branch.
- [ ] **Step 2:** Open the PR with `Refs #2806, stays open` (no closing keyword) and automerge with explicit `--subject/--body`; ticket to `in review`, then `verification`. This PR changes `tools/`, `.github/` and `tests/`, so the merge-time job versions it as tooling (a patch). Deployment impact: CI only, no container or world reload.
- [ ] **Step 3 (verification, ops-verifier, read-only plus one repo-visible effect):** after merge, confirm in the Actions tab that `generated-docs` ran on the merge push and either skipped as unchanged or pushed one `chore(docs): regenerate generated docs` commit that is docs-only; that the next PR's own commit does not change the two generated files in its diff; that a deliberately stale PR is rejected by the region check (a scratch PR, closed unmerged); and that `stuck-automerge` ran (`gh run list --workflow stuck-automerge.yml`). The `RELEASE_TOKEN` secret must be present; if it is absent the job skips with a notice and the ops-verifier tells the owner.

## Self-review

Spec design 1 Tasks 2, 3, 4; 2 Task 1 and Task 7; 3 Task 7 (the `GROUPS` guidance; `tools/generate-architecture-graph.mjs` already routes unmatched files to "Other"); 4 Tasks 1 (currency pin test) and 5; 5 Task 6; 6 Task 7; 7 left out. Testing paragraph: each listed test has a task.

## Review notes

- Each regeneration commit on `main` triggers the full `test` run (a push to `main` always runs everything) and `release.yml`; the latter versions nothing for a docs-only commit. This is the same cost the release commit already has; the owner may want a path filter on `test.yml`'s push trigger later.
- `main`'s generated docs lag one merge until the job's commit lands (the spec says so), so no PR test compares them to the live graph; the nightly `--check` is the currency guard.
- The dispatcher's poll can read the `needs-rebase` label; wiring that is the dispatcher's, not this plan's.
