# Stance Choice Allow-lists Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admit four reviewed stances to `CHOICE_EFFECT_ALLOWLIST` (Masquerade of Seasons, Thermal Nimbus, Twinned Defense, Assume Earth's Mantle), keep Fane's Fourberie off with its reason recorded, and pin the decision with a reviewed record and a ratchet test.

**Architecture:** Entries in `scripts/feat-effect-choices.mjs` need no picker: `legalChoices` already filters by the actor's roll options and `allowedChoices` narrows further. `testPredicate` gains a numeric comparison for the single atom `self:size`. Twinned Defense also gets a #3124 requirement row. A fixture and ratchet test keep the allow-list and the record in agreement.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-stance-choice-allowlists-design.md` (Refs #3205, #3206, #3207, #3208, #3209; all stay open as trackers).

## Global Constraints

- Refs #3205, #3206, #3207, #3208, #3209, stay open: no closing keyword anywhere.
- No picker function and no change to how the agent chooses.
- `allowedChoices` for Twinned Defense is the number `[1]` (the pack stores the value as a number); the other entries have no `allowedChoices`.
- `testPredicate` supports a numeric comparison (`gte`, `gt`, `lte`, `lt`) for the atom `self:size` only; any other numeric atom still throws (uninterpretable stays safe).
- Fane's Fourberie (`stance-fanes-fourberie`) stays OFF the list; its reason is recorded.
- Agents never bump `module.json`. `scripts/dungeon-combat.mjs` is not touched.
- Architecture impact: none (data, a predicate extension and a fixture; no new imports).
- Deployment impact: world reload; no containers or hosts. The gate names it.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| `actor.getRollOptions()` | Array of strings (the module wraps it in a Set) | n/a | read-only live query |
| Size rank in roll options | to be confirmed (Task 2 Step 1): the spec expects `self:size` to be exposed as a number | n/a | read-only live query on a tiny, a medium and a large actor |
| ChoiceSet choice `value` | number for Twinned Defense, string for the others | same | pack text; live effect item |
| Effect selection | `flags.pf2e.rulesSelections` | n/a | live effect item |

Fixtures give a live actor (Array roll options) and a live effect item alongside the compendium shape, with number and string values.

## Review Focus

- Twinned Defense: the AI is offered only value 1; value 2 (needs a parry weapon) is never picked.
- Twinned Defense entered without two melee weapons in hand is refused by the new requirement row, and a changed feat text (hash drift) turns the row off rather than blocking.
- Mantle: exactly one size option is legal for a tiny, a small, a medium and a large actor; an actor whose size rank cannot be read is dropped (uninterpretable), never offered all three.
- `gte` on any atom other than `self:size` still throws.
- Thermal Nimbus on a creature with no kinetic aura: a harmless offer, no error.

---

### Task 1: Masquerade of Seasons, Thermal Nimbus, Twinned Defense entries and the review record

**Files:**
- Modify: `scripts/feat-effect-choices.mjs` (`CHOICE_EFFECT_ALLOWLIST`), `data/stance-requirements.json`
- Create: `tests/fixtures/stance-choice-review.json`, `tests/stance-choice-review.test.mjs`
- Test: `tests/feat-effect-choices.test.mjs`, `tests/stance-requirements-table.test.mjs` (extend)

**Interfaces:**
- Consumes: the existing `CHOICE_EFFECT_ALLOWLIST` entry shape (`allowDays`, `requiresRaging`, `endsWithCombat`, `allowedChoices`, `note`), `restrictChoices`, `legalChoices`.
- Produces: allow-list slugs `stance-masquerade-of-seasons-stance`, `stance-thermal-nimbus`, `stance-twinned-defense` (confirm each key against the action item slug the audit fixture `tests/fixtures/choice-effects-audit.json` lists, as `arcane-cascade` uses the action slug); the review record file that Task 2 extends.

- [ ] **Step 1: Write the failing tests.**
  - In `tests/feat-effect-choices.test.mjs`: each of the three slugs is in `CHOICE_EFFECT_ALLOWLIST`; Masquerade's four values (water, fire, void, cold) all survive `restrictChoices`; Thermal Nimbus keeps cold and fire; Twinned Defense with live-shaped number options `[{value:1},{value:2}]` restricts to `[{value:1}]`.
  - In `tests/stance-choice-review.test.mjs` (ratchet): every allow-list entry whose slug starts with `stance-` has a record row in `tests/fixtures/stance-choice-review.json` (route, allowed values, reason) and every non-off row has an allow-list entry; the Fane's Fourberie row is `off` with its reason and has no allow-list entry; the allow-list's `allowedChoices` equals the row's allowed values.
  - In `tests/stance-requirements-table.test.mjs`: a `twinned-defense` row exists, validates against the closed vocabulary, and its hash equals the pack feat's current `descriptionHash` (use the helper the other rows' tests use).
