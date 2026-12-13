# Middenworm and Mandragora Swarm Blood Drain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Middenworm's Blood Drain (escalating Drained, then a restricted Quickened) and the Mandragora Swarm's Blood Drain (after its own Swarming Bites) work as the text says.

**Architecture:** Two entries in #2023's grab-save table (`data/npc-grab-save-abilities.json`). The Middenworm's is an offered candidate resolved by the variant executor #2369 adds (`scripts/npc-drain-variants.mjs`, `npc-drain-variants-apply.mjs`). The Swarm's has no candidate: a new `scripts/swarm-blood-drain.mjs` runs after the Swarming Bites breath-weapon branch resolves, once per damaged enemy, the way `consumeVolcanicPurge` (`combat-leaves-2.mjs` ~3018) follows a breath.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-middenworm-mandragora-swarm-blood-drain-design.md` (#2370). **Depends on #2367 merged** (`scripts/until-healed.mjs` `applyUntilHealed`, the temp-HP dep) and builds on #2369's variant modules (`docs/superpowers/plans/2026-12-13-drain-blood-variants.md`); #978's restricted extra actions and #1772's `restrictedQuickenedSource` are merged.

## Global Constraints

- Entries (pf2e 8.7.2, hashes computed from the real items; the matcher also checks the item's own `@Check` DC and `@Damage`):

| Carried by | Name | `descriptionHash` | Cost | Resolution |
|---|---|---|---|---|
| Middenworm (L5) | Blood Drain | `19783141553804` | 1 | requirement: a Grabbed, Paralyzed, Restrained or Unconscious opponent within the user's reach (tails, reach 10: `npcMeleeReachFeet`, the maximum melee reach); the victim rolls Fortitude DC 22, **not basic**; failure or critical failure: Drained 1, an already-drained victim +1 to a maximum of Drained 4 (`drainStep` with `maxDrained: 4`, no kill); success: nothing. Whatever the save, the middenworm becomes Quickened until the end of its next turn, its extra action for Strike or Stride only |
| Mandragora Swarm (L18) | Blood Drain | `0bdff90c779d95` | free | trigger: an enemy takes damage from the swarm's own Swarming Bites (`160ab60252af83`, 7d8 piercing, basic Reflex DC 40): once per such enemy (none for a critical success): `9d6` untyped damage, no save; temp HP equal to the damage dealt when the creature is a demon, fey or sorcerer; the creature is Drained 2 until it receives healing (#2367's effect), unconditionally ("a creature that has its blood drained") |

