# Tisbah's Unleash Psyche Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tisbah's Unleash Psyche (2 texts) fires for the AI at the start of her turn when she is at half HP or less, and does what each text says.

**Architecture:** Both texts are free actions whose Trigger is "starts her turn with half or less HP remaining", so they ride the #2166 turn-start own-event machinery (`scripts/turn-start-feat-trigger.mjs`, the `turnStart` trigger of `data/npc-trigger-abilities.json`, `npc-reactions.mjs` specs, `npc-own-event.mjs` option collector). Two new trigger-table rows, one new reaction spec (`unleash-psyche`, `kind: "unleashPsyche"`, `free: true`, an `action` item so no `featItem`) and a new pure module (`scripts/unleash-psyche.mjs`) holding the gate, the module-built damage-bonus effect and the executor. `dungeon-combat.mjs` gets no logic (#2388): at most one call-through line to register the executor with the existing own-event deps.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** none (ticket #2845, split from #1587). Refs #1587, #2166.

## Global Constraints

- Two entries, pinned by hash. Tisbah has no linked effect item in the pack for this ability (checked: no `bestiary-effects` item named Unleash Psyche), so the module builds the effect.

| Carried by | Hash | Numbers |
|---|---|---|
| Tisbah (3-4), level 4 | `092eeb2471e7bf` | 2d6 force damage to all creatures in a 20-foot emanation, Reflex DC 21; Tisbah is Stunned 1; +4 status bonus to damage when casting telekinetic projectile or telekinetic rend |
| Tisbah, level 2 | `1a26aad1f63f1e` | no damage, no Stunned; +2 status bonus to the same two spells' damage |

