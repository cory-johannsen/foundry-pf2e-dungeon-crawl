# Action Feat Choice Allow-lists Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admit ten reviewed action feats to `CHOICE_EFFECT_ALLOWLIST` with per-feat `allowedChoices`, record the eleven that stay off with their reasons, and widen the numeric predicate support to `self:level`.

**Architecture:** Plain entries in `scripts/feat-effect-choices.mjs` (no picker; `legalChoices` filters by roll options, `allowedChoices` removes choices the module cannot verify). The numeric comparison that the stance plan adds to `testPredicate` for `self:size` is widened to `self:level`. The reviewed record `tests/fixtures/stance-choice-review.json` and its ratchet test, created by the stance plan, gain one row per feat.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-action-feat-choice-allowlists-design.md` (Refs #3210, #3211, #3212; all stay open as trackers).

**Depends on:** the stance plan `docs/superpowers/plans/2026-12-20-stance-choice-allowlists.md` (#3205 to #3209), merged as plan PR #3311. This plan builds on that plan's code: the `self:size` branch of `testPredicate`, `tests/fixtures/stance-choice-review.json` and `tests/stance-choice-review.test.mjs`. If that implementation has not merged when the worker starts, wait for it (the dispatcher holds this ticket `blocked`), then re-read the merged files and use their real names.

## Global Constraints

- Refs #3210, #3211, #3212, stay open: no closing keyword anywhere.
- No picker function; usage limits (frequency, once per rage) stay with the existing feat-action gating.
- Entry fields come from the existing schema only: `allowDays`, `requiresRaging`, `endsWithCombat`, `allowedChoices`, `note`.
- `allowedChoices` is typed like the pack's choice values: numbers `[1]` (Extravagant Parry) and `[2]` (Renewed Vigor), strings `["no"]` for the shared Parry effect.
- Only the numeric atoms `self:size` and `self:level` are comparable; any other numeric atom still throws (uninterpretable stays safe).
- Agents never bump `module.json`. `scripts/dungeon-combat.mjs` is not touched.
- Architecture impact: none (data, a predicate extension and a fixture; no new imports).
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Choice `value` | number (Extravagant Parry, Renewed Vigor), string elsewhere | same | pack text; live effect item |
| `actor.getRollOptions()` | Array of strings (module wraps in a Set) | n/a | read-only live query |
| Actor level in roll options | `self:level:N`-style option, confirmed in Task 2 Step 1 | n/a | read-only live query |
| Effect selection | `flags.pf2e.rulesSelections` | n/a | live effect item |
| Feat `selfEffect` link | a uuid on the feat item, which can resolve to a feat-specific or a shared equipment effect | same | Task 1 Step 1 |

Fixtures give each case the live shape alongside the compendium shape, including a number-versus-string `allowedChoices` case.

## Review Focus

- Extravagant Parry and Renewed Vigor never pick the unearned value (2 and 1 respectively); Parry's `yes` is never picked.
- Precious Ammunition: adamantine is legal only at level 14 or above, and an actor whose level cannot be read is dropped.
- Dueling Parry on the feat-specific fixed +2 effect (no ChoiceSet) is admitted by existing rules and gets no entry; only Twin Parry's shared effect does.
- Animalistic Brutality and Renewed Vigor are offered only while raging.
- Each of the eleven off feats stays unoffered, and each has its reason in the record.

---

### Task 1: Resolve the Parry effects and admit the nine non-predicate feats

**Files:**
- Modify: `scripts/feat-effect-choices.mjs` (`CHOICE_EFFECT_ALLOWLIST`), `tests/fixtures/stance-choice-review.json`
- Test: `tests/feat-effect-choices.test.mjs`, `tests/stance-choice-review.test.mjs` (extend), `tests/choice-effects-audit-ratchet.test.mjs`

**Interfaces:**
- Consumes: `CHOICE_EFFECT_ALLOWLIST`, `restrictChoices`, `legalChoices`; the review fixture row shape (route, allowed values, reason) from the stance plan.
- Produces: allow-list entries (keys are the action item slugs the audit fixture `tests/fixtures/choice-effects-audit.json` lists, as `arcane-cascade` uses) for Animalistic Brutality, Crash Against Me, Elemental Assault, Extravagant Parry, Fulminating Shot, the Parry effect(s), Renewed Vigor, Turn Aside Ambient Magic; the fixture rows for all 21 feats (the spec's 10 admitted + 11 off) except Precious Ammunition's final route, which Task 2 sets.

- [ ] **Step 1: Resolve the Parry effects (read-only).** From the pack data in `~/pf2e-data` (tag `pf2e-8.7.2`), find which effect each of Dueling Parry and Twin Parry links through `selfEffect`, and whether that effect has a ChoiceSet. Record the answer in the test file header. Dueling Parry on a fixed +2 effect gets no entry; a feat whose effect is the shared `Effect: Parry` gets `allowedChoices: ["no"]`.
- [ ] **Step 2: Write the failing tests.**
  - `tests/feat-effect-choices.test.mjs`: each admitted slug is in the allow-list; Extravagant Parry restricts live-shaped number options `[{value:1},{value:2}]` to value 1; Renewed Vigor restricts `[1,2]` to 2 and has `requiresRaging: true`; the shared Parry effect restricts `no`/`yes` to `no`; Animalistic Brutality keeps all five traits and has `requiresRaging: true`; Fulminating Shot keeps acid, cold, electricity, fire; Turn Aside Ambient Magic keeps acid, cold, electricity, fire, sonic; a string `allowedChoices` never matches a numeric option value (the number-versus-string case).
  - `tests/stance-choice-review.test.mjs`: widen the ratchet from "slugs starting with `stance-`" to every reviewed feat in the record: each non-off row has an allow-list entry with equal `allowedChoices`; each off row has none and a non-empty reason; the 11 off slugs are Blade of the Heart, Furious Finish, Guided by the Stars, Living Fortification, Recall Under Pressure, Invoke Defense, Invoke Movement, Kinetic Aura (Channel Elements), Null Field, Spirit Guide Form, Worm Form.
- [ ] **Step 3: Run** `npx vitest run tests/feat-effect-choices.test.mjs tests/stance-choice-review.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** the entries with `note` citing the pack text (resistance equal to level for Crash Against Me; half level resistance for Turn Aside; Elemental Assault once per day, the Dualborn predicate filters; and so on), `allowDays` and `endsWithCombat` per how the nearest existing entry for the same effect duration behaves, and the fixture rows with each off reason from the spec (the spec's list is the record's text; copy it verbatim).
- [ ] **Step 5: Run** the two files plus `tests/choice-effects-audit-ratchet.test.mjs`; if nine feats moved from hidden to handled, regenerate the audit fixture with `tools/audit-choice-effects.mjs` (see its header) and include the diff. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3210,#3211,#3212): allow-list nine reviewed action feats` (Refs #3210, #3211, #3212, stay open).

