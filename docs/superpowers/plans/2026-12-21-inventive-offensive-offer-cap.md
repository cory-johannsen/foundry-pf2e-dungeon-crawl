# Inventive Offensive: Keeping the AI's Offer Under the Cap Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Inventive Offensive offers the AI at most `CHOICE_ENTRIES_PER_FEAT_CAP` (8) weapon-and-trait entries for any held weapons and any skill rank, instead of nothing once the combinations exceed the cap.

**Architecture:** Two new reviewed fields on the `inventive-offensive` allow-list row in `scripts/feat-effect-choices.mjs`: `weaponPick: "primary"` (the weapon set collapses to the held melee weapon with the highest average Strike damage) and `traitPreference` (a fixed order that ranks rank-4 pairs and keeps the top 8). `allowedChoices` (object form per flag) drops `nonlethal`. The cap and the over-cap debug line stay for every other feat.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-inventive-offensive-offer-cap-design.md` (Refs #3611, #3360, #3364, #3334).

**Depends on:** nothing blocking: #3360's code (PR #3608, `inventive-offensive.mjs`, `dropWeaponTraits`, the `item:hands-held` atom) is merged.

## Global Constraints

- **Text (8.7.2; read from the pack, not memory):** add "one of the following weapon traits to a melee weapon you wield: deadly d6, disarm, nonlethal, shove, trip, versatile B, versatile P, or versatile S. You cannot add a trait that the weapon already has." At legendary Crafting two traits; only one weapon modified at a time. The pack effect has three ChoiceSets (weapon, first trait, second trait for rank 4). The trait values are the pack's own (the implementer reads the exact `value` strings from the effect JSON; the spec's `deadly-d6`, `versatile-b` etc. are confirmed against them).
- **One weapon (`weaponPick: "primary"`):** the weapon dimension collapses to the primary held melee weapon: highest average Strike damage among the held melee weapons the weapon ChoiceSet already offers (ties go to the first held weapon, in the actor's item order). The rank/the effect allows one modified weapon, so a second has no value. This is an AI-offer narrowing only; a player's own choice is untouched.
- **Traits (`allowedChoices`, object form keyed by the trait flags):** `deadly-d6`, `disarm`, `shove`, `trip`, `versatile-b`, `versatile-p`, `versatile-s`. **`nonlethal` is dropped from the offer** (a specifier call). The weapon's own traits still filter the list (`dropWeaponTraits`, #3360's family rule): a weapon with `trip` loses `trip`, a deadly die loses `deadly-d6`, a versatile trait loses its entry.
- **Rank 4 (`traitPreference`):** `["deadly-d6", "trip", "disarm", "shove", "versatile-b", "versatile-p", "versatile-s"]`. Pairs are unordered and unique, ranked by the sum of their positions in this list (lower first; ties by the first element's position, then the second's), and the first `CHOICE_ENTRIES_PER_FEAT_CAP` are offered, so a legendary-Crafting actor always gets 8 entries, not zero. A pair of one trait with itself is never offered.
- **The cap stays 8, no paging.** The debug line for an over-cap feat stays; a feat over the cap with no `weaponPick` still offers nothing (existing behaviour).
- **Review record:** the row in `tests/fixtures/stance-choice-review.json` records `weaponPick` and `traitPreference`; `tests/stance-choice-review.test.mjs`'s ratchet keeps them in step with the allow-list.
- `dungeon-combat.mjs` is not touched; the offer builder is `combat-leaves-2.mjs` (~955-985), the choice machinery `feat-effect-choices.mjs`. Source-pin tests that `readFileSync` either file run after the edit. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| held weapon | a `weapon` item; `item.getRollOptions("item")` returns a Set/Array including `item:melee` and `item:hands-held:<n>` (only when held) | pack weapon item (no hands-held option) | feat-effect-choices.mjs `handsHeldReader`; spec |
| weapon ChoiceSet options | `{ value: <item id>, label }` from the `ownedItems` branch of `legalChoices` (feat-effect-choices.mjs:453-) | the pack effect's `choices: { ownedItems: true, types: ["weapon"], predicate }` | read |
| weapon traits | `item.system.traits.value` an **Array** (`deadly-d6`, `versatile-p`, ...); `traitFamily` maps a value to its family | same | feat-effect-choices.mjs:442 |
| Strike damage | a weapon's `system.damage` (`dice`, `die`, `modifier`) or its derived strike damage; an average comes from a dice formula (`averageDamage`, `npc-timed-self-state.mjs:393`, an NPC `melee` item's `system.damageRolls`) | compendium `weapon` damage object | the implementer reads the live shape of an NPC `melee` item and a character `weapon` before choosing the helper |

## Review Focus

- Two held weapons offer only the primary one's traits; a tie goes to the first held weapon; a weapon not held (hands-held 0) is not a candidate.
- A single weapon offers seven or fewer traits and never `nonlethal`.
- A weapon with a deadly die already has `deadly-d6` removed by family; a weapon with `trip` has `trip` removed, and so on.
- Rank 4 offers exactly 8 pairs in preference order with no duplicate pair and no self-pair; with fewer than 8 legal pairs it offers all of them.
- A feat over the cap with no `weaponPick` still offers nothing; an actor with no held melee weapon offers nothing.
- The review fixture and the allow-list agree (ratchet test passes).

## File Structure

- Modify `scripts/feat-effect-choices.mjs` (the row, `restrictChoices`/`choiceCombinations`, the pair ranking), `scripts/combat-leaves-2.mjs` (pass the actor to the narrowing; the cap check runs after it), `tests/fixtures/stance-choice-review.json`, `tests/feat-effect-choices.test.mjs`, `tests/inventive-offensive.test.mjs`, `tests/stance-choice-review.test.mjs`.

---

### Task 1: The narrowing

**Files:** Modify `scripts/feat-effect-choices.mjs`, `scripts/combat-leaves-2.mjs`, `tests/fixtures/stance-choice-review.json`; Test `tests/feat-effect-choices.test.mjs`, `tests/stance-choice-review.test.mjs`, `tests/inventive-offensive.test.mjs`.

**Interfaces:**
- Produces: row fields `weaponPick: "primary"` and `traitPreference: string[]` (the frozen list above) on `CHOICE_EFFECT_ALLOWLIST["inventive-offensive"]`, plus `allowedChoices` as an object keyed by the two trait flags (read the flags from the pack effect's ChoiceSet `flag` fields) listing the seven traits; `primaryWeaponId(actor, options): string | null` (the held melee weapon id among `options` with the highest average damage); `rankPairs(options, preference, limit): Array<[a, b]>` (the unordered unique pairs ranked as above, at most `limit`).
- `choiceCombinations` (feat-effect-choices.mjs:605) applies `weaponPick` to the weapon set (the first set, the `ownedItems` one) before walking, and, for a config with `traitPreference`, replaces the cartesian walk of the two trait sets with `rankPairs` over the first trait set's refined options, then the `refine` callback (`dropWeaponTraits`) still filters each pair. The count the caller compares to the cap is therefore at most 8 for this feat.

- [ ] **Step 1: Write the failing tests** (live-shaped weapons: items with `getRollOptions("item")` returning `item:melee` and `item:hands-held:1`, `system.traits.value` Arrays, and the real pack effect's ChoiceSets as the fixture; plus a compendium-shaped weapon): two held weapons give only the primary (highest average damage) weapon's traits and a tie goes to the first; a single weapon gives at most 7 entries and never `nonlethal`; a weapon with a `deadly-d6` trait has it removed and one with `trip` has it removed; rank 4 (three sets) returns exactly 8 pairs in preference order, no duplicate and no self-pair, `deadly-d6` + `trip` first; with a weapon whose traits leave fewer than 8 legal pairs, all of them are offered; a feat over the cap with no `weaponPick` still returns nothing; no held melee weapon returns nothing; the review fixture's row equals the allow-list's fields.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/feat-effect-choices.test.mjs tests/inventive-offensive.test.mjs tests/stance-choice-review.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the two row fields, `primaryWeaponId` (export or reuse the existing average-damage helper: `averageDamage` is exported from `npc-timed-self-state.mjs`, and `itemAverageDamage` there is file-private; export it or add a small shared helper rather than duplicating), `rankPairs`, and the `choiceCombinations` changes; pass the actor through the `refine`/ctx path the existing code already uses (`legalChoices(..., picks)` already receives the actor). Update the `stance-choice-review.json` row and its reason text.
- [ ] **Step 4: Run to verify pass:** the three files plus `tests/choice-effect-code-groups.test.mjs`, `tests/choice-granted-item-effects-coverage.test.mjs`, every source-pin test that reads `feat-effect-choices.mjs` or `combat-leaves-2.mjs` (`grep -ln "feat-effect-choices.mjs\|combat-leaves-2.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3611): keep Inventive Offensive's offer under the cap"`.

### Task 2: Docs and the live check

**Files:** Modify `docs/architecture.md` only if imports changed.

- [ ] **Step 1:** run `update-architecture-docs`; the spec says no new module, so expect no change unless the helper export adds an import (`feat-effect-choices.mjs` importing `npc-timed-self-state.mjs`: run the cycle check `tests/combat-module-cycles.test.mjs` and, if it would cycle, put the average-damage helper in a small leaf).
- [ ] **Step 2: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch NPC with two held melee weapons and the feat: the offer lists only the primary weapon's traits, none `nonlethal`; a scratch character-shaped actor at legendary Crafting gets exactly 8 pairs.
- [ ] **Step 3: Commit** (only if docs changed) `git commit -m "docs(#3611): architecture note"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR if imports changed.
- Live check (Task 2 Step 2); the ticket goes to `verification`.

## Self-review

- Spec coverage: `weaponPick` primary weapon (Task 1); static trait narrowing and `nonlethal` dropped (Task 1); the family filter kept (Task 1); the rank-4 preference-ranked pairs capped at 8 (Task 1); the cap stays 8 (constraint, test); the review record and ratchet (Task 1); the five spec tests (Task 1).
- Left to code reads at implementation: the exact trait flags and values from the pack effect, the live shape of a weapon's Strike damage for the average, and whether exporting `itemAverageDamage` makes an import cycle.
- Types: `weaponPick`, `traitPreference`, `primaryWeaponId`, `rankPairs`, `allowedChoices` are named the same in every task.
