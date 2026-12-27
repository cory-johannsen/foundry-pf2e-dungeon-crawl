# Unresolvable-ChoiceSet Feats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Five feats whose one ChoiceSet the module could not resolve (Inspiring Recitation, Memory of Skill, Psi Strikes, Herald's Weapon, Apparition's Enhancement) get reviewed allow-list entries and ratchet rows, with a new `requiresLastActionCast` gate.

**Architecture:** Entries in `CHOICE_EFFECT_ALLOWLIST` (`scripts/feat-effect-choices.mjs`), using the #3359 resolution already merged (`legalChoices` resolves `config: "skills"` and `{attacks: true}` with `skill:{choice|value}:rank` substitution). The one-Strike choices use `weaponPick: "primary"` (the Inventive Offensive precedent, `feat-effect-choices.mjs:243`/:646). `requiresLastActionCast` follows `requiresLastActionDivineCast` (flag doc :43, offer filter `agent-candidates.mjs:1469`, pass-through `combat-leaves-2.mjs:1007`).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-unresolvable-choice-set-feats-design.md` (Refs #3335, #3214, #3359, #3360, #3611).

**Depends on:** nothing unmerged (#3359 is merged).

## Global Constraints

- **Inspiring Recitation** (Lion Blade, 1 action, once per hour): "+1 status bonus to one skill of your choice until the beginning of your next turn. You can Sustain this effect for up to 1 minute. Expert in Performance +2, master +3, legendary +4." Choice: the skills the module's AI actually rolls in combat (Task 1 derives the set from the agent candidates' skill actions; the specifier's call, flagged for the owner); requires Performance trained or better; Sustaining not modelled (the bonus lasts one round: named limit).
- **Memory of Skill** (samsaran 9, once per day): "Choose one skill. You temporarily increase your proficiency rank with that skill by one step for 1 minute... can't increase a skill's proficiency rank beyond master." The pack's predicate keeps the choice at rank 2 or lower. Choice: the same combat-skill set, narrowed by that predicate; the AI picks the legal skill with the highest modifier gain; lasts 1 minute, ends with the combat (`endsWithCombat`). NOTE: a `memory-of-skill` row with `group: "npc-skill-rank"` (#3348) already exists in the ratchet (route `off`, NPC reader); the character row is a separate row, and the test's group filters must keep both.
- **Psi Strikes** (psychic 4, free, once per turn): "Requirements: Your most recent action was to Cast a Spell or to Unleash your Psyche. One weapon you're wielding or one of your unarmed attacks deals an extra 1d6 force damage until the end of the current turn (until your psyche subsides if Unleashed)." Built for the Cast a Spell case; choice: the primary Strike; gated by new `requiresLastActionCast`; mindshift's mental damage is the system's own predicate. Unleash Psyche is not an AI action today: that half and its duration are named limits.
- **Herald's Weapon** (Mortal Herald, 1 action, once per hour): "Choose a weapon you are currently wielding or an unarmed attack, wreathed in spiritual energy for 1 minute: it deals spirit damage instead of its regular damage, gains the sanctified trait and deals an additional 2d4 spirit damage." Choice: the primary Strike; 1 minute, ends with the combat; sanctified holy/unholy is the system's predicate on the deity.
- **Apparition's Enhancement** (animist 4, free, once per turn): "Requirements: Your most recent action was to cast a non-cantrip spell. Until the end of your turn, one wielded weapon or unarmed attack you have deals an extra 1d6 spirit damage and gains the divine trait." Choice: the primary Strike; gated by `requiresLastActionCast` with `nonCantrip: true`.
- **`requiresLastActionCast`:** offered only when the turn's most recent action WAS a spell cast (`turnState.lastAction`, a new boolean the cast path stamps, as `divineSlotCast` is stamped; Task 1 finds the stamping site); with `nonCantrip: true` a cantrip does not qualify (the stamp carries the cantrip fact).
- **Live-shape check (Task 1 settles, fixtures carry both shapes):** the #3214 spec says an `attacks` choice's value is an item id, but Psi Strikes' and Apparition's Enhancement's damage selectors read `{weapon}-damage` and Herald's Weapon's trait predicate reads `item:slug:{weapon}`, which match only if the system stores the SLUG as the value. Unverified live: read it from a real actor and, if the value is the slug, make `legalChoices`' attacks resolution (and the primary pick) return the slug.
- **Left out:** Sustaining Inspiring Recitation; Unleash Psyche. "Primary Strike" = the held weapon or unarmed attack with the highest average Strike damage (#3611 precedent; the specifier's call).
- `dungeon-combat.mjs` is frozen (#2388): the cast-stamp is in a leaf or existing combat-leaves file; a one-line call there only if unavoidable (source-pin tests after). Agents never bump `module.json`. Architecture impact: none expected. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| attacks choice value | the system's stored ChoiceSet value (slug vs item id) | Task 1, real actor |
| skills | `actor.skills[slug].rank` (0-4) and modifier | Task 1 |
| last action | `turnState.lastAction` record with `divineSlotCast` today | agent-candidates.mjs:1469 |
| primary Strike | held weapon or unarmed attack, highest average damage (`weaponAverageDamage`, :693; `primaryWeaponId`, :701) | feat-effect-choices.mjs |

## Review Focus

- Each feat offers only its legal picks (skills by rank, one Strike); Memory of Skill refuses a master skill; Inspiring Recitation refuses an untrained Performance.
- `requiresLastActionCast` admits Psi Strikes and Apparition's Enhancement only straight after a cast and refuses a cantrip for Apparition's; a Strike or move in between clears it.
- The attack choice value is the live shape (slug or id) and the effect's selectors match.
- The existing NPC `memory-of-skill` row stays `off`.

## File Structure

- Modify `scripts/feat-effect-choices.mjs` (five entries, the flag doc), `scripts/agent-candidates.mjs` (the offer filter), `scripts/combat-leaves-2.mjs` (the pass-through), the cast stamping site (Task 1), `tests/fixtures/stance-choice-review.json` (five rows), `tests/stance-choice-review.test.mjs` constants, `choice-effects-audit.json` routes.
- Create `tests/unresolvable-choice-set-feats.test.mjs`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read live (a real actor, read-only) whether an `attacks` ChoiceSet value is the slug or the item id, and record both shapes for fixtures; derive the combat-skill set from the agent candidates' skill actions; find where `lastAction.divineSlotCast` is stamped so the cast flag (and cantrip fact) can be stamped beside it.

### Task 2: The gate and the entries

**Files:** modify the files above.

**Interfaces:**
- Produces: allow-list flag `requiresLastActionCast` (optional `nonCantrip: true`); entries `inspiring-recitation`, `memory-of-skill` (character), `psi-strikes`, `heralds-weapon`, `apparitions-enhancement`.

- [ ] **Step 1: Write the failing tests** (live characters with real skills, Performance, real weapon and unarmed Strike items and a real last-action record): the five Review Focus lines; the ratchet record has five rows; both attack-value shapes in fixtures.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/unresolvable-choice-set-feats.test.mjs tests/stance-choice-review.test.mjs` (plus `grep -ln "CHOICE_EFFECT_ALLOWLIST\|requiresLastActionDivineCast" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the stamp, the flag, the five entries and the fixture and constant updates.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test, `tests/combat-module-cycles.test.mjs`, the source-pin tests if `dungeon-combat.mjs` was touched, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch psychic casts a spell then is offered Psi Strikes on its primary Strike, and is not offered it after a Strike; a scratch character with Memory of Skill gets a skill bonus on the right skill.
- [ ] **Step 6: Commit** `git commit -m "feat(#3335): allow-list entries for the five unresolvable-ChoiceSet feats"`.

## Gate

- Targeted tests, the module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture impact: none expected.
- Live check (Step 5); the ticket goes to `verification`.

## Self-review

- Spec coverage: five feats and their gates (Task 2); named limits; the live-shape check (Task 1, Task 2 fixtures); the five spec tests (Task 2).
- Found beyond the spec: a character `memory-of-skill` row must coexist with the existing NPC `npc-skill-rank` row for the same slug (#3348); the cast fact (with the cantrip bit) needs a new stamp beside `divineSlotCast`; the slug-vs-id answer may change `legalChoices`' attacks resolution for #3360's Inventive Offensive too (run its tests).
- Left to code reads at implementation: Task 1's value shape, skill set and stamp site.
- Types: `requiresLastActionCast`, `nonCantrip` and the five entry slugs named the same in every task.

## Corrections found in Task 1

Read against pf2e 8.7.2 (`pf2e.mjs` ChoiceSetRuleElement) and the repo:

- **An `attacks` ChoiceSet value is the Strike's SLUG** (`item.slug ?? sluggify(item.name)`), not an item id (that is `ownedItems`: #3334, Inventive Offensive). The #3214 spec line is wrong; the effects' `{weapon}-damage` and `item:slug:{weapon}` selectors match the slug. `choice-resolvers.mjs` (#3359) already returned the slug, so `legalChoices` needed no change. What did need a fix: `primaryWeaponId` matched option values against `item.id`, so a slug-valued set (and `weaponPick` itself, applied only to multi-set effects in `choiceCombinations`) would have offered nothing. It now matches a slug through `actor.system.actions` (the virtual fist is not an embedded item) and only a `ready` strike (wielded or unarmed), and `applyWeaponPick` also runs on the single-set path. Inventive Offensive (ids) is unchanged and its tests pass.
- **Combat skills** (the skills the AI rolls): acrobatics (balance), athletics (Trip, Shove, Grapple, Disarm), deception and stealth (Feint, Scout's Charge), intimidation (Demoralize), medicine (Battle Medicine), thievery (Sly Disarm): `COMBAT_SKILLS`, seven.
- **The cast stamp** needs no new line in `dungeon-combat.mjs`: `lastAction.type` is already `cast`, and `markLastActionDivineCast` (called there for #3213) now also stamps `lastAction.spellCast = {cantrip, rank}` through the new `markLastActionSpellCast` (`agent-feature-state.mjs`). Any later action writes a new record, a fresh turn has `lastAction: null`. #3337 reads this stamp.
- **Inspiring Recitation needs a rank gate** (`requiresSkillRank: {skill: "performance", rank: 1}`) and **Memory of Skill a live gain pick** (`choicesFrom: "skillGain"`, `multi-pick-choices.mjs` `skillGainsFor`); neither was in the plan's file list.
- **The NPC `memory-of-skill` row**: the allow-list is keyed by feat slug, so the character entry makes `tests/stance-choice-review.test.mjs`'s "no allow-list entry" assertion for the NPC row false. That assertion now exempts `memory-of-skill`; the NPC row stays `off` because an NPC's skill rank is unproven and the pack predicate offers it nothing (pinned in `tests/unresolvable-choice-set-feats.test.mjs`).
- Unleash Psyche has no AI candidate (only NPC trigger code), so Psi Strikes is built for the Cast a Spell case alone.
