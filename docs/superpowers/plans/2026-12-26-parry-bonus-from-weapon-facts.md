# Parry Bonus from Weapon Facts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extravagant Parry, Twin Parry and both Twinned Defenses choose the +2 vs +1 circumstance AC bonus from the live wielded weapons and hands instead of being pinned to +1.

**Architecture:** A new pure leaf `scripts/parry-bonus.mjs` (`parryBonusFor(actor, feat)` returns 2 or 1). An allow-list entry in `CHOICE_EFFECT_ALLOWLIST` (`scripts/feat-effect-choices.mjs`: `twinned-defense-fighter` :111, `twinned-defense-swashbuckler` :118, `extravagant-parry` :148, `twin-parry` :165) gains `parryChoice` metadata; `restrictChoices` (:261) resolves it at offer time to exactly one allowed value in the pack's own shape. The static `allowedChoices` stays as the fallback so an unreadable actor still gets +1.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-parry-bonus-from-weapon-facts-design.md` (Refs #3320, #3209, #3210, #3211, #3212).

**Depends on:** nothing unmerged.

## Global Constraints

- **Texts (pf2e 8.7.2):** Extravagant Parry (swashbuckler 1): "+1 circumstance bonus to AC until the start of your next turn, or a +2 circumstance bonus if you have a free hand or are wielding a weapon with the parry trait. You lose this circumstance bonus if you no longer meet this feat's requirement" (wielding one or more one-handed weapons). Twin Parry (shared class feat 4) and Twinned Defense (fighter, swashbuckler): "+1 circumstance bonus to AC until the start of your next turn, or +2 if either weapon has the parry trait", while wielding two melee weapons, one in each hand. Dueling Parry is unchanged (its own `AdjustModifier` rules set +2 from a free hand); the ratchet record notes it was reviewed here.
- **Rule:** Extravagant Parry: 2 when the actor has a free hand (the hands-held count the `handFree` predicate uses, `combat-leaves-3.mjs:1074`, `equipped.handsHeld`) or any wielded weapon carries `parry`; else 1. Twin Parry and both Twinned Defenses: 2 when either wielded weapon carries `parry`; else 1.
- **Value shapes (pack):** Extravagant Parry and Twinned Defense: number `1` (no) / `2` (yes); Twin Parry: `"no"` / `"yes"`. Each maps to its own shape.
- **Facts are live:** wielded weapons from `wieldedWeapons(actor)` (`scripts/firearm-state.mjs:102`) and their traits (a Set on the derived item, an Array in `system.traits.value`; read both, Task 1), never the compendium. An unreadable actor gives 1.
- **Choice made once** at effect creation (the specifier's call, flagged for the owner): a mid-round grip change is a named limit; the system already enforces losing the bonus when the requirement is no longer met.
- **Naming:** the spec writes `choiceFrom: "parryBonus"`; the codebase precedent is `choicesFrom: "lastSpellCast"` (`restrictChoices`, :262). Use `choicesFrom: "parryBonus"` beside it; the worker notes it in the PR.
- **Ratchet:** the four rows (`tests/fixtures/stance-choice-review.json` ~23, ~75, ~102; `allowedValues` become the computed route; the test constants in `tests/stance-choice-review.test.mjs`) and any `feat-effect-choices` allow-list test updated.
- `dungeon-combat.mjs` not edited. Agents never bump `module.json`. Architecture impact: new leaf, refresh `docs/architecture.md` (`update-architecture-docs`). Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| wielded weapon traits | derived item `traits` Set; stored `system.traits.value` Array | Task 1 |
| hands | `equipped.handsHeld` per held item (`handFree`) | combat-leaves-3.mjs:1074 |
| choice values | numbers `1`/`2` (Extravagant Parry, Twinned Defense), strings `"no"`/`"yes"` (Twin Parry) | feat-effect-choices.mjs comments |

## Review Focus

- Extravagant Parry: free hand gives 2; a parry weapon with a full grip gives 2; a non-parry weapon with both hands full gives 1.
- Twin Parry and both Twinned Defenses: two non-parry weapons give 1, either parry gives 2, each in its own value shape.
- An unreadable actor (no items, missing getters) gives 1 without throwing; a Set and an Array of traits both read.
- Dueling Parry is unchanged.

## File Structure

- Create `scripts/parry-bonus.mjs`, `tests/parry-bonus.test.mjs`.
- Modify `scripts/feat-effect-choices.mjs` (four entries and `restrictChoices`, with the actor passed through `ctx`), the ratchet fixture and constants, `docs/architecture.md`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read live which shape `traits` has on a wielded weapon (a read-only live query), confirm the hands-held count for a one-handed weapon plus an empty hand and for a two-weapon grip, and find how `restrictChoices` callers can pass the actor in `ctx` (`grep -n "restrictChoices" scripts/*.mjs`).

### Task 2: The leaf and the offer-time choice

**Files:** create the leaf and test; modify the files above.

**Interfaces:**
- Produces: `parryBonusFor(actor, feat: "extravagant-parry" | "twin-parry" | "twinned-defense"): 1 | 2`; `choicesFrom: "parryBonus"` handled in `restrictChoices` (`ctx.actor`) returning the one option whose value maps from the bonus.

- [ ] **Step 1: Write the failing tests** (live characters with real weapon items, one with the parry trait, one without, held in one or both hands): the Extravagant Parry, Twin Parry and Twinned Defense cases above, each mapped to the right value shape; an unreadable actor gives 1 and the static fallback applies; the ratchet rows' `allowedValues` become the computed route; Dueling Parry unchanged.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/parry-bonus.test.mjs tests/stance-choice-review.test.mjs` (plus `grep -ln "restrictChoices\|CHOICE_EFFECT_ALLOWLIST" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the leaf, the `choicesFrom: "parryBonus"` branch in `restrictChoices` (falling back to `allowedChoices` when the actor is unreadable), the four entry updates and the fixture and constant updates.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf, importer, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch swashbuckler with a free hand gets Extravagant Parry +2; with two non-parry weapons held, +1; a scratch fighter with a parry weapon and Twinned Defense gets +2.
- [ ] **Step 7: Commit** `git commit -m "feat(#3320): choose the parry bonus from the wielded weapons"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the leaf and rule (Task 2); the choice resolution and fallback (Task 2); live weapon facts (Task 1 shape, Task 2); Dueling Parry unchanged and noted (Task 2); the five spec tests (Task 2).
- Found beyond the spec: the codebase already has `choicesFrom` (`lastSpellCast`) in `restrictChoices`, so the new key follows it (spec wrote `choiceFrom`); `restrictChoices` receives only `ctx` with spell types today, so the actor must be passed through (Task 1 finds the callers); shares the ratchet fixture with #3315-#3319.
- Left to code reads at implementation: Task 1's traits shape and `ctx` callers.
- Types: `parryBonusFor`, `choicesFrom: "parryBonus"` named the same in every task.
