# The Unmodeled-Target Batch (#1761) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hunted Fear, Cite Precedent, Fickle Prophecy, Kharnas's Blessing and Hypnotic Stare are recorded in the audit golden as correctly never offered, each with its reason; no behaviour changes.

**Architecture:** No runtime code. The reasons already live in `LEFT_OUT` of `scripts/npc-check-abilities.mjs` (read against the real texts by the spec); the audit tool and its golden are updated to point at them.

**Tech Stack:** Vitest, the audit tool `tools/npc-self-audit.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-19-unmodeled-target-batch-1761-design.md (#3046; capability #1761)`

## Global Constraints

- No entry is added to `data/npc-check-abilities.json` and no file under `scripts/` or `data/` changes: audit tool and test/fixture rows only. Deployment impact: none (no world reload); this is a tooling and test change, so it still gets a version from the release job.
- The five reasons are the spec's: Hunted Fear (one Intimidation roll for all hearing-but-unseeing creatures within 60 feet where Demoralize rolls per target; the +4 maze bonus has no maze model), Cite Precedent (no legal-argument or topic model), Fickle Prophecy (target is "someone", temp HP last until a rebuke the module has no action for, badge value unsupplied), Kharnas's Blessing (the -2 save penalty hangs on a `serves-kharnas` roll option nothing sets, no hazard-bypass hook), Hypnotic Stare (the effect expires a turn short, and one-opponent-at-a-time with free-action dismissal is not expressible). Use the `LEFT_OUT` text of each in `scripts/npc-check-abilities.mjs` as the source of the reason string, shortened to one sentence.
- The golden is `tests/fixtures/npc-self-ability-audit.json`; it is regenerated, never hand-edited, with `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs` (`tests/npc-self-parse-coverage.test.mjs:119`). The regeneration merges the golden's existing `abilityTickets` with `SCREEN_ABILITY_TICKETS` from `tools/npc-self-audit.mjs`, and `SCREEN_ABILITY_TICKETS` ends by spreading every `UNMODELED_TARGET_GROUPS` ability to its group owner's ticket number (`tools/npc-self-audit.mjs:261`), which wins over anything earlier. An ability is recorded as never offered with its reason by an `{ neverOffered: "<reason>" }` value (`buildAudit`, `isOwned`); so each such ability is moved out of its group (the group's ability list shrinks) and given an explicit `"<name>": Object.freeze({ neverOffered: ... })` entry beside the other reviewed ones in `SCREEN_ABILITY_TICKETS`, and the two count assertions in `tests/npc-self-parse-coverage.test.mjs` (~lines 275-278: the total `toHaveLength(54)` and the per-group lengths `[11, 18, 12, 5, 6, 2]`) are updated to the new numbers.
- Review note for the dispatcher: this mechanism (move out of group, explicit `neverOffered`, update the two counts) is the one the sibling plans' "regenerate the golden" steps also rely on.

## Live data shape

No live field is read. The golden's rows are `{ creature, ability, family, summary, shape, blockedBy }` and the remainder entries `{ ability, creatureCount, shape, blockedBy, ticket | tickets | neverOffered }` (`buildAudit`); the existing rows are the shape reference.

## Review Focus

- Each of the five abilities still has its row with `family: null` (nothing is offered): the golden test's offered count does not rise. Task 1.
- The partition test (`the unmodeledTarget groups partition the golden abilities`) and the ownership test still pass with the five owned by `neverOffered`. Task 1.
- The `#1590` tracker guard (no ability points at 1590) still passes. Task 1.

---

### Task 1: Record the five as never offered

**Files:**
- Modify: `tools/npc-self-audit.mjs` (group D of `UNMODELED_TARGET_GROUPS` loses all five abilities, so the group is removed or left empty per what the partition test needs: prefer removing group D and its comment, as groups F, H, I, J were removed; add the five `neverOffered` entries to `SCREEN_ABILITY_TICKETS` beside the reviewed ones)
- Modify: `tests/npc-self-parse-coverage.test.mjs` (the total drops by 5 and the per-group length list loses its 5; the `t['Call to Halt']` assertion at ~line 285 is unchanged; add `expect(t['Hunted Fear']).toEqual({ neverOffered: expect.any(String) })` for each of the five)
- Modify (regenerated): `tests/fixtures/npc-self-ability-audit.json`

- [ ] **Step 1: Write the failing test:** in `tests/npc-self-parse-coverage.test.mjs`, assert for each of the five abilities that `golden.abilityTickets[name]` has a non-empty `neverOffered` string and that no creature row of any of them has a `family`; update the two counts.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-self-parse-coverage.test.mjs`, FAIL (the golden still carries ticket 1761).
- [ ] **Step 3: Implement** the audit-tool change; regenerate with `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`; diff the golden: only the `abilityTickets` entries and the `remainder.ranked` rows of these five change.
- [ ] **Step 4: Run** `npx vitest run tests/npc-self-parse-coverage.test.mjs tests/npc-self-audit.test.mjs tests/npc-check-abilities-audit.test.mjs` (use `ls tests | grep -i "check-abil"` for the real names), PASS.
- [ ] **Step 5: Commit** `test(#3046): the five #1761 abilities are recorded as never offered`. Then PR "Refs #3046, #1761, stays open" (no closing keyword), automerge with explicit `--subject/--body`; #3046 to `in review`, then `verification` (the ops-verifier confirms by running the golden test on main; no live check).

## Self-review

Spec design (no code, audit rows only) is Task 1; the testing paragraph is its Step 1. Architecture impact none.
