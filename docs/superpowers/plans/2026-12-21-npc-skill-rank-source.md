# NPC Skill-Rank Source for the ChoiceSet Rank Predicate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A skill-rank test on an NPC (which has no proficiency ranks) reads "not met" instead of throwing, so a ChoiceSet keeps its options that need no rank (Sacred Defense's DC 30) instead of being dropped whole, while a negated rank test can never read true by default.

**Architecture:** `actorRollOptions` adds one module-owned marker option for an actor type with no skill ranks; the skill-rank reader returns `null` when it sees the marker; comparisons against `null` are false; `not` / `nor` over a null comparison throw. All inside `scripts/feat-effect-choices.mjs`; `testPredicate`'s signature is unchanged.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-npc-skill-rank-source-design.md` (Refs #3348, #3214, #3360).

**Depends on:** nothing unmerged.

## Global Constraints

- No rank is derived from modifier, level or ability: that would be an invented rule (spec). An NPC's rank is "unproven", never 0.
- A CHARACTER whose `skill:<slug>:rank:<n>` option is unreadable still throws, so the ChoiceSet is dropped as today.
- `testPredicate(predicate, options)` keeps its two-argument signature and its throw-on-unsupported contract.
- The marker option is `pf2e-dungeon-crawl:no-skill-ranks`, added only for actor type `npc` or `hazard`; it is never written to an actor.
- Agents never bump `module.json`. Architecture impact none; deployment impact world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| NPC skill | `actor.skills.<slug>.rank` is `null`; `getRollOptions()` (an Array of strings) has no `skill:*` option | n/a | #3214, read live v0.134.428 (the comment above `numericOptionReader`, tests/feat-effect-choices.test.mjs:539) |
| Character skill | `getRollOptions()` holds `skill:<slug>:rank:<n>` for every skill | n/a | same |
| actor type | `actor.type` is the string `"npc"`, `"hazard"` or `"character"` | n/a | pf2e document type |
| Sacred Defense | two `ChoiceSet`s: `dc` (value 1 no predicate; value 3 predicate `gte skill:religion:rank 4`) and `degree` | same (feat-effects/effect-sacred-defense.json) | pack read |
| Memory of Skill | one `ChoiceSet` from `config: "skills"` with `predicate [{ lte: ["skill:{choice|value}:rank", 2] }]` | same | pack read; `substituteChoiceValue` |

## Review Focus

- `{ not: { gte: ["skill:religion:rank", 4] } }` on an NPC must throw (never true by default), and so must `nor` and a `not` hiding a null comparison inside an `or` or `and`.
- An NPC with an unrelated predicate (`self:size`) still evaluates normally; only the rank atom is null.
- A character with the rank option present but with a different actor type marker absent: unchanged, including the unreadable-throws case.
- Memory of Skill on an NPC: every skill's `lte` is false so the option list is empty, and the effect is not offered (not an error, not offered whole).
- Sacred Defense on an NPC: only the DC 30 option; the character gets both.

## File Structure

- Modify `scripts/feat-effect-choices.mjs` (`actorRollOptions`, `numericOptionReader`/`comparableReader`, `testPredicate`, the doc comment above `numericOptionReader`).
- Modify `scripts/combat-leaves-2.mjs` (`choiceSelfEffectEntries`, one log line).
- Modify `tests/feat-effect-choices.test.mjs`, `tests/fixtures/stance-choice-review.json`, `tests/stance-choice-review.test.mjs`.

---

### Task 1: An NPC's rank is "not met"; a negated unproven rank throws

**Files:**
- Modify: `scripts/feat-effect-choices.mjs`
- Test: `tests/feat-effect-choices.test.mjs`

**Interfaces:**
- Produces: `NO_SKILL_RANKS_OPTION = "pf2e-dungeon-crawl:no-skill-ranks"` (exported); the skill-rank reader returns `null` when the options contain it; `testPredicate` returns `false` for any `gte/gt/lte/lt` whose read value is `null`, and throws when a `not` or `nor` subtree evaluated one.

- [ ] **Step 1: Write the failing tests** in the `testPredicate skill rank (#3214)` describe block (the old "an NPC ... throws" case changes: keep its character halves, move the NPC half to the new cases). Live-shaped options: `npc = new Set(["self:level:3", "self:size:2", NO_SKILL_RANKS_OPTION])` (what `actorRollOptions` now produces for an unlinked NPC), `character(...)` as today.
  - NPC: `gte`, `gt`, `lte`, `lt` on `skill:religion:rank` are all `false`.
  - NPC: `{ not: { gte: ["skill:religion:rank", 4] } }`, `{ nor: [{ lte: ["skill:arcana:rank", 2] }] }` and `{ not: { or: [{ gte: ["skill:religion:rank", 4] }, "x"] } }` all throw.
  - NPC: `{ not: "self:trait:humanoid" }` and a `self:size` comparison still evaluate normally.
  - Character with no `skill:crafting:rank:<n>` option and no marker: throws (unchanged).
  - `legalChoices` on the real pack (`it.skipIf(pf2e.missing)`): Sacred Defense for `stub("npc", [...])` (with `type: "npc"`) returns for the `dc` set exactly `[1]`, and for a `stub("character", ["skill:religion:rank:4"])` both `[1, 3]`; Memory of Skill for the NPC returns a ChoiceSet entry with `options: []` (not `null`); the old "drops the ChoiceSet: never offered" test changes to this.