### Task 2: `self:level` comparison and Precious Ammunition

**Files:**
- Modify: `scripts/feat-effect-choices.mjs` (`testPredicate`, `CHOICE_EFFECT_ALLOWLIST`), `tests/fixtures/stance-choice-review.json`
- Test: `tests/feat-effect-choices.test.mjs`, `tests/stance-choice-review.test.mjs`

**Interfaces:**
- Consumes: the `self:size` comparison branch of `testPredicate(predicate, options: Set<string>)` from the stance plan.
- Produces: the same branch accepting `self:level` as a second comparable atom, with the actor level read from the roll options.

- [ ] **Step 1: Live check, read-only (ops-verifier).** On actors of level 13 and 14, report how `getRollOptions()` exposes the level (`self:level:N` or other); record it in the test file header. If it is not readable, Precious Ammunition stays off with that reason in its row, and this task ends after the record edit.
- [ ] **Step 2: Write the failing tests:** `testPredicate({ gte: ["self:level", 14] }, opts)` is true at 14 and false at 13 (live-shaped options); an unreadable level throws; `{ gte: ["self:perception", 3] }` still throws; Precious Ammunition's real ChoiceSet from the pack returns cold iron and silver at level 13 and all three at level 14.
- [ ] **Step 3: Run** `npx vitest run tests/feat-effect-choices.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 4: Implement** by generalising the `self:size` branch to a small table of comparable atoms (`self:size`, `self:level`), each with its own reader. Add the Precious Ammunition entry (no `allowedChoices`) and set its record row to `allow`.
- [ ] **Step 5: Run** the two files, `tests/choice-effects-audit-ratchet.test.mjs` (regenerate as in Task 1 if it moved) and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3211): self:level comparison and Precious Ammunition` (Refs #3210, #3211, #3212, stay open).

### Gate

World reload needed. After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, gives an AI creature three of the admitted feats (Extravagant Parry, Renewed Vigor while raging, Precious Ammunition at level 14) and confirms the offered choices; the worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3210, #3211, #3212, stay open". The follow-ups the spec lists (has-this-effect predicate, battle forms, damage-type record, rounds of Rage left, trigger-timed effects, parry bonus from weapon facts) go to the reporter as File requests after this merges; the planner sends them, not the worker.

## Self-review

- Spec coverage: ten admitted feats (Task 1 nine, Task 2 Precious Ammunition), eleven off with reasons (Task 1 record), predicate widened (Task 2), ratchet widened (Task 1), follow-ups routed.
- Dependency stated up front; names used here (`stance-choice-review.json`, the `self:size` branch) are the stance plan's and must be re-read after it merges.
- Types: the record row shape is the stance plan's; `allowedChoices` types follow the pack's value types.