- Willing creatures: the offer targets opponents only (as #1684, #2023); the text's "willing" is left to a GM note in the entry's limitations. The Quickened's Climb and Swim are not candidates the module offers (entry limitation).
- "Until the end of its next turn" is read as the restricted extra action on the creature's next turn (`restrictedQuickenedSource`, `round: combat.round + 1`, as Extract Bones, #2369 and #1772 do); the spec marks it an owner-review point.
- The Swarm's reaction is free (no reaction spent), never offered as a candidate, and runs only for damage from its own Swarming Bites whose item still matches its pinned hash.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). This plan PR is docs-only. "Refs #2370, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| breath results | n/a | `castBreathWeaponAndApplyDamage` returns `[{ targetId, outcome, ... }]` (`consumeVolcanicPurge` reads `{ targetId, outcome }`, `dungeon-combat.mjs` ~11467); a target takes damage unless `outcome === "criticalSuccess"` (a basic save); Task 2 Step 1 prints the real array for a Swarming Bites use |
| Swarming Bites candidate | n/a | whether the swarm's Swarming Bites is offered as a `breathWeapon` candidate (`dungeon-combat.mjs` ~15976, `candidate.itemId`) is unconfirmed statically: Task 2 Step 1 reads it live and stops the task with a note on the ticket if it is not |
| creature traits | `system.traits.value` Array | `actor.traits` a `Set` (`pf2e.mjs` ~33410); a PC sorcerer is `actor.class?.slug === "sorcerer"` (as #2367) |
| Drained | n/a | `actor.getCondition("drained")?.value`; raised, never lowered, by `applyConditionWithReactions` |
| tail reach | `melee.system.traits.value` Array containing `reach-10` | `npcMeleeReachFeet(actor)` over `actor.itemTypes.melee` (`combat-primitives.mjs` ~1547) |
| restricted extra action | n/a | effect flag `restrictedQuickened { restrictTo: ["strike","stride"], round }`, seeded by `seedRestrictedExtraActions` (`combat-leaves.mjs` ~2022) |
| table entry | `data/npc-grab-save-abilities.json` | the Middenworm entry `{ ability: "middenwormDrain", requires: "grabbedParalyzedRestrainedOrUnconscious", save: "fortitude", dc: 22, onFail: { conditionSlug: "drained", start: 1, max: 4 }, quickened: { restrictTo: ["strike","stride"], round: "next" } }`; the Swarm entry `{ ability: "swarmBloodDrain", requires: "afterAbility", afterAbility: { name: "Swarming Bites", descriptionHash: "160ab60252af83" }, damage: { formula: "9d6", type: "untyped" }, tempHp: { traits: ["demon","fey"], sorcerer: true }, untilHealed: { conditionSlug: "drained", value: 2, when: "always" } }` |

Type branches: each requirement condition and reach (10 ft vs 5 ft); Fortitude degrees; Drained 0, 1, 3, 4; zero, one and several enemies in the swarm's space; a critical success on the Bites (no drain); demon, fey, sorcerer PC and an ordinary creature; an item whose text changed.

## Review Focus

- A victim at Drained 4 stays at 4 and never dies; a success leaves Drained untouched (Task 1).
- The Quickened is granted on a success too, and its extra action permits only Strike and Stride, on the next turn only (Task 1).
- A creature 10 ft away is in reach only for a creature with the tails (Task 1).
- The Swarm drains once per enemy that took damage, not for a critical success, not for a creature in the space that was an ally, and never when the item text changed (Task 2).
- Temp HP only against a demon, fey or sorcerer; Drained 2 always; any healing ends it (Task 2).
- A Swarming Bites that missed every enemy or hit none runs nothing (Task 2).

## Planner findings

- **Reuse #2369's variant modules.** If #2369 has merged, add `middenwormDrain` to `scripts/npc-drain-variants.mjs` and its apply file; if not, create them with #2369's `VARIANT_ABILITIES`/`variantProblems`/`variantMatches`/`variantTargets`/`applyDrainVariant` interfaces. They are one family; run #2369 first.
- **The Swarm hooks the breath branch, not the trigger table.** `npc-own-event.mjs`'s `ownDamageDealt` is emitted only from Strike and tracked-damage paths (`finishOwnDamage`), and the breath branch does not emit it, so the trigger table cannot see Swarming Bites damage. The existing precedent for "something follows this breath" is `consumeVolcanicPurge` at `dungeon-combat.mjs` ~15992; the Swarm's hook is one line beside it. `afterAbility` (name plus pinned hash) is the same shape `giant-ant-army.mjs` and `npc-army-grab-table.mjs` use.
- **Entry limitation (specifier-confirmed):** the Swarm entry's `limitations` say the module reads "took damage" from the save outcome (not a critical success), so a half-damage success reduced to 0 by resistance still drains; Task 2 Step 3 writes this into the entry.
- **Spec drift:** the spec's "once for each enemy that took damage" is read from the save outcome (not a critical success), not from the damage dealt (a half-damage success can be reduced to 0 by resistance and the text says the enemy "takes damage"); the Drained is unconditional per the text.
- The Middenworm's reach: `npcMeleeReachFeet` already returns the maximum melee reach (10 for its tails), so the existing `inReach` dep serves; no new reach read.
- #2749 (the Blood Drain trap) and #2664 are out of scope.

---

### Task 1: The Middenworm

**Files:**
- Modify: `scripts/npc-drain-variants.mjs` (`middenwormDrain` validation, match, targets, offer text), `scripts/npc-drain-variants-apply.mjs` (the branch: save, `drainStep` capped at 4, the Quickened effect), `scripts/npc-grab-save.mjs` (`REQUIRES` + `"grabbedParalyzedRestrainedOrUnconscious"`), `scripts/dungeon-combat.mjs` (`applyNpcGrabSave` ~13190: a `restrictedQuickened` dep: one line), `data/npc-grab-save-abilities.json` (the entry), the audit fixture and counts (`tests/fixtures/npc-self-ability-audit.json`, `tests/npc-self-parse-coverage.test.mjs`)
- Test: `tests/npc-middenworm-drain.test.mjs` (new), `tests/npc-drain-variants-table.test.mjs`, `tests/npc-grab-save-offer.test.mjs` (extend)

**Interfaces:**
- Consumes: #2369's variant interfaces; `drainStep` (`npc-drain.mjs`); `restrictedQuickenedSource` (`hear-and-understand.mjs`).
- Produces: `middenwormDrain` entry as in the table above; `deps.applyQuickened(combatant, item, { restrictTo, round }) -> boolean` (creates the effect on the user's actor); the card names the save, the Drained, and "Quickened (Strike or Stride only)".

- [ ] **Step 1 (live gate, worker, read-only; SKIPPED: hash, DC 22 and the reach-10 tails were verified against the pinned pf2e 8.7.2 pack JSON by the tests, no live Foundry read):** read the real Middenworm Blood Drain and confirm hash `19783141553804`, DC 22 and the `reach-10` tails; record on the ticket.
- [x] **Step 2: Write the failing tests.** The entry loads, matches its real item and drops on a changed text or DC; offered against a Grabbed, Paralyzed, Restrained or Unconscious opponent within 10 ft and not at 15 ft, nor against a free creature or an ally; resolution: success changes nothing but the Quickened effect is created; failure and critical failure give Drained 1 on a clean victim, 2 at 1, 4 at 3, 4 at 4 (no change, no kill); the effect has `restrictTo: ["strike","stride"]` and `round + 1`; a failing step is a GM note and the others stand. Run `npx vitest run tests/npc-middenworm-drain.test.mjs`: FAIL.
- [x] **Step 3: Implement** the validator, matcher, offer text, executor branch, the dep and the entry (`limitations`: Climb and Swim are not candidates; willing creatures are not targeted).
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/npc-middenworm-drain.test.mjs tests/npc-drain-variants-table.test.mjs tests/npc-grab-save-offer.test.mjs tests/npc-drain-variants-apply.test.mjs`. PASS.
- [x] **Step 5: Commit** `feat(#2370): Middenworm Blood Drain`.

---

### Task 2: The Mandragora Swarm

> **STOPPED (#2370 worker, dispatcher ruling):** Swarming Bites (`160ab60252af83`) carries no `@Template`, so `parseBreathWeaponEffect` returns null and it is never a `breathWeapon` candidate (guard test in `tests/npc-middenworm-drain-table.test.mjs`). The candidate gate is not widened for one ability. The Swarm's Blood Drain stays in `BLOOD_DRAIN_LEFT_OUT` with that reason; no step below was run.

**Files:**
- Create: `scripts/swarm-blood-drain.mjs` (`swarmBloodDrainEntryFor(actor, breathItem, table) -> entry | null`, `runSwarmBloodDrain(combat, combatant, breathItem, outcomes, targets, deps) -> { drained: string[] }`)
- Modify: `scripts/npc-grab-save.mjs` (`ABILITIES` + `"swarmBloodDrain"`, `REQUIRES` + `"afterAbility"`, the validator and matcher; `grabSaveCandidates` returns `[]` for `afterAbility` entries), `scripts/dungeon-combat.mjs` (one line after the `consumeVolcanicPurge` call ~15992 and the `deps` it needs), `data/npc-grab-save-abilities.json` (the entry), the audit fixture and counts, `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/swarm-blood-drain.test.mjs` (new)

**Interfaces:**
- Consumes: #2367's `applyUntilHealed(target, { source, value }, deps)` and `writeLargerTempHp`; Task 1's table changes.
- Produces: `runSwarmBloodDrain` runs for each `{ targetId, outcome }` with `outcome !== "criticalSuccess"` whose target is in `targets`: rolls `9d6` untyped, applies it through the damage pipeline (`dealt` = HP actually lost), grants `dealt` temp HP when the target is a demon, fey or sorcerer, applies Drained 2 until healed; never throws (a failing step is a GM note, the others stand); returns the names drained. `swarmBloodDrainEntryFor` requires the actor's Blood Drain item to match the entry and its Swarming Bites to carry `160ab60252af83`; a changed Swarming Bites text runs nothing.

- [ ] **Step 1 (live gate, worker, read-only):** on a Mandragora Swarm print whether Swarming Bites is offered as a `breathWeapon` candidate and the array `castBreathWeaponAndApplyDamage` returns for a use against two PCs; record on the ticket. If it is not a `breathWeapon` candidate, stop this task, comment on the ticket what it is offered as, and tell the planner.
- [ ] **Step 2: Write the failing tests.** Two damaged enemies drain twice (two `9d6` rolls, two Drained 2 effects); a critical success is skipped; a success (half damage) drains; no outcomes or an empty targets list runs nothing; a demon, a fey, a PC sorcerer (live `actor.class.slug`, `traits` a Set) gain temp HP equal to `dealt`; an ordinary creature gains none and is still Drained 2; the swarm's Bites other than the pinned text (a changed hash) runs nothing; another creature's breath runs nothing; a failing damage step is a GM note and the Drained still applies. Run: FAIL.
- [ ] **Step 3: Implement** the module, the validator and matcher changes, the entry and the one-line hook.
- [ ] **Step 4: Run to verify they pass:** `npx vitest run tests/swarm-blood-drain.test.mjs tests/npc-middenworm-drain.test.mjs tests/npc-grab-save-table.test.mjs tests/until-healed.test.mjs`. PASS; one run of every touched file before the PR.
- [ ] **Step 5: Update the audit rows and counts and refresh `docs/architecture.md`** with `update-architecture-docs` (`scripts/swarm-blood-drain.mjs`). Do not hand-bump `module.json`.
- [ ] **Step 6 (live gate, worker, owner-confirmed for any Foundry write):** a Middenworm drains a grabbed PC twice (Drained 1 then 2) and is Quickened for Strike or Stride on its next turn; a Mandragora Swarm uses Swarming Bites on two PCs, one a sorcerer: each damaged PC takes 9d6 and is Drained 2, the sorcerer's swarm gains the temp HP, healing ends the Drained; a PC that critically succeeds is not drained. Record on the ticket.
- [ ] **Step 7: Commit** `feat(#2370): Mandragora Swarm Blood Drain after Swarming Bites`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2370, stays open").

---

## Gate

- **Architecture impact:** one new `scripts/swarm-blood-drain.mjs` imported by `dungeon-combat.mjs`; Task 2 Step 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 2 Step 6.
- **Owner-review points:** (1) "until the end of its next turn" read as the extra action on its next turn; (2) the Swarm runs once per enemy that did not critically succeed, not once per damage dealt; (3) the Swarm's Drained is unconditional, per its text; (4) willing creatures and Climb/Swim are not modelled.
- **Ordering:** #2367 first (the effect), then #2369 (the variant modules), then this; all three edit `npc-grab-save.mjs`, `data/npc-grab-save-abilities.json` and `applyNpcGrabSave`, so one at a time. Task 2 adds one line next to `consumeVolcanicPurge` in `dungeon-combat.mjs`.
