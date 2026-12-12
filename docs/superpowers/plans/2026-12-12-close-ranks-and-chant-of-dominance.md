# Close Ranks and Chant of Dominance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI Oprak Firestorm Battalion can use Close Ranks (+2 circumstance to AC and Reflex saves until the start of its next turn) and an AI Orc Skullcrushers can use Chant of Dominance (until the end of its turn, every creature its Strikes damage also takes 1d6 persistent spirit damage), each from a reviewed own-state table entry pinned by `descriptionHash`.

**Architecture:** Both abilities are a linked bestiary effect on the creature, so they are two entries in the own-state table (`data/npc-own-state-abilities.json`, #1686). They rely on three small table extensions that #1586 and #1588 also need: the `always` requirement, the `linkedEffect.extraRules` list and the `linkedEffect.duration: "untilEndOfTurn"` override. Whichever plan merges first adds them; this plan adds only what `origin/main` lacks, in exactly the same shape.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-close-ranks-and-chant-of-dominance-design.md`

## Global Constraints

- Entries are pinned by `name|descriptionHash`; a changed text is not offered. Hashes verified against the pf2e 8.7.2 packs: Close Ranks `02d06bb7c4fb36` (Oprak Firestorm Battalion only), Chant of Dominance `134dd25c06ced7` (Orc Skullcrushers only). Both are 1-action `action` items. Keys: `own-state|close-ranks`, `own-state|chant-of-dominance`.
- Close Ranks' linked effect `Compendium.pf2e.bestiary-effects.Item.aYd6QDPx7qdo1Zju`: `FlatModifier` +2 circumstance on `["ac", "reflex"]`; duration 1 round, expiry `turn-start`, which is "until the start of its next turn" as the text says.
- Chant of Dominance's linked effect `Compendium.pf2e.bestiary-effects.Item.yZTpWRNrg2jZMZpM`: one `DamageDice` rule (persistent spirit 1d6) on selector `inline-damage`, duration 1 round `turn-end`. The selector `inline-damage` does not apply to a Strike, and the duration runs a turn past the text's "this turn", so the entry adds a rule on selector `strike-damage` through `extraRules` and takes the `untilEndOfTurn` override.
- Foundry 14 only. Runtime change (`scripts/` and `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- Left out, with owners: #2270 Commanding Shout and Raise Defenses, #2271 Spotlight, #2272 Asp Stance. "Refs #1590, stays open"; no closing keyword even negated.

## Review Focus

- A changed text for either ability is not offered (Tasks 2 and 3).
- Close Ranks is not re-offered while its effect is live, and the bonus is gone at the start of the creature's next turn (Task 2).
- Chant of Dominance: a Strike that hits and damages adds 1d6 persistent spirit; a miss, a hit that deals no damage (fully resisted or immune) adds none; the effect is gone at the end of the creature's own turn (Task 3).
- The persistent damage is added by the PF2e damage roll itself, so "damaged this turn" needs no event-log read; the plan pins that with a test rather than reimplementing it (Task 3).
- A creature that is a troop (area Strikes) is checked before the Chant entry ships (Task 3, Step 1).
- No existing own-state entry changes behaviour (Task 1).

## Planner findings

- **Both entries fit the own-state table; the table needs three shared extensions.** Entries need a non-empty predicate list (`npc-own-state.mjs:136`), so an ability with nothing to check uses the plain predicate `always`; `linkedEffect.extraRules` merges extra rule elements (`mergeExtraRules`, `scripts/npc-spell-weapon-riders.mjs:57`); `linkedEffect.duration: "untilEndOfTurn"` creates the effect with `{ value: 0, unit: "rounds", expiry: "turn-end", sustained: false }` and runs `isUnsafeSelfEffectForNpc` on that. #1586's plan adds `duration` and #1588's adds `always` and `extraRules`. Task 1 adds only what is missing. Sequence the three workers #1586, then #1588, then #1590; all edit `npc-own-state.mjs`, `ownStateOffer` and the audit golden.
- **Chant of Dominance is not the #1700 rider table.** That table's `linkedEffect` family also takes `extraRules`, but it has no duration override and its offer text speaks of "the weapon's extra damage and traits"; the own-state table with the same effect extras keeps one mechanism. The persistent damage comes from PF2e's `DamageDice` rule with `category: "persistent"` on `strike-damage`: the system adds the persistent damage to a Strike's damage roll and applies it as a persistent condition only to a creature that takes damage from the hit. That is exactly the text's "any creature damaged by the skullcrushers this turn" and needs no event-log read.
- **The extra rule:** `{ "key": "DamageDice", "selector": "strike-damage", "category": "persistent", "damageType": "spirit", "diceNumber": 1, "dieSize": "d6" }`. The extras validator (#1588 Task 1) allows only `AdjustStrike`; this plan widens its allow-list to include `DamageDice`, validated as `{ key, selector, category?, damageType, diceNumber, dieSize }`.
- **The audit's pointers.** In `tests/fixtures/npc-self-ability-audit.json`'s `abilityTickets` today: Asp Stance 1747, Chant of Dominance 1747, Close Ranks 1747, Commanding Shout 1747, Raise Defenses 1759, Spotlight 1759. After this plan Close Ranks and Chant of Dominance are offered; Commanding Shout and Raise Defenses -> 2270, Spotlight -> 2271, Asp Stance -> 2272. `MIN_OFFERED_COUNT` rises by the two rows (more if either text is on another creature: the scan found one creature for each).

---

### Task 1: Table prerequisites

**Files:**
- Modify (only what `origin/main` lacks): `scripts/npc-own-state.mjs` (`PLAIN_PREDICATES`, `effectProblems`), `scripts/dungeon-combat.mjs` (`npcSelfRequirementHolds` ~8291, `ownStateOffer` / `createEffect` ~25764-25790), `data/schema/npc-own-state-abilities.schema.json`
- Test: the own-state validator, offer and execution test files (`ls tests | grep own-state`)

**Interfaces:**
- Produces: plain predicate `always`; `linkedEffect.extraRules` (non-empty list; each rule's `key` is `AdjustStrike` or `DamageDice`, the latter validated as `{ key, selector, category?, damageType, diceNumber, dieSize }`); `linkedEffect.duration: "untilEndOfTurn"`. Shapes exactly as in the #1586 and #1588 plans.

- [ ] **Step 1: Check `origin/main`.** `git fetch`; `grep -n "untilEndOfTurn\|\"always\"\|extraRules" scripts/npc-own-state.mjs scripts/dungeon-combat.mjs`. Add only what is absent, and for `extraRules` widen the allow-list to `DamageDice` if it holds only `AdjustStrike`.
- [ ] **Step 2: Write the failing tests** for whatever is absent: `always` validates alone and is true in `npcSelfRequirementHolds`; `extraRules` with a valid `DamageDice` rule validates, one with an unknown key or a missing `damageType` is rejected and drops only that entry; `duration` accepts only `"untilEndOfTurn"`; the created effect source carries the extra rule and the overridden duration; Dueling Dance and Chug are created exactly as before.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run` the own-state test files FAIL (skip the task if nothing was missing).
- [ ] **Step 4: Implement** the missing pieces and the schema additions.
- [ ] **Step 5: Run to verify they pass, then the neighbours.** The own-state test files PASS.
- [ ] **Step 6: Commit** `feat(#1590): own-state always, extraRules and turn-end duration` (omit what was not added).

---

### Task 2: Close Ranks

**Files:**
- Modify: `data/npc-own-state-abilities.json`, `tests/fixtures/npc-self-ability-slice.json` (the slice row already exists; check the Oprak Firestorm Battalion item matches the pack)
- Test: the own-state offer and execution test files

**Interfaces:**
- Consumes: Task 1's `always`.
- Produces: the entry `own-state|close-ranks`: `name: "Close Ranks"`, `descriptionHash: "02d06bb7c4fb36"`, `cost: 1`, `requirements: [{ type: "always" }]`, `effect: { kind: "linkedEffect", uuid: "Compendium.pf2e.bestiary-effects.Item.aYd6QDPx7qdo1Zju" }`, `parryTracked: false`, a `reviewer` note that the troop subject is the creature itself (the audit's `unmodeledTarget` class was wording only) and that the effect's own duration (1 round `turn-start`) is the text's "until the start of its next turn"; `fixture: { name: "Close Ranks", cost: 1, descriptionHash: "02d06bb7c4fb36" }`.

- [ ] **Step 1 (gate): confirm the subject is the creature.** Print the Oprak Firestorm Battalion's Close Ranks text and the actor's traits; confirm the battalion is one actor (a troop is still one token) and the effect is created on that actor, as for the existing own-state entries; confirm the created effect's `turn-start` expiry removes it at the start of the creature's next turn (#1762 counting from the origin's initiative).
- [ ] **Step 2: Write the failing tests.** Offered to the Battalion when the effect is not live; not offered while live; not offered on a changed hash. Execution: the created effect gives +2 circumstance to AC and to Reflex saves (read the actor's AC and Reflex modifiers, not just the rule); the effect is gone at the start of the creature's next turn and not before; a second use the same turn is refused.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run` the own-state test files FAIL.
- [ ] **Step 4: Implement** the entry.
- [ ] **Step 5: Run to verify they pass** (the audit golden is regenerated in Task 3).
- [ ] **Step 6: Commit** `feat(#1590): Close Ranks in the own-state table`.

---

### Task 3: Chant of Dominance, the audit golden and the version bump

**Files:**
- Modify: `data/npc-own-state-abilities.json`, `tests/fixtures/npc-self-ability-audit.json` (regenerated; re-point the left-out tickets), `tests/npc-self-parse-coverage.test.mjs` (`MIN_OFFERED_COUNT`), `module.json` (`version`, `download`)
- Test: the own-state offer and execution test files, `tests/npc-self-parse-coverage.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 1's `always`, `extraRules` (with `DamageDice`) and `duration`.
- Produces: the entry `own-state|chant-of-dominance`: `name: "Chant of Dominance"`, `descriptionHash: "134dd25c06ced7"`, `cost: 1`, `requirements: [{ type: "always" }]`, `effect: { kind: "linkedEffect", uuid: "Compendium.pf2e.bestiary-effects.Item.yZTpWRNrg2jZMZpM", duration: "untilEndOfTurn", extraRules: [{ key: "DamageDice", selector: "strike-damage", category: "persistent", damageType: "spirit", diceNumber: 1, dieSize: "d6" }] }`; `reviewer` records that the persistent damage is the damage roll's own and applies only to a creature that takes damage.

- [ ] **Step 1 (gate): can the persistent damage be added as the text reads?** (a) Confirm the Orc Skullcrushers' Strikes are ordinary Strikes (read the actor: `troop` trait or an area Strike would not take a Strike `DamageDice`); (b) in the execution test harness, roll a real Skullcrushers Strike's damage with the created effect present and read that the damage roll carries `1d6 persistent spirit`; (c) confirm a Strike that deals no damage applies none. If (a) or (b) fails, do not add the entry, record the reason on the ticket and as the owner-review point below (the spec says the entry then stays off), and finish Close Ranks alone.
- [ ] **Step 2: Write the failing tests.** Offered when the effect is not live; not offered while live or on a changed hash. Execution: the created effect carries the extra persistent rule and expires at the end of the creature's own turn; a hit adds the persistent damage; a miss adds none; a fully resisted hit adds none. Audit: both rows are offered (family `ownState`) and the left-out tickets read 2270 (Commanding Shout, Raise Defenses), 2271 (Spotlight) and 2272 (Asp Stance).
- [ ] **Step 3: Run to verify they fail.** `npx vitest run` the own-state test files and `tests/npc-self-parse-coverage.test.mjs` FAIL.
- [ ] **Step 4: Implement** the entry; regenerate the golden (`UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`), re-point the four ticket annotations (the `abilityTickets` map and the tests that name them), raise `MIN_OFFERED_COUNT` by the rows that moved and add `#1590: +N (Close Ranks, Chant of Dominance)` to its comment.
- [ ] **Step 5: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 6: Run the neighbours.** `npx vitest run tests/npc-self-parse-coverage.test.mjs tests/npc-self-audit.test.mjs tests/module-manifests.test.mjs` plus every own-state test file PASS; one full suite on the branch before the PR.
- [ ] **Step 7: Commit** `feat(#1590): Chant of Dominance, audit golden (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1590, stays open"); the ticket moves to `verification` for the live check.

---

## Gate

- **Architecture impact:** none (edits to existing files; `npc-own-state.mjs` gains an import of `mergeExtraRules` only if the merge is done there; run `update-architecture-docs` in the same PR if the import graph changes).
- **Deployment impact:** `scripts/` and `data/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** an Oprak Firestorm Battalion uses Close Ranks and its AC and Reflex rise by 2 until its next turn; an Orc Skullcrushers uses Chant of Dominance and then Strikes, and a creature it damages takes 1d6 persistent spirit.
- **Owner review points:** (1) Chant of Dominance ships off if the persistent damage cannot be added to a Strike as the text reads (Task 3, Step 1); (2) "damaged this turn" is the damage roll's own persistent handling, not an event-log read, which differs from the spec's wording but gives the text's result; (3) the plan depends on #1586's `duration` override and #1588's `always` and `extraRules`, so the three tickets are serialized in that order.