- [ ] **Step 2: Run to verify failure**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/feat-effect-choices.test.mjs`
Expected: new cases FAIL.

- [ ] **Step 3: Implement.** `actorRollOptions(actor)` adds `NO_SKILL_RANKS_OPTION` when `actor?.type` is `"npc"` or `"hazard"`. `numericOptionReader` takes an optional `nullWhenMarked` flag, set for the skill-rank reader only (`comparableReader`'s skill-rank branch): when the options hold the marker it returns `null` before scanning. In `testPredicate` keep one module-level counter `nullComparisons`: a comparison whose read value is `null` increments it and returns `false`; for `not` and `nor` record the counter before evaluating the argument and throw `new Error("negated unproven skill rank")` if it grew. Update the doc comment above `numericOptionReader` (the NPC "known limit" no longer holds; say a rank is unproven for an NPC).

- [ ] **Step 4: Run to verify pass**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/feat-effect-choices.test.mjs tests/choice-effects-audit-ratchet.test.mjs tests/choice-granted-item-effects-coverage.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/feat-effect-choices.mjs tests/feat-effect-choices.test.mjs
git commit -m "feat(#3348): an NPC's skill rank is unproven, so a rank test is not met"
```

### Task 2: The dropped ChoiceSet is logged; the review record names both effects

**Files:**
- Modify: `scripts/combat-leaves-2.mjs` (`choiceSelfEffectEntries`)
- Modify: `tests/fixtures/stance-choice-review.json`
- Test: `tests/stance-choice-review.test.mjs`, `tests/feat-effect-choices.test.mjs`

**Interfaces:**
- Consumes: Task 1's `legalChoices` result with an empty `options` for an unproven rank.
- Produces: one `console.debug` line `pf2e-dungeon-crawl | <slug>: dropped: NPC has no skill ranks` per call; two review rows with `group: "npc-skill-rank"`.

- [ ] **Step 1: Write the failing tests.** `choiceSelfEffectEntries` for an NPC and the real Memory of Skill source (stubbed `effect.toObject`): returns `[]` and logs the line once (a `console.debug` spy), and for the NPC Sacred Defense returns only the DC 30 entries (the combination count is `1 x 2`). The log fires only when the actor carries the marker and the empty set came from a rank predicate. In `stance-choice-review.test.mjs` add a case reading the rows with `group === "npc-skill-rank"`: exactly two (Sacred Defense, Memory of Skill), each with a non-empty reason, and that the existing `rows` filters ignore the group (as for `owned-item`, line ~11).

- [ ] **Step 2: Run to verify failure**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/stance-choice-review.test.mjs tests/feat-effect-choices.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement.** In `choiceSelfEffectEntries`, where `if (!options.length) return [];` runs, emit the debug line first when `actor.type` is `"npc"` or `"hazard"` (no other condition: an empty set on such an actor is exactly the unproven-rank case in the allow-listed pack). Add two rows to `stance-choice-review.json` with `"group": "npc-skill-rank"`, `"issue": null`, `"trackers": [3348]`, `"route": "off"`, `"allowedValues": null` and reasons: Sacred Defense "the NPC reader now offers the DC 30 option only (no rank is proven); the feat is not on CHOICE_EFFECT_ALLOWLIST, so admitting it is a separate review"; Memory of Skill "every skill choice is lte, none proven for an NPC, so nothing is offered; stays excluded". Do **not** add either feat to `CHOICE_EFFECT_ALLOWLIST` (neither is on it today; both are audit "candidate" rows).

- [ ] **Step 4: Run to verify pass**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/stance-choice-review.test.mjs tests/feat-effect-choices.test.mjs tests/choice-effects-audit-ratchet.test.mjs tests/choice-granted-item-effects-coverage.test.mjs tests/scripts-parse.test.mjs`
Expected: PASS. Then the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through the shared lock.

- [ ] **Step 5: Ops-verifier read-only check.** Read a live unlinked NPC's `getRollOptions()` (no `skill:*` option) and `actor.type`, and report whether the marker is the only addition; no write needed.

- [ ] **Step 6: Commit**

```bash
git add scripts/combat-leaves-2.mjs tests/fixtures/stance-choice-review.json tests/stance-choice-review.test.mjs tests/feat-effect-choices.test.mjs
git commit -m "feat(#3348): log a ChoiceSet an NPC cannot satisfy and record both effects in the review"
```

## Gate

- Targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture impact: none (no import change).
- Read-only live check (Task 2 Step 5) before close; the ticket goes to `verification`.

## Self-review

- Spec coverage: null reader and false comparisons, character still throws (Task 1); `not`/`nor` over null throws (Task 1); Sacred Defense DC 30 only, Memory of Skill nothing (Task 1 tests); log line and review rows (Task 2).
- Gap, stated: the spec says Sacred Defense is "unlocked for NPCs" and goes to "the audit list the module already keeps". Neither feat is on `CHOICE_EFFECT_ALLOWLIST` and the module keeps no runtime excluded-effect list (the audit is the generated fixture `choice-effects-audit.json`, which a PR never hand-edits). The plan makes the reader support it, logs the drop, and records both effects in the review fixture as `off` pending a separate allow-list review; the dispatcher is told.
- Types: `NO_SKILL_RANKS_OPTION` is defined once in Task 1 and reused in Task 2's tests.