- [ ] **Step 2: Run** `npx vitest run tests/feat-effect-choices.test.mjs tests/stance-choice-review.test.mjs tests/stance-requirements-table.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add the three entries (`allowDays: false`, `requiresRaging: false`, `endsWithCombat` per how `intensified-element-stance` handles a stance, Twinned Defense with `allowedChoices: Object.freeze([1])`), each `note` citing the pack text (Masquerade: resistance `max(5, floor(level/2))` to the chosen trait; Thermal Nimbus: works through the kinetic aura; Twinned Defense: circumstance AC bonus, 1 is always correct). Add the `data/stance-requirements.json` row for Twinned Defense: `requirement` "wielding two melee weapons, one in each hand", `requires` a single `wieldingWeapon` predicate with `kind: "melee"`, `count: 2`, `hands: 1` (the spec's Requirements read "one in each hand"), `featSlug` and `descriptionHash` of the pack feat in `tests/fixtures/stance-requirements-feats.json`, `reviewer` quoting the pack sentence. Create the fixture `tests/fixtures/stance-choice-review.json` with rows for #3207, #3208, #3209, #3205 (route `allow` or `off` per Task 2's outcome; leave Mantle `pending-task-2` and have the ratchet accept only that value until Task 2) and #3206 (`off`, reason: "the effect has no rules beyond the dagger-or-dart choice and matters only for a creature holding playing cards; for any other NPC the stance would waste an action").
- [ ] **Step 4: Run** the three test files plus `tests/stance-requirements-guard.test.mjs`, `tests/stance-requirements.test.mjs`, `tests/stance-requirement-watch.test.mjs`, `tests/choice-effects-audit-ratchet.test.mjs`. If the audit ratchet fails because three feats moved from hidden to handled, regenerate its fixture with the tool from #3147 (`tools/audit-choice-effects.mjs`, see its header for the flag) and include the diff. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#3207,#3208,#3209): allow-list three reviewed stances` (Refs #3207, #3208, #3209, stay open).

### Task 2: Numeric `self:size` predicate and Assume Earth's Mantle

**Files:**
- Modify: `scripts/feat-effect-choices.mjs` (`testPredicate`, `CHOICE_EFFECT_ALLOWLIST`), `tests/fixtures/stance-choice-review.json`
- Test: `tests/feat-effect-choices.test.mjs`, `tests/stance-choice-review.test.mjs`

**Interfaces:**
- Consumes: `testPredicate(predicate, options: Set<string>)` (existing); the review fixture from Task 1.
- Produces: `testPredicate` accepting `{ "gte"|"gt"|"lte"|"lt": ["self:size", number] }`, comparing against the actor's size rank.

- [ ] **Step 1: Live check, read-only (ops-verifier).** On a tiny, a small, a medium and a large actor, read `actor.getRollOptions()` and report whether a size rank is exposed and in what form (an option such as `self:size:3`, a `self:size` pair, or only `self:size:medium`-style names). The plan's code step follows the answer:
  - a numeric option exists: read it from the Set;
  - only named sizes exist: map the name to its rank in a small table (tiny 0, small 1, medium 2, large 3, huge 4, gargantuan 5) and note the source in the entry;
  - nothing readable: do not add the entry; set Mantle's row `off` with that reason in the fixture and stop this task after the record edit.
  Record the answer in the test file header.
- [ ] **Step 2: Write the failing tests** in `tests/feat-effect-choices.test.mjs`: with the live roll-options shape from Step 1, `testPredicate({ gte: ["self:size", 3] }, opts)` is true for large and false for medium; `gt`, `lte`, `lt` likewise at the boundary; an actor with no readable size throws (so the ChoiceSet is dropped); `{ gte: ["self:level", 3] }` still throws. A `legalChoices` case on Mantle's real ChoiceSet (compendium-shaped from the pack, with the live roll-options Array wrapped in a Set) returns exactly one option for tiny, small or medium, and for large.
- [ ] **Step 3: Run** `npx vitest run tests/feat-effect-choices.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 4: Implement** the comparison branch in `testPredicate` (single-key object whose operator is one of the four and whose first argument is exactly `self:size`; the rank comes from `options` per Step 1; anything else falls through to the existing throw). Add the `stance-assume-earths-mantle` entry (no `allowedChoices`; `note` citing the size options), and set its fixture row to `allow`.
- [ ] **Step 5: Run** `tests/feat-effect-choices.test.mjs`, `tests/stance-choice-review.test.mjs`, `tests/choice-effects-audit-ratchet.test.mjs` (regenerate its fixture as in Task 1 if it moved), then the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3205): size comparison predicate and Assume Earth's Mantle` (Refs #3205, #3206, stay open).

### Gate

World reload needed (Deployment impact). After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, gives an AI creature each of the four stances and confirms the offer appears with the expected options (Twinned Defense only value 1; Mantle one size option; Fane's Fourberie not offered). The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3205, #3206, #3207, #3208, #3209, stay open".

## Self-review

- Spec coverage: Masquerade, Thermal Nimbus, Twinned Defense plus its requirement row (Task 1); Mantle and the predicate gated on the live check (Task 2); Fane's Fourberie off with its reason (Task 1 record); reviewed record and ratchet (Tasks 1-2).
- Spec ambiguity resolved: the Twinned Defense row uses `wieldingWeapon` with `kind: "melee"`, `count: 2`, `hands: 1`; if the validator rejects that combination, the worker uses the nearest vocabulary form and says so in the PR.
- Types: the fixture row shape is defined in Task 1 and only its Mantle row changes in Task 2.
