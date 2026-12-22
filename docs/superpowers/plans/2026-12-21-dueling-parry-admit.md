# Admit Dueling Parry to the Feat-Effect Allow-List Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dueling Parry becomes an admitted AI feat effect: the shared `Effect: Parry` on its "no" choice, with the feat's own two `AdjustModifier` rules lifting the +1 to +2 while a hand is free and to 0 when none is, which is the printed text.

**Architecture:** One allow-list entry in `scripts/feat-effect-choices.mjs` (`allowedChoices: ["no"]`, like `twin-parry`), the review record and three tests moved from "off" to "allow". A read-only live check comes first and decides between the entry as specified and the fallback (a module-owned +2 effect).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-dueling-parry-admit-design.md` (Refs #3331, #3211, #3213).

**Depends on:** nothing unmerged.

## Global Constraints

- A +1 under-grant is never shipped (spec Design 3): if the live check shows +1, the fallback entry replaces the plain one in the same PR.
- The pf2e pack data is read-only and unedited; no copy of `feat-effects/effect-dueling-parry` (a fixed +2 with no slug, which loses the hands-free end) is used as is.
- NPC versions (Dueling Dance, Aldori Parry) are reviewed own-state rows (#1686) and are untouched.
- Agents never bump `module.json`. Architecture impact none. Deployment impact world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| feat rules | `feat.system.rules`: two `AdjustModifier`, selector `ac`, slug `parry-bonus`: `mode "upgrade"`, `value 2`, predicate `[{ gte: ["hands-free", 1] }]`; and `mode "override"`, `value 0`, predicate `["hands-free:0"]` | identical (feats/class/fighter/level-2/dueling-parry.json) | pack read; pf2e emits `hands-free:N` itself (pf2e.mjs:36937) |
| feat self effect | `system.selfEffect = { name: "Effect: Parry", uuid: "Compendium.pf2e.equipment-effects.Item.Effect: Parry" }` | same | `tests/feat-effect-choices.test.mjs:317` |
| shared effect | `Effect: Parry`: base `FlatModifier` +1 circumstance AC, slug `parry-bonus`, behind a `weapon-parry` yes/no `ChoiceSet`; 1 round, expiring at turn start | same | pack read |
| choice value | the string `"no"` | string | `ACTION_FEATS` in feat-effect-choices.test.mjs |

## Review Focus

- A fighter holding both Twin Parry and Dueling Parry: both feats link the same `Effect: Parry`; only one effect copy may exist (the existing dedupe by effect uuid), not two stacked.
- Hands: one-handed weapon plus a free hand reads +2; a weapon in each hand reads 0 (the override), so the AI does not claim a bonus the requirements forbid.
- The `"yes"` choice must stay unreachable (`allowedChoices: ["no"]`): "yes" would be the parry-weapon +2 and is never offered.
- The record and the allow-list must agree: the ratchet tests fail if the entry exists without the "allow" row or the reverse.
- `choice-granted-item-effects-coverage` is a ratchet on the reachable set: `dueling-parry` must be added there as supported, never silently reachable.

## File Structure

- Modify `scripts/feat-effect-choices.mjs` (new entry after `twin-parry`, line ~164; edit its comment at 161-163).
- Modify `tests/fixtures/stance-choice-review.json` (the Dueling Parry row).
- Modify `tests/stance-choice-review.test.mjs`, `tests/feat-effect-choices.test.mjs`, `tests/choice-granted-item-effects-coverage.test.mjs`.

---

### Task 1: Read-only live check of the feat's upgrade (ops-verifier)

**Files:** none (a comment on #3331 records the result).

- [ ] **Step 1: Read-only, no scope needed** (nothing is written): on a live fighter with the Dueling Parry feat and `Effect: Parry` on the "no" choice (a synthetic unlinked NPC in the zz scratch scope may carry both, with `noRewards` and `holdAi`), read `actor.getStatistic("ac")` modifiers: the `parry-bonus` modifier value with a one-handed weapon and a free hand (expect 2), and with a weapon in each hand (expect 0 or absent). Also confirm `hands-free:N` is in `getRollOptions("all")`.
- [ ] **Step 2: Comment the result on #3331** and choose the branch: **2 / 0** means Task 2 as written; **1 / 0 (the upgrade does not apply to the shared effect's modifier)** means Task 2's fallback.

### Task 2: Admit `dueling-parry`

**Files:**
- Modify: `scripts/feat-effect-choices.mjs`
- Modify: `tests/fixtures/stance-choice-review.json`
- Test: `tests/stance-choice-review.test.mjs`, `tests/feat-effect-choices.test.mjs`, `tests/choice-granted-item-effects-coverage.test.mjs`

**Interfaces:**
- Produces: `CHOICE_EFFECT_ALLOWLIST["dueling-parry"] = { allowDays: false, requiresRaging: false, endsWithCombat: false, allowedChoices: ["no"], note }`.

- [ ] **Step 1: Update the tests first (they fail until the entry exists).**
  - `stance-choice-review.test.mjs`: remove `"dueling-parry"` from `OFF_ACTION_FEATS` (12 becomes 11: change the test title "the 12 action feats" to 11) and from `OFF_REASONS`; add it to `ALLOWED_ACTION_FEATS` and change "the nine reviewed ones" to ten; add `expect(vals["dueling-parry"]).toEqual(["no"])`.
  - `feat-effect-choices.test.mjs`: add `"dueling-parry": { pack: "equipment-effects", effect: "effect-parry", values: ["no", "yes"], allowed: ["no"], opts: ["weapon-parry"] }` to `ACTION_FEATS`; replace the line-280 assertion with `expect(restrictChoices([{ value: "no" }, { value: "yes" }], CHOICE_EFFECT_ALLOWLIST["dueling-parry"])).toEqual([{ value: "no" }])`; update the comment at 245-248 (Dueling Parry is admitted, with the feat's own AdjustModifier upgrade); add a live-shaped rule test: the feat's `system.rules` (read from the pack file) hold exactly the two `AdjustModifier` rules above, slug `parry-bonus`, selector `ac`.
  - `choice-granted-item-effects-coverage.test.mjs`: add `"dueling-parry": { effect: "Effect: Parry", status: "supported" }` and drop "Dueling Parry is held out" from the comment on line ~34.

- [ ] **Step 2: Run to verify failure**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/stance-choice-review.test.mjs tests/feat-effect-choices.test.mjs tests/choice-granted-item-effects-coverage.test.mjs`
Expected: FAIL (the entry and row are not there yet).

