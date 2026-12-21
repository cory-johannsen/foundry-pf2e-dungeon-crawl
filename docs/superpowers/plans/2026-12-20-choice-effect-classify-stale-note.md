# Stale ChoiceSet Note in the Choice-Effect Classifier Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the stale "applyChoice takes exactly one: needs code" note that `tools/lib/choice-effect-classify.mjs` writes for effects with several ChoiceSets, so it matches what #3214 (PR #3359) shipped, and regenerate the audit fixture that records the old wording.

**Architecture:** One string in the classifier's note list changes. The note is not a code comment: it is audit output, written into `tests/fixtures/choice-effects-audit.json` (nine rows carry the old text), which `tests/choice-effects-audit-ratchet.test.mjs` pins. So the fixture is regenerated with `tools/audit-choice-effects.mjs` in the same commit. No runtime (`scripts/`) change.

**Tech Stack:** Node ESM tooling, vitest.

**Spec:** none. The dispatcher and the ticket (#3361) agreed this needs no spec: a wording fix with no behaviour change. Source of truth for the new wording: PR #3359 (#3214, "code groups for choice effects: picks, resolvers, skill rank atom"), `scripts/feat-effect-choices.mjs` `applyChoice` and `scripts/combat-leaves-2.mjs` as merged.

**Depends on:** PR #3359 merging first. Do not write the wording from this plan alone: wait for #3359 to merge, then read the merged `applyChoice` (an ordered `picks` list, one pick per legal ChoiceSet, per-set `allowedChoices` keyed by flag, at most `CHOICE_ENTRIES_PER_FEAT_CAP` surviving combinations) and the merged `tests/fixtures/choice-effects-audit.json` (#3359 regenerated it) before editing. If #3359 has not merged, the dispatcher holds this ticket `blocked`.

## Global Constraints

- Refs #3361 and #3214, both stay open: no closing keyword anywhere (#3214 is a tracker; #3361 closes through verification only if the dispatcher says so).
- No change to classification behaviour: the status, `allowlistOnly`, `interpretable` and every row's status in the fixture stay as they are; only the `reason` text of the multi-ChoiceSet rows changes. Do NOT change `allowlistOnly = choiceSets.length === 1 && interpretable === true`: whether a multi-set row is now allow-list-only is a separate decision; flag it in the PR description for the dispatcher instead.
- Agents never bump `module.json`. The change is under `tools/` and `tests/`, so the `assign-version` job gives it a patch version; the PR does not.
- Architecture impact: none. Deployment impact: none: `tools/` and `tests/` are not loaded by an installed copy and are not under a restart path, so no world reload and no `ops` ticket.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

Not applicable: the change reads no live actor, item or effect. The fixture rows keep their existing live-and-pack shape; only the `reason` string differs.

## Review Focus

- Every row that carried the old text (nine at the time of writing) changes in exactly one way, and no other fixture line changes (check the diff: only `reason` lines).
- A row with two ChoiceSets and an uninterpretable one still lists "choices legalChoices cannot resolve (needs module support)" after the new note, joined with `; ` as before.
- The new note stays true for a multi-set effect whose combinations exceed `CHOICE_ENTRIES_PER_FEAT_CAP` (it stays off with that reason): the wording must not promise every multi-set effect is offerable.

---

### Task 1: New wording and a regenerated fixture

**Files:**
- Modify: `tools/lib/choice-effect-classify.mjs` (the note at the `choiceSets.length > 1` line, ~96), `tests/fixtures/choice-effects-audit.json` (regenerated, not hand-edited)
- Test: `tests/choice-effect-classify.test.mjs`, `tests/choice-effects-audit-ratchet.test.mjs`

**Interfaces:**
- Consumes: the merged `applyChoice` behaviour from PR #3359.
- Produces: the note string for `choiceSets.length > 1`, in the form `${n} ChoiceSets (applyChoice takes an ordered pick list: free picks per set; entries over the combination cap stay off)` (the builder may shorten it, but it must state that several ChoiceSets are handled by the pick list and that no entry exists yet unless the feat is on the allow-list).

- [ ] **Step 1: Confirm PR #3359 has merged** (`gh pr view 3359 --json state`) and read the merged `applyChoice` and its header comment so the note matches the code. If the merged behaviour differs from the description above, use the merged behaviour and say so in the PR.
- [ ] **Step 2: Update the test.** In `tests/choice-effect-classify.test.mjs`, find the case that exercises the multi-ChoiceSet note (`grep -n "ChoiceSets" tests/choice-effect-classify.test.mjs`). Assert the new wording for a two-ChoiceSet effect (live-shaped rows are not needed: the test builds its input from the existing fixtures) and that the note no longer contains "needs code".
- [ ] **Step 3: Run** `npx vitest run tests/choice-effect-classify.test.mjs tests/choice-effects-audit-ratchet.test.mjs`. Expected: the classify test FAILS (old wording) and the ratchet still passes (fixture not yet regenerated).
- [ ] **Step 4: Implement.** Change the one string in `tools/lib/choice-effect-classify.mjs`. Regenerate the fixture with `tools/audit-choice-effects.mjs` (read its header for the invocation and the pf2e data path; it needs `~/pf2e-data` at tag `pf2e-8.7.2`). Check `git diff --stat tests/fixtures/choice-effects-audit.json`: only the `reason` lines of the multi-ChoiceSet rows changed; if anything else moved, #3359's regeneration or the pack drifted: stop and message the planner.
- [ ] **Step 5: Run** `npx vitest run tests/choice-effect-classify.test.mjs tests/choice-effects-audit-ratchet.test.mjs`, then the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `docs(#3361): classifier note matches the ordered pick list` (Refs #3361, #3214; no closing keyword).

### Gate

No world reload, no `ops` ticket (Deployment impact: none). The PR is a code PR (it changes `tools/` and `tests/`), so it gets a version from the `assign-version` job, not from the PR. It merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3361, #3214".

## Self-review

- The ticket's wanted change (update the note) is Task 1; the audit fixture that records it is regenerated in the same task because the ratchet pins it.
- The ticket says "comment-only"; the note is a string in audit output, so a fixture regeneration is part of the change. Noted in the plan header and for the dispatcher.
- No classification behaviour changes; the `allowlistOnly` question is flagged, not decided.
