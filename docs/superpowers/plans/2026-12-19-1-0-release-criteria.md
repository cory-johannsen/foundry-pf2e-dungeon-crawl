# The 1.0 Release Criteria and the `major` Label Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `tools/assign-version.mjs` understands a `major` PR label (beats `minor`; `0.x.y` becomes `1.0.0`, `1.x.y` becomes `2.0.0`), the label exists, and CLAUDE.md's Versioning section names it. The cut itself (one merge carrying `major`) waits for the 1.0.0 criteria and is not part of this plan.

**Architecture:** `nextVersion` and `decideModule` in `tools/lib/assign-version.mjs` gain a `major` input beside `minor`; `planOnce` in `tools/assign-version.mjs` reads the label across the PRs merged since the module's last tag, as it reads `minor`, but only for the code module.

**Tech Stack:** Node ESM (built-ins only: the release workflow runs this before `npm ci`), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-1-0-release-criteria-design.md` (#1574)

## Global Constraints

- Criteria (the owner's decision, 2026-12-19): the 1.0 release is cut when every open issue labelled `1.0.0` is closed and none is left at `verification` (#1194 excluded). #1574 is `blocked` until then; this plan builds only the tooling and does NOT cut the release or merge a PR carrying `major`.
- `major` mirrors `minor`: a merged PR carrying it makes the next CODE version `1.0.0` from `0.x.y` (and `2.0.0` from `1.x.y`); `major` wins over `minor`; no label means a patch.
- The art module (`modules/art/module.json`, `art-v` tags, currently 1.0.0) is untouched: `major` is read only for the code manifest. Note the existing pattern reads a label from every PR since the module's last tag regardless of which paths it touched, so for the art module a code-PR `major` (or `minor`) would otherwise bump the art version on its next change; the plan reads `major` for the code module only, and leaves the existing `minor` behaviour unchanged (see Review notes).
- Release notes stay the workflow's fixed note; after the 1.0.0 release exists the owner or dispatcher edits it once with `gh release edit v1.0.0 --notes ...`. No workflow change, no changelog file.
- `tools/check-version-bump.mjs` keeps rejecting a hand edit of `version`/`download`.
- CLAUDE.md's Versioning section is amended to name the `major` label next to `minor` (the owner approved this amendment as part of the design): a PR that is a milestone release (the 1.0 cut, a later breaking one) carries the `major` label, which is the one signal for a major release (`x.y.z` to `x+1.0.0`, `0.x.y` to `1.0.0`); set before merge; never encode it by editing the version. Edit only that paragraph and the "Patch or minor" heading text; nothing else in CLAUDE.md.
- This change is tooling (`tools/`, tests, CLAUDE.md) so it is NOT docs-only: it gets a version from the release job. It must itself NOT carry the `major` or `minor` label.
- Deployment impact: `tools/` and `.github/` only (CI): no world reload.

## Coordination with #3139

The plan `2026-12-19-assign-version-label-scope.md` (#3139) changes the same label loop in `planOnce`: it reads each commit's own changed paths, counts a label only when `requiredManifests(paths)` includes the module's manifest, and replaces the boolean `minorLabelSeen` with `highestLabel(labels)` (`major` over `minor` over none). Work #3139 FIRST. Then Task 1 below becomes: extend `nextVersion`/`decideModule` with `major` and feed `highest === "major"` into `majorLabelSeen` for the CODE manifest only (a PR touching both modules still must not make art 2.0.0, so `major` is never passed for the art manifest even though `highestLabel` could return it). If #3139 has not merged, do #3139's work first as its own PR; do not duplicate the loop change here.

## Live data shape (per field)

| Field | Shape | How checked |
|---|---|---|
| PR labels from the API | `commits/<sha>/pulls` returns an Array of PR objects whose `labels` are `{ name }` objects (`labelNames` in `tools/lib/assign-version.mjs`); label names are plain strings | `tests/assign-version-cli.test.mjs` already feeds this shape; add `major` there |
| tags | `v<x.y.z>` for the code module, `art-v<x.y.z>` for art; 310 tags exist | `latestTagVersion` |

## Review Focus

- `major` on `0.134.351` gives `1.0.0`; `major` on `1.4.7` gives `2.0.0`; `major` plus `minor` gives the major bump. Task 1.
- The art module is never bumped major by this label, including when art files change in the same push. Task 1.
- No label: patch, unchanged. Task 1.
- A hand-edited `version` is still rejected by `check-version-bump`. Task 1.

---

### Task 1: `major` support

**Files:**
- Modify: `tools/lib/assign-version.mjs` (`nextVersion({ manifestVersion, latestTag, minor = false, major = false })`: `major` returns `${top major + 1}.0.0` and wins over `minor`; `decideModule` gains `majorLabelSeen = false` and passes `major: majorLabelSeen`), `tools/assign-version.mjs` (`planOnce`: besides the `minor` scan, scan the same commits for `major` when `key` is the code module and `wouldBump.bump`; pass `majorLabelSeen` into the final `decideModule`; the art manifest never receives it)
- Test: `tests/assign-version.test.mjs`, `tests/assign-version-cli.test.mjs`, `tests/release-workflow-assign-version.test.mjs` (unchanged and green)

**Interfaces:**
- Produces: `nextVersion({ manifestVersion, latestTag, minor, major })`; `decideModule({ ..., minorLabelSeen, majorLabelSeen })`.

- [ ] **Step 1: Write the failing tests:** `nextVersion` with `major` on `0.134.351` is `1.0.0`, on `1.4.7` is `2.0.0`, with both flags is the major result, with neither is the patch; `decideModule` for the code manifest with `majorLabelSeen` returns `{ bump: true, version: "1.0.0" }`; in the CLI test a repo whose merged PR since the last code tag carries `major` and touches only code gets `1.0.0` on the code manifest and no art bump; a PR carrying `major` that also touches `modules/art/` gives the code manifest `1.0.0` and the art manifest its ordinary patch (not 2.0.0); `minor` behaviour is unchanged.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/assign-version.test.mjs tests/assign-version-cli.test.mjs`, FAIL.
- [ ] **Step 3: Implement. Step 4: Run** those plus `tests/release-workflow-assign-version.test.mjs tests/check-version-bump.test.mjs` (`ls tests | grep -i version-bump` for the real name), PASS. **Commit** `feat(#1574): a major label for assign-version`.