- [ ] **Step 3: Implement.** In `feat-effect-choices.mjs`, add the entry after `twin-parry` with `allowDays: false, requiresRaging: false, endsWithCombat: false, allowedChoices: Object.freeze(["no"])` and `note: "+2 circumstance bonus to AC until the start of your next turn while you wield a single one-handed melee weapon and nothing else in your hands (the shared Effect: Parry's +1 is raised to +2 by the feat's own AdjustModifier, and to 0 with no hand free)"`; rewrite the comment at 161-163 so it no longer says Dueling Parry is not listed. In `stance-choice-review.json` change the Dueling Parry row to `"route": "allow"`, `"allowedValues": ["no"]`, and a reason in the Twin Parry row's style citing the text. **Fallback only if Task 1 reported +1:** do not admit the plain entry; instead build a module-owned copy of `effect-dueling-parry` with slug `parry-bonus`, base +2 and the `hands-free:0` override, linked by the same entry; state this in the PR body and recheck with the ops-verifier.

- [ ] **Step 4: Run to verify pass**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/stance-choice-review.test.mjs tests/feat-effect-choices.test.mjs tests/choice-granted-item-effects-coverage.test.mjs tests/hash-pins-match-pf2e.test.mjs tests/scripts-parse.test.mjs`
Expected: PASS. Then the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through the shared lock.

- [ ] **Step 5: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`).** Offer the feat to a scratch fighter through the AI path: the effect is created on the "no" choice and AC shows +2 with a hand free.

- [ ] **Step 6: Commit**

```bash
git add scripts/feat-effect-choices.mjs tests/fixtures/stance-choice-review.json tests/stance-choice-review.test.mjs tests/feat-effect-choices.test.mjs tests/choice-granted-item-effects-coverage.test.mjs
git commit -m "feat(#3331): admit Dueling Parry to the feat-effect allow-list"
```

## Gate

- Targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture impact: none (no import change).
- Task 1's live result is on #3331 before Task 2 starts; the ops-verifier check (Task 2 Step 5) before close; the ticket goes to `verification`.

## Self-review

- Spec coverage: admit with `["no"]` and a note (Task 2 Step 3); review row from off to the "no" route, 12 to 11 (Step 1); first task a read-only live check (Task 1); fallback if +1 (Step 3); NPC versions untouched (Global Constraints); tests as listed.
- Placed beyond the spec: `choice-granted-item-effects-coverage.test.mjs` and `feat-effect-choices.test.mjs` hold their own held-out assertions for Dueling Parry; both must change with the entry or CI fails.
- Types: the entry shape matches `twin-parry` exactly.
