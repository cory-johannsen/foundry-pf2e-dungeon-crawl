# Has-Effect Requirement Predicate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A reviewed `{ type: "hasEffect", effectSlug }` requirement predicate (seeded with `enter-spirit-trance`) so Invoke Defense and Invoke Movement leave the `off` list and are offered only while the actor carries the Enter Spirit Trance effect.

**Architecture:** `parseCharacterClause` (`scripts/marked-target-requirements.mjs`) gains a closed pattern "you're / you are under the effects of <Name>" that maps a name on a short reviewed list to the predicate (any other name still makes the requirement `null`, so the feat is not offered). The predicate is a sheet predicate: evaluated in `scripts/combat-leaves-3.mjs` beside `nimbusActive` (~1090) and added to `SHEET_REQUIREMENT_TYPES` (`scripts/feat-action-shapes.mjs:286`).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-has-effect-requirement-design.md` (Refs #3315, #3210, #3211, #3212, #3124; follows `2026-12-20-action-feat-choice-allowlists-design.md`).

**Depends on:** nothing unmerged.

## Global Constraints

- **Texts (pf2e 8.7.2):** Invoke Defense and Invoke Movement both read "Requirements: You're under the effects of Enter Spirit Trance." The effect is `feat-effects/effect-enter-spirit-trance`.
- **Predicate:** `{ type: "hasEffect", effectSlug }`, parsed only from "you're / you are under the effects of <Name>" (straight or curly apostrophe, trailing period tolerated by the existing text clean-up). Name to slug through the reviewed list only, seeded with `enter-spirit-trance`; an unlisted name returns `null`.
- **Evaluation:** true when `actor.itemTypes.effect` has an item whose `system.slug` equals `effectSlug`. Closed-world: no actor, or no such effect, is false.
- **Rows:** Invoke Defense (bludgeoning, piercing, slashing) and Invoke Movement (burrow, climb, fly, swim) leave `off`; their ratchet rows in `tests/fixtures/stance-choice-review.json` (~183, ~192; `trackers [3210,3211,3212]`) and the `OFF_ACTION_FEATS`/`OFF_REASONS`/`TRANCE` lists in `tests/stance-choice-review.test.mjs:18-30` and the allowed list (:17) are updated together. Allow-lists come from the feat texts; the speed value (half Speed) is the system's own rule element, the module only gates the offer (the specifier's call, flagged for the owner).
- **Left out:** modelling Enter Spirit Trance itself as an offered action (an effect item a player or GM applies); the reporter is asked whether to file it, only when the dispatcher says.
- Architecture impact: none. Deployment impact: world reload (module code under `scripts/`). Agents never bump `module.json`.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| effect item | an item of `type: "effect"` in `actor.itemTypes.effect`; slug is `system.slug` and derives from the name when the pack file has none | Task 1 |
| requirement text | the Requirements block as HTML, rendered plain by `renderPlain` | marked-target-requirements.mjs:112 |
| sheet predicate | `{ type }` evaluated by a `case` in the combat-leaves-3 switch with `(actor, predicate, ctx)` | combat-leaves-3.mjs:1090 |

## Review Focus

- A character with a real effect item (and one without), through the parser and the evaluator: holds with the effect, false without; false with no actor.
- An unlisted effect name (made-up, e.g. "Sample Trance") returns `null` from `parseFeatRequirements`; a near miss ("under the effect of") also returns `null`.
- Both feats are offered under the effect and not otherwise; the ratchet fails when the allow-list and the record disagree.
- Existing predicates (`nimbusActive`, warshard) parse and evaluate unchanged.

## File Structure

- Modify `scripts/marked-target-requirements.mjs`, `scripts/combat-leaves-3.mjs`, `scripts/feat-action-shapes.mjs`, `tests/fixtures/stance-choice-review.json`, `tests/stance-choice-review.test.mjs`, the existing requirement and feat-shape tests.
- Create `tests/has-effect-requirement.test.mjs`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Confirm Enter Spirit Trance's live effect slug (the pack file has no `system.slug`, so it derives from the name: `enter-spirit-trance`) with a read-only live or pf2e-source check, and that both feats' ChoiceSets are readable by the allow-list; find every place that lists feat requirement predicate types besides `SHEET_REQUIREMENT_TYPES` (`grep -rn "nimbusActive" scripts tests`) so the new type joins each.

### Task 2: The predicate, the rows and the ratchet

**Files:** modify the files above; create the test.

**Interfaces:**
- Produces: predicate `{ type: "hasEffect", effectSlug: string }`; `REVIEWED_EFFECT_NAMES` (name to slug map, in `marked-target-requirements.mjs`, seeded `{ "enter spirit trance": "enter-spirit-trance" }`, matched case-insensitively).

- [ ] **Step 1: Write the failing tests** (`tests/has-effect-requirement.test.mjs`): the Invoke Defense requirement HTML parses to `[{ type: "hasEffect", effectSlug: "enter-spirit-trance" }]`; an unlisted name returns `null`; a live-shaped actor (`itemTypes.effect` holding a real effect item with `system.slug`) satisfies it and one without does not, and `null` actor is false; both feats are offered with the effect and not without (through the feat-shape path of `feat-action-shapes.mjs:407`); `tests/stance-choice-review.test.mjs` expects both rows `allow` with their allow-lists and the fixture matches.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/has-effect-requirement.test.mjs tests/stance-choice-review.test.mjs` (add the existing requirement and shape tests: `grep -ln "parseFeatRequirements\|SHEET_REQUIREMENT_TYPES" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the clause pattern in `parseCharacterClause`, the `hasEffect` case in `combat-leaves-3.mjs`, the `SHEET_REQUIREMENT_TYPES` entry, the two fixture rows (`route: "allow"`, `allowedValues` from the feat texts, reasons updated) and the test constants.
- [ ] **Step 4: Run to verify pass:** the same files, the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), and the source-pin tests only if `dungeon-combat.mjs` is touched (it should not be). Expected: PASS.
- [ ] **Step 5: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch character with Invoke Defense and Invoke Movement is offered neither before, and both after the Enter Spirit Trance effect is applied; remove the effect and they are refused again.
- [ ] **Step 6: Commit** `git commit -m "feat(#3315): hasEffect requirement predicate; Invoke Defense and Invoke Movement offered"`.

## Gate

- Targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture impact: none.
- Live check (Step 5); the ticket goes to `verification`.

## Self-review

- Spec coverage: predicate and parse (Task 2); evaluation and closed world (Task 2); the rows and ratchet (Task 2); reviewed names (Task 2); Task 1's slug and ChoiceSet check; the five spec tests (Task 2).
- Found beyond the spec: the allow-list tests have three constants to change together (`ALLOWED_ACTION_FEATS`, `OFF_ACTION_FEATS`, `OFF_REASONS` / `TRANCE`) plus the fixture; a predicate type must also be in `SHEET_REQUIREMENT_TYPES` or the feat shape drops it.
- Left to code reads at implementation: Task 1's slug check and any other predicate list.
- Types: `hasEffect`, `effectSlug`, `REVIEWED_EFFECT_NAMES` named the same in every task.
