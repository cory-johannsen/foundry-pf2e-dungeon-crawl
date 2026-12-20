# The Unmodeled-Target Batch (#1760) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The twelve #1760 abilities are recorded in the audit golden in their real state: Challenge Foe as modeled, the other eleven as correctly never offered with reasons. No behaviour changes (the earlier check-gate rider is dropped).

**Architecture:** No runtime code. The reasons already live in `LEFT_OUT` of `scripts/npc-marked-target.mjs` (Hunt Prey, Hunt Will, Lawbringer, Engaging Duel, Sight Prey, Pinpoint Weakness, Evoke Fault) and of `scripts/npc-check-abilities.mjs` (Conduct the Experiment, Medical Malpractice, Sage's Analysis, Accelerating Inquest); the audit tool and golden are updated to point at them.

**Tech Stack:** Vitest, the audit tool `tools/npc-self-audit.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-19-unmodeled-target-batch-1760-design.md (#3043; capability #1760; amended 2026-12-19: no code)`

## Global Constraints

- **This plan replaces the earlier version** (PR #3108), which built a check-gate rider. The spec was corrected (PR #3115): #1761's `checkVsDc` family owns Sage's Analysis and Accelerating Inquest and records why they stay unoffered. No file under `scripts/` or `data/` changes; no `scripts/npc-marked-check.mjs`. Deployment impact: none (audit tool, tests and fixture only; still a tooling change that gets a version from the release job).
- Challenge Foe (Einherji `0823660797c04e`, Svaryr Soldier `19cf7df128455f`) already matches reviewed entries in `data/npc-marked-target-abilities.json` and was live-verified (#1760); it is NOT changed. Its golden rows (family `null`, shape `unmodeledTarget`, `tests/fixtures/npc-self-ability-audit.json` ~line 5503) over-report: Task 1 finds out why and records its real state.
- Never offered, reasons as the spec states them (source strings are the `LEFT_OUT` texts named in the Architecture line, shortened to one sentence): Conduct the Experiment, Medical Malpractice, Hunt Prey, Hunt Will, Lawbringer, Engaging Duel, Sight Prey, Pinpoint Weakness, Evoke Fault, Sage's Analysis (no Recall Knowledge DC helper feeding a `checkVsDc` entry), Accelerating Inquest (no Step outcome kind in the check family).
- The golden is `tests/fixtures/npc-self-ability-audit.json`; it is regenerated, never hand-edited, with `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs` (`tests/npc-self-parse-coverage.test.mjs:119`). The regeneration merges the golden's existing `abilityTickets` with `SCREEN_ABILITY_TICKETS` from `tools/npc-self-audit.mjs`, and `SCREEN_ABILITY_TICKETS` ends by spreading every `UNMODELED_TARGET_GROUPS` ability to its group owner's ticket number (`tools/npc-self-audit.mjs:261`), which wins over anything earlier. An ability is recorded as never offered with its reason by an `{ neverOffered: "<reason>" }` value (`buildAudit`, `isOwned`); so each such ability is moved out of its group (the group's ability list shrinks) and given an explicit `"<name>": Object.freeze({ neverOffered: ... })` entry beside the other reviewed ones in `SCREEN_ABILITY_TICKETS`, and the two count assertions in `tests/npc-self-parse-coverage.test.mjs` (~lines 275-278: the total `toHaveLength(54)` and the per-group lengths `[11, 18, 12, 5, 6, 2]`) are updated to the new numbers.
- Left out (each could be ticketed later): a Recall Knowledge DC helper, a Step outcome for the check family, a crit-hit end condition and a per-creature daily limit for marks.

## Live data shape

No live field is read. The golden's row and remainder shapes are `buildAudit`'s (see the sibling #3046 plan); Challenge Foe's slice-fixture item text is compared by `descriptionHash` with the table entries' hashes in Task 1.

## Review Focus

- Challenge Foe's two texts still match their reviewed entries (`tests/npc-marked-target-table.test.mjs`, `tests/marked-target-audit.test.mjs` unchanged and green). Task 1.
- No ability is dropped from the audit: all twelve keep their rows. Task 1.
- The partition and ownership tests pass with the new counts. Task 1.

---

### Task 1: Re-point the audit rows

**Files:**
- Modify: `tools/npc-self-audit.mjs` (group C of `UNMODELED_TARGET_GROUPS` loses the eleven never-offered abilities; Challenge Foe's treatment per Step 2; add eleven `neverOffered` entries to `SCREEN_ABILITY_TICKETS`)
- Modify: `tests/npc-self-parse-coverage.test.mjs` (counts; `expect(t['Hunt Prey']).toBe(1760)` at ~line 283 becomes a `neverOffered` assertion; add one for each never-offered ability)
- Modify (regenerated): `tests/fixtures/npc-self-ability-audit.json`

- [ ] **Step 1:** Compare `descriptionHash` of the real Challenge Foe items in `tests/fixtures/npc-self-ability-slice.json` with the two table entries' `descriptionHash`, and read why `auditRow` leaves `family: null` for them although `markedEntryFor` is imported by the tool (`tools/npc-self-audit.mjs:18`). Record the finding in a comment on #3043.
- [ ] **Step 2:** If the hashes match and the audit simply does not classify marked-table matches, make `auditRow` return the marked family for a hash-matched marked-target entry exactly as it does for the other tables (the `handlersFor` list is the pattern); Challenge Foe's three rows then become offered and drop out of the unmodeledTarget group and the ranked remainder, and the offered count and `MIN_OFFERED_COUNT` rise accordingly (the test header explains the ratchet). If the hashes differ, stop and message the planner: the spec's premise is then wrong.
- [ ] **Step 3: Write the failing tests:** as listed under Files; plus an assertion that Challenge Foe's golden rows carry a family (Step 2 outcome) and that `golden.abilityTickets['Challenge Foe']` is undefined.
- [ ] **Step 4: Run to verify failure:** `npx vitest run tests/npc-self-parse-coverage.test.mjs`. **Step 5: Implement**; regenerate with `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`; diff the golden: only the twelve abilities' rows and `abilityTickets` entries, the counts and the family counts change.
- [ ] **Step 6: Run** `npx vitest run tests/npc-self-parse-coverage.test.mjs tests/npc-self-audit.test.mjs tests/marked-target-audit.test.mjs tests/npc-marked-target-table.test.mjs`, PASS. **Commit** `test(#3043): the #1760 abilities are recorded in their real state`. Then PR "Refs #3043, #1760, stays open" (no closing keyword), automerge with explicit `--subject/--body`; #3043 to `in review`, then `verification` (no live check beyond the golden test on main).

## Self-review

Spec design 1 is Task 1; the left-out list is in Global Constraints; the testing paragraph is Steps 3 and 6. Architecture impact none.

## Review notes

- **For the specifier:** the spec says "no Recall Knowledge DC helper", but `runRecallKnowledge` (`scripts/combat-leaves.mjs`, #1874) already rolls the system's Recall Knowledge action with the DC filled from the target's `identificationDCs`. The remaining gap for Sage's Analysis is the `checkVsDc` family reading a Recall Knowledge check as its check, not a missing DC; the reason string says "the family has no Recall Knowledge check" instead. Accelerating Inquest's reason (no Step outcome) is unchanged.
