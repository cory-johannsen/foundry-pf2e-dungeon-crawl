# CI Version-Uniqueness Check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The `test` workflow fails a non-docs PR whose `module.json` (or `modules/art/module.json`) version is not strictly greater than main's or was ever used before, and flags a duplicate that reaches main.

**Architecture:** A shared pure classifier `tools/lib/docs-only.mjs` (also reused by #2065) and a pure comparison plus a thin git-reading CLI in `tools/check-version-bump.mjs`, run as the first real step of the existing `test` job. Node built-ins only, so it runs before `npm ci`.

**Tech Stack:** GitHub Actions, Node 20 (`node:child_process`), vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-ci-version-uniqueness-check-design.md` (#2064; follow-up of #2037)

## Global Constraints

- Docs-only (exempt) paths, exactly CLAUDE.md's list: anything under `docs/`; `README.md`, `CLAUDE.md`, `CLAUDE.local.md`; anything under `.claude/`. Everything else (incl. `modules/`, `.github/`, `tools/`, `tests/`, `package.json`, lockfiles) is non-docs. A mixed PR is not docs-only.
- Version format `^\d+\.\d+\.\d+$`; compared numerically per part. Rule for a non-docs PR: head version `>` the version at current `origin/main`, and not equal to any `v*` or `art-v*` tag version, and not any version the manifest ever had on main (`git log -G` over the manifest's history).
- Manifests: `module.json` is checked when a non-docs file outside `modules/art/` changed; `modules/art/module.json` is checked when any file under `modules/art/` changed (the art zip is `modules/art/` re-rooted, `tools/package-module.mjs`). An art-only PR does not need a code bump (CLAUDE.md "Two modules, two versions"). A manifest absent on the base (art before #1992) has no lower bound.
- The check compares against `origin/main` as fetched at run start, not the merge base. On `push` to `main` it compares `HEAD` with `HEAD^` and is detection only. The `schedule` event skips it.
- The failure message names the PR's version, the conflicting source (main, a tag name, or the commit that last used it) and the next free patch version.
- No branch-protection change; the step lives in the existing job named `test`, ahead of `npm ci`.
- Foundry 14 only (n/a). Deployment impact: CI only, no restart or reload. Architecture impact: none (`tools/` is not in the `scripts/` import graph; the worker confirms with `node tools/generate-architecture-graph.mjs --check` if that flag exists, else the architecture test). Runtime-class change, so the worker bumps `module.json` (fetch first, never reuse a number, update `download` URL); the check will run on its own PR.

## Review Focus

- A forgotten bump (head equals main) fails with the next free version named: Task 2 test.
- Squash-merge race: the same number as a version added by main after the PR branched fails: Task 2 `main higher` test.
- Push mode must not trip on its own release tag (the Release workflow tags HEAD's version on the same push): Task 3 test, tags pointing at HEAD ignored.
- Shallow clone or missing `origin/main`/tags makes the step fail loudly, not pass: Task 3 test (the CLI exits 2 on a git error).
- A rename/delete of a docs file, and an empty diff, count as docs-only / exempt: Task 1 tests.

## Planner findings

- **The job's id is `vitest`, its name `test`.** The step goes into that job right after `actions/setup-node`; `actions/checkout` needs `fetch-depth: 0` so tags and history are present.
- **History search cost.** The repo's manifest has thousands of bumps. One `git log <rev> -p -U0 --format= -G'"version"' -- <manifest>` call, parsing the `+`/`-` version lines, is a single process; do not run `git show` per commit.
- **Tag race on push.** The `Release` workflow tags the merge commit's version on the same push. In push mode ignore tags that point at `HEAD` (`git tag --points-at HEAD`); a duplicate of an older number is still caught by its older tag and by the history set, which excludes `HEAD` (search from `HEAD^`).
- **CLAUDE.md's last sentence in Versioning goes stale** ("No hook or CI check enforces the bump"). Task 4 amends it to say the `test` workflow now checks it (#2064). That mixes docs with runtime files, so the PR bumps anyway.
- **CLAUDE.md's "`modules/` counts as runtime ... a change there bumps the code version" sentence is ambiguous** (read literally it contradicts the two-module paragraph for art-only changes). The check implements the two-module reading (art-only needs no code bump). The worker does NOT reword that sentence: it is the owner's policy text. The worker quotes the ambiguity in the PR body for the owner, with the specifier's suggested wording ("`modules/art/` changes bump the art version; `.github/` and the rest of `modules/` bump the code version"), and the owner decides. Task 4 still edits only the "No hook or CI check enforces the bump" sentence.
- **#2065 reuses `tools/lib/docs-only.mjs`.** Plan #2065 after this merges, or have it import the helper; it must not copy the list.

---

### Task 1: The shared docs-only classifier

**Files:**
- Create: `tools/lib/docs-only.mjs`
- Test: `tests/docs-only.test.mjs`

**Interfaces:**
- Produces: `isDocsPath(path: string): boolean`; `isDocsOnly(paths: string[]): boolean` (true for an empty list).

- [ ] **Step 1: Write failing tests:** `docs/superpowers/plans/x.md`, `docs/architecture.md`, `README.md`, `CLAUDE.md`, `CLAUDE.local.md`, `.claude/skills/a/SKILL.md` are docs; `scripts/a.mjs`, `module.json`, `modules/art/module.json`, `.github/workflows/test.yml`, `tools/a.mjs`, `tests/a.test.mjs`, `package.json`, `package-lock.json`, `docsx/a.md`, `src/docs/a.md`, `README.md.bak` are not; `isDocsOnly([])` is true; `isDocsOnly(["docs/a.md","scripts/b.mjs"])` is false; backslash and leading `./` paths are normalized.
- [ ] **Step 2: Run** `npx vitest run tests/docs-only.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** both functions in `tools/lib/docs-only.mjs` (pure, no imports).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#2064: shared docs-only classifier`.

### Task 2: The pure version rule

**Files:**
- Create: `tools/check-version-bump.mjs` (pure exports only in this task)
- Test: `tests/check-version-bump.test.mjs`

**Interfaces:**
- Produces:
  - `parseVersion(v: string): [number, number, number] | null`
  - `compareVersions(a: string, b: string): -1 | 0 | 1`
  - `nextFreeVersion(base: string, taken: Set<string>): string` — patch+1 from `base` until not in `taken`.
  - `evaluateVersion({ manifest, head, base, tags, history }): { ok: true } | { ok: false, reason: string }` where `base` is the version on `origin/main` or `null`, `tags` is `Map<version, tagName>`, `history` is `Map<version, commitSha>`; the reason names the version, the source (`main`, the tag name, or the commit) and the next free version.
  - `requiredManifests(changedPaths: string[]): string[]` — uses `isDocsOnly` and the manifest rules above; `[]` when docs-only.

- [ ] **Step 1: Write failing tests:** same as base fails (reason contains the version, `main` and next free); lower fails; higher passes; malformed (`1.2`, `v1.2.3`, `1.2.3-beta`, empty) fails; equal to a tag (`v0.131.5`, `art-v0.1.0`) fails naming the tag; equal to a history version but above main fails naming the commit; `base` null passes when no tag/history clash; `nextFreeVersion("0.131.220", new Set(["0.131.221"]))` is `0.131.222`; numeric comparison (`0.131.9` < `0.131.10`); `requiredManifests` returns `[]` for docs-only, `["module.json"]` for `scripts/a.mjs`, `["modules/art/module.json"]` for `modules/art/x.json` only, both for a mix, `["module.json"]` for `.github/workflows/a.yml`, `[]` for an empty list.
- [ ] **Step 2: Run** `npx vitest run tests/check-version-bump.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the five exports (no top-level side effects, so importing in tests never runs git).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#2064: pure version-uniqueness rule`.

### Task 3: The git-reading CLI

**Files:**
- Modify: `tools/check-version-bump.mjs` (add `gatherFacts`, `runCheck`, and a `main` guarded by `import.meta.url === pathToFileURL(process.argv[1]).href`)
- Test: `tests/check-version-bump-cli.test.mjs` (builds a temp git repo with `git init`, `execFileSync`, in `os.tmpdir()`)

**Interfaces:**
- Consumes: Task 2's functions.
- Produces: `runCheck({ mode: "pr" | "push", cwd }): { ok: boolean, messages: string[] }`; CLI `node tools/check-version-bump.mjs --pr|--push` prints messages, exits 0 pass, 1 rule failure, 2 git/IO error (message to stderr).
  - `pr`: base ref `origin/main`; changed = `git diff --name-only origin/main...HEAD`; base version from `git show origin/main:<manifest>`; history from `git log origin/main -p -U0 --format=%H -G'"version"' -- <manifest>`.
  - `push`: base ref `HEAD^`; changed = `git diff --name-only HEAD^ HEAD`; history from `HEAD^`; tags pointing at `HEAD` are ignored.
  - Tags: `git tag -l 'v*'` and `art-v*`, version = name minus prefix.

- [ ] **Step 1: Write failing tests** in a temp repo with a fake `origin/main` ref (`git update-ref refs/remotes/origin/main`): PR mode with a docs-only diff passes without reading the manifest; same version fails; higher passes; a version that main once had (history) fails naming the commit; a version equal to a `v` tag fails; the art manifest is checked only when `modules/art/` changed; push mode with HEAD bumping above its parent passes, with an unchanged version fails, and ignores a `v<version>` tag on HEAD; a missing `origin/main` exits 2 (not 0).
- [ ] **Step 2: Run** `npx vitest run tests/check-version-bump-cli.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `gatherFacts`/`runCheck`/`main` as specified; only `node:` built-ins and the two tools modules.
- [ ] **Step 4: Run** `npx vitest run tests/check-version-bump-cli.test.mjs tests/check-version-bump.test.mjs tests/docs-only.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#2064: version check CLI`.

### Task 4: Wire it into the workflow and the docs

**Files:**
- Modify: `.github/workflows/test.yml` (job `vitest`), `CLAUDE.md` (Versioning: last sentence of the docs-only paragraph), `module.json` (bump)
- Test: `tests/test-workflow-version-check.test.mjs`

- [ ] **Step 1: Write failing test** reading `.github/workflows/test.yml` as text: `fetch-depth: 0` is present; a step running `node tools/check-version-bump.mjs --pr` (condition `github.event_name == 'pull_request'`) and one running `--push` (`github.event_name == 'push'`) appear before the `npm ci` step and after `actions/setup-node`; neither runs on `schedule`; the PR step fetches `origin main` first (`git fetch origin main --tags`).
- [ ] **Step 2: Run** `npx vitest run tests/test-workflow-version-check.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Edit** the workflow (`fetch-depth: 0` on checkout; the two conditional steps with a comment citing #2064); amend CLAUDE.md's "No hook or CI check enforces the bump, so this rule is the whole mechanism." to say the `test` workflow's version check (#2064) enforces it on PRs and detects duplicates on main.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS (includes `tests/module-manifests.test.mjs`).
- [ ] **Step 5:** Fetch `origin/main`; bump `module.json` (patch, `download` URL); commit `#2064: CI version-uniqueness check (vX.Y.Z)`. Open the PR and confirm the new step is green on it (it checks itself).

### Gate

- `npx vitest run` green locally and the `test` check green on the PR, including the new step.
- Merge with `Refs #2064`, no closing keyword. No restart, no reload. Verifier: open a throwaway PR that repeats main's version and confirm `test` fails with the next free version named, then close it.