- Both: free action, no traits, no frequency. Pack text for the common clause, verbatim: "Trigger Tisbah's starts her turn with half or less Hit Points remaining. Effect Tisbah is surrounded by a swirl of psychic energy that effortlessly moves small objects around her ... This effect remains for 2 rounds or until Tisbah is Unconscious, whichever comes first." The (3-4) text continues: "She deals 2d6 force damage to all creatures in a 20-foot emanation (DC 21 Reflex save) and is Stunned 1. She gains a +4 status bonus to damage when casting telekinetic projectile or telekinetic rend." The level 2 text: "gaining a +2 status bonus to damage when casting telekinetic projectile or telekinetic rend."
- **Gate** (the Trigger): her own turn is starting and `hp.value <= hp.max / 2` (half or less). It fires once per turn start (the #2166 stamp). It is a free action so no actions are spent, and it may fire again on a later turn while still at half HP (the text has no frequency): the effect already on her is **replaced, not stacked**, and the damage and Stunned repeat on the (3-4) version.
- **The save (exact text, no invented 'basic'):** the pack text reads "She deals @Damage[2d6[force]] damage to all creatures in a @Template[emanation|distance:20] (@Check[reflex|dc:21] save) and is Stunned 1." In plain words: 2d6 force damage to all creatures in a 20-foot emanation (DC 21 Reflex save). The check has no `basic` option and no degrees are listed, so the text is **silent on the outcome of each degree**. Plan default (the plain-save convention, for the dispatcher to confirm or change; owner-review point 1): a failure or critical failure takes the 2d6 force damage in full (no doubling, the text gives none); a success or critical success takes none. It is NOT applied as a basic save.
- **The emanation** is 20 feet from Tisbah, hits **all creatures** (allies too) except Tisbah herself.
- **Stunned 1** on Tisbah applies through `applyConditionWithReactions`, after the damage, as a start-of-turn condition: Stunned reduces her actions this turn (the module's condition handling already does this; Task 1 Step 1 confirms the order the AI sees).
- **The damage bonus** is a module-built effect on Tisbah: a `FlatModifier` rule with selector `spell-damage`, type `status`, value 4 (or 2), predicate `["item:slug:telekinetic-projectile"]` and a second rule with `["item:slug:telekinetic-rend"]`; duration 2 rounds with expiry `turn-start`; it is also removed when Tisbah becomes Unconscious (Task 2 uses the module's existing end-on-condition mechanism if one exists for effects, else deletes the effect when `updateActor` sees Unconscious; Task 1 Step 1 checks which). The spell slugs are `telekinetic-projectile` and `telekinetic-rend` (checked in both Tisbah items).
- Runtime change: world reload, no restart. Agents do not bump `module.json` (#2386). "Refs #2845, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability | item `Unleash Psyche`, an `action` with `actionType free`, `actions null` | hash match for both; Task 1 Step 1 prints `system.actionType.value`, `system.actions.value` and `system.traits.value` from the live world |
| HP | n/a | `actor.system.attributes.hp { value, max }`, numbers; the gate reads the live values at turn start |
| spells | `Telekinetic Projectile`, `Telekinetic Rend` spell items | `item.slug` is `telekinetic-projectile` / `telekinetic-rend` (a live read confirms the slug the roll options use, `item:slug:...`) |
| effect | module-built | `actor.itemTypes.effect` (an Array) holds one `unleash-psyche` effect with `system.duration { value: 2, unit: "rounds", expiry: "turn-start" }` and the two `FlatModifier` rules |
| emanation | n/a | token distance from Tisbah's token to each combatant's token, as the existing emanation helpers read it (the `alliesInEmanation` option collector's helper in `npc-own-event.mjs`) |

Type branches: the two texts; at or above half HP versus below; first fire versus a second fire while the effect exists; an ally, an enemy and Tisbah herself in the 20-foot emanation; Unconscious.

## Review Focus

- Not offered above half HP (Task 1).
- The (3-4) text deals 2d6 force damage on a failed or critically failed Reflex DC 21 save (none on a success), to every creature within 20 feet except Tisbah, and she is Stunned 1; the level 2 text does neither (Task 2).
- The damage bonus is +4 (3-4) or +2 (level 2), status, applies only to the two named spells, lasts 2 rounds, and does not stack with an existing copy (Task 2).
- An Unconscious Tisbah loses the effect (Task 2).
- A changed description drops the entry (Task 1).

## Wiring-red and mutation requirement

- **Wiring red:** Task 2's test drives the real own-event collector (`emitTurnStart`), the reaction spec and the executor with a Tisbah at half HP, one ally and two enemies; it must **fail** while the table rows, the spec or the executor are absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** firing above half HP (Task 1, gate test); swapping +4 and +2 (Task 2, effect-value test); making a success take damage (Task 2, degree test); stacking a second effect (Task 2, replace test); removing the Stunned application (Task 2).

---

### Task 1: The table rows, the spec and the gate (pure)

**Files:**
- Modify: `data/npc-trigger-abilities.json` (two rows: `key: "unleash-psyche|tisbah-3-4"` and `"unleash-psyche|tisbah"`, `trigger: "turnStart"`, new field `psyche: { bonus: 4 | 2, damage?: { formula: "2d6", type: "force", emanationFeet: 20, save: { stat: "reflex", dc: 21, basic: true } }, selfCondition?: { slug: "stunned", value: 1 } }`, `reviewer`, `fixture { name, cost: 0, descriptionHash }`), `scripts/npc-trigger-abilities.mjs` (`entryProblems` allows and validates `psyche`; remove "Unleash Psyche" from the LEFT_OUT pointer comment), `scripts/npc-reactions.mjs` (the `unleash-psyche` spec, `match: /^Unleash Psyche\b/i`, `triggers: ["turnStart"]`, `kind: "unleashPsyche"`, `free: true`, `policy: always`), `scripts/npc-own-event.mjs` (one `if (def.kind === "unleashPsyche")` branch in the option collector that calls `unleashPsycheOptions`), `data/schema/npc-trigger-abilities.schema.json`
- Create: `scripts/unleash-psyche.mjs` (`psycheGate(actor) -> boolean`, `unleashPsycheOptions({ combat, reactor, def, item, trigger, ctx })`)
- Test: `tests/unleash-psyche.test.mjs` (new), `tests/npc-trigger-table.test.mjs` (neighbour; `ls tests | grep -i trigger-table`)

**Interfaces:**
- Produces: `psycheGate(actor)` (true when `hp.value <= hp.max / 2`, false for non-numbers); `unleashPsycheOptions(...)` returning one option (`{ reactor, def, ctx: { ...ctx, trigger, item, entry } }`) when the entry matches and the gate holds, else `[]`.

- [ ] **Step 1 (live gate, worker, read-only):** read Tisbah and Tisbah (3-4) from the world; print both hashes, `system.actionType.value`, `system.actions.value`, `system.traits.value` and the two spells' `slug`; print the module's existing mechanism for ending an effect when a condition is gained (grep `ENDS_WHEN` in `troop-defence.mjs` for the Deafened precedent) and decide Task 2's Unconscious removal. Record on the ticket.
- [ ] **Step 2: Write the failing tests** (gate true at exactly half and below, false above; non-numeric HP false; both rows load with no problems and match the real items; a changed text drops each; a malformed `psyche` is rejected; the collector returns no option above half HP). Run `npx vitest run tests/unleash-psyche.test.mjs tests/npc-trigger-table.test.mjs`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2845): Unleash Psyche rows and gate`.

---

### Task 2: The executor and wiring

**Files:**
- Modify: `scripts/unleash-psyche.mjs` (`executeUnleashPsyche({ combat, reactor, ctx }, deps)`: re-checks the pinned text and the gate; for a `damage` entry rolls the save per creature in the emanation through `deps.rollSave`, applies the force damage with the basic halving through `deps.applyDamage`; applies Stunned 1 through `deps.applyCondition`; removes any earlier `unleash-psyche` effect, then creates the effect with `buildPsycheEffect(entry, item)`; one chat card), `scripts/dungeon-combat.mjs` (**one** call-through line registering the executor with the own-event deps; no logic)
- Create: `buildPsycheEffect(entry, item) -> effectSource` in `scripts/unleash-psyche.mjs` (name `Effect: Unleash Psyche`, slug `unleash-psyche`, the two `FlatModifier` rules above, duration 2 rounds `turn-start`)
- Test: `tests/unleash-psyche-execute.test.mjs` (new), `tests/unleash-psyche-wiring.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1's entry shape and gate; `rollNpcAbilitySaveDetailed`, `applyConditionWithReactions` and the damage helper (injected; the same deps the own-event executors already receive).
- Produces: `executeUnleashPsyche(args, deps) -> { performed, text, gmNote? }`.

- [ ] **Step 1: Write the failing tests** (compendium-shaped and live-shaped fixtures, per the live-shape table): the (3-4) version damages an ally and an enemy in 20 feet but not Tisbah, takes full damage on a failure and on a critical failure, none on a success or critical success, applies Stunned 1 to Tisbah and creates one effect with +4; the level 2 version does none of the damage or Stunned and creates one effect with +2; a second use replaces the effect; the effect's rules carry exactly the two spell predicates; an Unconscious Tisbah has the effect removed. Wiring: `emitTurnStart` for a Tisbah at half HP offers and runs it; above half HP offers nothing. Run `npx vitest run tests/unleash-psyche-execute.test.mjs tests/unleash-psyche-wiring.test.mjs`: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run to verify they pass**, plus `tests/turn-start-feat-trigger.test.mjs` (neighbour; `ls tests | grep -i turn-start`). PASS.
- [ ] **Step 4: Run each mutation once by hand** and note on the ticket.
- [ ] **Step 5 (live gate, worker, owner-confirmed for any Foundry write):** Tisbah (3-4) at half HP with an ally and an enemy within 20 feet starts her turn: damage and saves are rolled, she is Stunned 1, and her next telekinetic projectile shows the +4 status damage. Record on the ticket.
- [ ] **Step 6: Commit** `feat(#2845): Unleash Psyche`.

---

### Task 3: Audit rows and architecture

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` and the offered-count floor `MIN_OFFERED_COUNT` in `tests/npc-self-parse-coverage.test.mjs` (the two rows leave not-offered), `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS["Unleash Psyche"]` to #2845 if it still names #1701), `docs/architecture.md` (via `update-architecture-docs`: the new `unleash-psyche.mjs` and its importers)

- [ ] **Step 1: Update the fixture, the floor and the ticket note**; run `npx vitest run tests/npc-self-parse-coverage.test.mjs tests/npc-self-audit.test.mjs`. PASS.
- [ ] **Step 2: Refresh `docs/architecture.md`.**
- [ ] **Step 3: Commit** `feat(#2845): audit rows and architecture`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2845, stays open").

---

## Gate

- **Architecture impact:** one new `scripts/` file (`unleash-psyche.mjs`) imported by `npc-own-event.mjs`; Task 3 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 2 Step 5.
- **Owner-review points:** (1) the text is silent on each degree's outcome (no `basic`, no degree list): the plan applies the plain-save convention, damage on a failure or critical failure only, not doubled; the dispatcher or owner may change it; (2) the effect is replaced, not stacked, on a repeat use while at half HP (the text has no frequency, so it can fire on every turn start at half HP or less); (3) Stunned 1 on Tisbah is applied after the damage and before she acts.
- **Ordering:** edits `npc-reactions.mjs`, `npc-own-event.mjs`, `npc-trigger-abilities.mjs`, the audit fixture and `tools/npc-self-audit.mjs`, shared with #2833-#2835 and the Suck Blood plan: run one at a time.

## Changes at execution (#2845)

- **Save:** the row carries no `basic` (the plan's Task 1 file list said `basic: true`, its constraints said plain): a failure or critical failure takes the 2d6 in full, a success or critical success none.
- **Registration:** the executor is registered in `turn-start-feat-trigger.mjs` (`EXECUTORS.unleashPsyche`), not through `dungeon-combat.mjs`; the core adds one dep (`psyche: UNLEASH_PSYCHE_CORE`) to the turn-start deps. `npc-trigger-table.test.mjs` does not exist; the neighbours are `npc-trigger-abilities-*.test.mjs`.
- **Linked effect:** the live and pack items carry `selfEffect` = the psychic class's `Effect: Unleash Psyche` (feat-effects `939OHjW9y8uCmDk3`, +2 x spell rank on psychic spells), which is a different effect from the text's +2/+4 on two spells; the module-built effect is used and the linked one is never created.
- **Unconscious:** a `createItem` hook (`registerUnleashPsycheHooks`, module.mjs) deletes the flagged effect when an Unconscious condition is created.
- **Live read** of both hashes was not possible (the live client was unreachable); the pack JSON hashes matched live for #2846. Pending on the ticket.