### Task 2: CLAUDE.md and the label

**Files:**
- Modify: `CLAUDE.md` (the "Patch or minor" paragraph: name `major` as above)

- [ ] **Step 1:** Amend the paragraph exactly as the Global Constraints say; keep `minor` wording intact. **Step 2: Commit** `docs(#1574): CLAUDE.md names the major label`.
- [ ] **Step 3:** Create the label once the PR has merged and not before (a live GitHub write, by the dispatcher or owner, or by the reviewer after merge; not by the worker mid-PR): `gh label create major --description "Milestone release: next code version is x+1.0.0 (1.0.0 from 0.x.y)" --color B60205`. Check first with `gh label list --search major`.

### Task 3: Gate and PR

- [ ] **Step 1:** Run `tests/assign-version.test.mjs tests/assign-version-cli.test.mjs tests/release-workflow-assign-version.test.mjs` and the version-bump check test through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`; green; also `node tools/check-version-bump.mjs` on the branch (it must not report a hand-edited version).
- [ ] **Step 2:** PR "Refs #1574, stays open" (no closing keyword; #1574 closes only after the 1.0.0 release exists), automerge with explicit `--subject/--body`; no `major` or `minor` label on this PR; #1574 stays `blocked` with the tooling noted on it. Do not set `verification`: the ticket's own verification is the cut.

## Self-review

Spec decision 1 Global Constraints (criteria: no code); 2 Tasks 1-3; 3 Global Constraints. Design 1 Task 1, 2 Task 2, 3 (the cut) Global Constraints. Testing paragraph: Task 1 Step 1. Architecture impact none.

## Review notes

- Latent pre-existing issue, not fixed here: `minor` and (before this plan) any label is read from every PR since a module's last tag regardless of paths, so a `minor` on a code PR also makes the next art-only change a minor bump. `major` is code-only by design because bumping art to 2.0.0 would contradict the owner's decision. A follow-up ticket for `minor` is the reporter's to file.
- The cut PR is chosen by the owner when the criteria hold; any merge carrying `major` since the last code tag produces `1.0.0`, so the label must not be set on an unrelated PR.
