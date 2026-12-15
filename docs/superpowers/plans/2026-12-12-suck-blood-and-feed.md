# Suck Blood and Feed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI Giant Flea, Flea Swarm and Vampire Rival Necromancer can use their Suck Blood / Feed reaction-to-history ability after the right previous action, each from a reviewed event-history entry pinned by `descriptionHash`.

**Architecture:** Three new entries in `data/npc-event-history-abilities.json` (#1688's table). Giant Flea fits the existing shapes. Flea Swarm needs a rider that applies to every damaged victim and a heal per victim without temp HP. Feed needs a fixed "minimum damage" step on the victim, added only if the module can apply it exactly.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-suck-blood-and-feed-design.md`

## Global Constraints

- Entries are pinned by `name|descriptionHash`; a changed text is not offered. Hashes verified against the pf2e 8.7.2 packs: Giant Flea `16b5fc1c141609`, Flea Swarm `1b25ea24adb6a4`, Vampire Rival Necromancer's Feed `0caac664d4f68f`. Each is a 1-action `action` item (`cost: 1`). Keys: `event-history|suck-blood-giant-flea`, `event-history|suck-blood-flea-swarm`, `event-history|feed-vampire-rival-necromancer`.
- Numbers from the texts: Giant Flea Drained 1 and heal 5; Flea Swarm Drained 1 per victim and heal 3 per victim; Feed minimum jaws damage and heal 10.
- Unlike Feed on Blood, none of these says the Drained ends on healing, so no `endsOnHealing`.
- Foundry 14 only. Runtime change (`scripts/` and `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- "Refs #1587, stays open". No closing keyword even negated.

## Changes at execution (worker-2, accepted by the dispatcher)

- Tasks 1 and 3 are built; Task 2 is deferred to #2799 (above). Version steps are dropped (#2386).
- **No full-HP refusal exists, and none is wanted.** The plan assumed the offer is refused at full HP. The code offers every heal entry; the drain and the minimum damage still land, and the heal reports 0. The tests pin this (offered at full HP; `healed: 0`).
- Feed's damage reads the melee item named by the entry's `lastActionWas.limb` (slug or name: the live `slug` is `null`, so the name carries it), with the live `damageRolls` shape (`{ damage, damageType, category }`, category null for plain damage). The helper is `strikeDamageFormula` in `scripts/creature-events.mjs`; the roll is evaluated with `{ minimize: true }` and applied once through `applyBasicSaveDamage(roll, "failure", ...)` (full damage, resistances honoured, defeat seam run). The Strike's modifiers from effects are not included.
- A heal at full HP spends the action; the audit's `Suck Blood` ticket moves from #1688 to #2799 (the swarm), and the Giant Flea and Feed rows move to `handledElsewhere` (`MIN_OFFERED_COUNT` unchanged: +0).

## Review Focus

- A miss, or a proboscis Strike that did not hit, does not offer Giant Flea's Suck Blood; neither does a different action as the last one (Task 1).
- Flea Swarm with two damaged victims: both become Drained 1 and the swarm heals 6; an undamaged victim is neither drained nor counted (Task 2).
- A victim already Drained 1 keeps the system's normal stacking: no second application, not an error (Task 1).
- Healing never exceeds maximum HP, and the offer is refused at full HP (Tasks 1 and 3, existing behaviour pinned for the new entries).
- A victim that died or is immune to the ability (`hasAbilityImmunity`) is skipped, not an error (Task 2).
- A changed description text disables only its own entry (Task 3).

## Planner findings

- **Giant Flea fits the shipped shapes.** Requirement `{ type: "lastActionWas", kind: "strike", limb: "proboscis", success: true }` (as Feed on Blood's `limb: "feeding tendril"`; the limb is the melee item's name or slug, normalised by `normLimb`), `heal: { formula: "5" }`, `rider: { kind: "condition", slug: "drained", value: 1 }`. The spec says "that damaged its target"; the item text says only "successful", and a hit that dealt no damage is not a case for a Strike with `1d8+4`, so the entry does not add `damaged: true` (the text decides, as for Feed on Blood). `eventHistoryCandidate` already resolves the rider's target from `last.targetIds[0]` and refuses a dead or immune one.
- **Flea Swarm needs two small schema extensions.** (1) `heal: { perDamaged }` today requires `excessAsTempHp: true` and `tempHpMinutes` (Soulfire Inhalation), so the swarm, which has no temp HP, cannot use it: both fields become optional together (either both present or both absent). (2) A `condition` rider applies to one `target`; Suck Blood hits "each victim". The rider gains an optional `targets: "damaged"` (the event's `damagedIds`, each still standing and not immune). Both are validated in `scripts/npc-event-history.mjs` (`healProblems`, `riderProblems`) and mirrored in `data/schema/npc-event-history-abilities.schema.json`. Requirement `{ type: "lastActionWas", name: "Swarming Bites", damaged: true }`; `name` is compared as a slug.
- **The swarm's Strike is an area action, so `targetIds` may differ from `damagedIds`.** The rider and the heal both read `damagedIds` (the heal already does). `eventHistoryCandidate` then needs no single-target resolution for `targets: "damaged"`; it returns the live damaged ids that are still standing and not immune, and refuses the offer when none remain.
- **Feed's "minimum jaws damage" is the open question and is gated.** The creature's jaws are the `Fangs` melee item (`3d4+7` piercing; the item name is `Fangs`, not `Jaws`). The minimum of that formula is 3 + 7 = 10. Foundry can evaluate a formula with `{ minimize: true }` and the module already applies damage with `actor.applyDamage({ damage: roll, token })` (for example `dungeon-combat.mjs:16679`), which honours resistances and weaknesses. Task 3 reads the Strike's damage rolls from the live item rather than hard-coding `10`, evaluates them minimised and applies that as a damage roll of the item's damage type; the entry stays off (spec's owner-review point) if the item has no readable damage roll. The hit's own damage is already applied by the Strike; this is a second, separate application, as the text says "dealing minimum jaws damage".
- **Left out and not in the spec:** the third Suck Blood text in the packs (Chupacabra, Winged Chupacabra, Amphibious Chupacabra, hash `1213d56b4d56cd`, 1 action) is a different ability and is not a conditionalRider audit row; the plan does not touch it. The audit's `abilityTickets` map points Suck Blood and Feed at #1688; the three rows move to offered, and the two remaining `notSelfBuff` Feed rows (Arctic Bloom, Yaiafineti) are unchanged.
- **Audit golden and ratchet.** Regenerate `tests/fixtures/npc-self-ability-audit.json` with `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs` and raise `MIN_OFFERED_COUNT` (`tests/npc-self-parse-coverage.test.mjs:48`) by the number of rows that moved to offered (the worker reads it from the regenerated golden; three expected, only if the golden counts the `eventHistory` family: the existing `eventHistory` rows are the precedent).

---

### Task 1: Giant Flea's Suck Blood

**Files:**
- Modify: `data/npc-event-history-abilities.json`, `tests/fixtures/npc-event-history-slice.json` (the item fixture the table test reads; copy the Giant Flea item as it appears in the pack)
- Test: `tests/npc-event-history-table.test.mjs`, `tests/dungeon-combat-npc-event-history-vocabulary.test.mjs`, `tests/dungeon-combat-npc-event-history-execution.test.mjs`

**Interfaces:**
- Produces: the entry `event-history|suck-blood-giant-flea` as above; `reviewer` notes it was read against the 8.7.2 text and records that no `endsOnHealing` applies; `fixture: { name: "Suck Blood", cost: 1, descriptionHash: "16b5fc1c141609" }`.

- [ ] **Step 1 (gate): read the text.** Print the Giant Flea item description with `renderPlain` (the scan used for the hash) and confirm "last action was a successful proboscis Strike", Drained 1, heal 5. Confirm the melee item is named `Proboscis` and what limb string the event log stores for it (`creature-events.mjs:69`, `last.slug`), so the `limb` value matches `normLimb`.
- [ ] **Step 2: Write the failing tests.** Table test: the entry validates and matches the Giant Flea item by name and hash, and a different hash does not match. Vocabulary test: offered after a successful proboscis Strike; not after a miss (outcome `failure`), not after another action as the last one, not at full HP, not when the target is dead or ability-immune, not when the description hash differs. Execution test: the victim becomes Drained 1 and the flea heals 5; a flea with 3 HP missing heals 3 (capped at maximum HP); a victim already Drained 1 is not raised again.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-event-history-table.test.mjs tests/dungeon-combat-npc-event-history-vocabulary.test.mjs tests/dungeon-combat-npc-event-history-execution.test.mjs` FAIL.
- [ ] **Step 4: Implement** the entry and the fixture item.
- [ ] **Step 5: Run to verify they pass.** The same command PASSES.
- [ ] **Step 6: Commit** `feat(#1587): Giant Flea's Suck Blood`.

---

### Task 2 (deferred to #2799): Flea Swarm's Suck Blood (rider on every damaged victim)

> **Deferred to #2799.** Not built in #1587: the swarm's Requirement is "last action was Swarming Bites, and it dealt damage", and Swarming Bites has no executor (no `@Template`, so neither a save ability nor a breath weapon; the Mandragora Swarm's Blood Drain is blocked the same way), so that action can never be in the event log and the entry would be unreachable. The design below is kept for whoever builds the Swarming Bites executor under #2799 (`heal.perDamaged` without temporary HP, `rider.targets: "damaged"`). The real text is pinned in `tests/fixtures/npc-event-history-slice.json` under `deferred`, and `DEFERRED` in `scripts/npc-event-history.mjs` lists it; the audit's `Suck Blood` ticket is #2799.


**Files:**
- Modify: `scripts/npc-event-history.mjs` (`healProblems`, `riderProblems`), `scripts/npc-event-history-apply.mjs` (the `condition` rider branch of `applyEventHistory`), `scripts/dungeon-combat.mjs` (`eventHistoryCandidate` ~16050, `applyNpcEventHistory` ~25905: the victim list), `data/npc-event-history-abilities.json`, `data/schema/npc-event-history-abilities.schema.json`, `tests/fixtures/npc-event-history-slice.json`
- Test: `tests/npc-event-history-table.test.mjs`, `tests/dungeon-combat-npc-event-history-vocabulary.test.mjs`, `tests/dungeon-combat-npc-event-history-execution.test.mjs`, `tests/npc-event-history-apply.test.mjs` (the existing apply test; `ls tests | grep event-history-apply`, else add to the execution test)

**Interfaces:**
- Consumes: Task 1's file layout.
- Produces: `heal.perDamaged` valid without `excessAsTempHp` and `tempHpMinutes` when neither is given (and still invalid with only one of them); `rider: { kind: "condition", slug, value, targets: "damaged" }` (`targets` optional; the only allowed value is `"damaged"`); `eventHistoryCandidate` returns `{ entry, targetId, damagedIds, victimIds }` where `victimIds` is, for a `targets: "damaged"` rider, the `damagedIds` still standing and not immune (none: returns null); `applyEventHistory` ctx gains `victims` (the combatants for `victimIds`) and the condition branch raises the condition on each; the entry `event-history|suck-blood-flea-swarm`, requirements `[{ type: "lastActionWas", name: "Swarming Bites", damaged: true }]`, `heal: { perDamaged: 3 }`, that rider, `fixture` `{ name: "Suck Blood", cost: 1, descriptionHash: "1b25ea24adb6a4" }`.

- [ ] **Step 1 (gate): read the text and the event.** Print the Flea Swarm description and confirm "last action was Swarming Bites, and it dealt damage to at least one enemy", Drained 1 per victim, 3 HP per victim; confirm the swarm's `Swarming Bites` Strike is logged with `damagedIds` for every damaged enemy (`creature-events.mjs` `buildEvent`) and that the heal count is the number of victims actually drained (a victim already Drained 1 still counts as "drained" per the text; record that choice in `reviewer`).
- [ ] **Step 2: Write the failing tests.** Table validator: `perDamaged` without the temp-HP fields validates; with only `excessAsTempHp` it does not; the Soulfire entries still validate; `targets: "damaged"` validates, `targets: "all"` does not. Vocabulary: offered after Swarming Bites that damaged one or two enemies; not after Swarming Bites that damaged none, not after another action; not when every damaged victim has since died or is immune. Execution: two damaged victims both become Drained 1 and the swarm heals 6; one undamaged target in `targetIds` stays unaffected and is not counted; healing is capped at maximum HP; Soulfire Inhalation and Feed on Blood behave as before (their existing tests unchanged).
- [ ] **Step 3: Run to verify they fail.** `npx vitest run` the four files FAIL.
- [ ] **Step 4: Implement** the validator, schema, candidate and apply changes. The victim loop in `applyEventHistory` raises the condition per victim and reports the victims' names in the summary text.
- [ ] **Step 5: Run to verify they pass, then the neighbours.** The four files plus `tests/npc-self-parse-coverage.test.mjs` once Task 3 has regenerated the golden (this task leaves the golden untouched) PASS.
- [ ] **Step 6: Commit** `feat(#1587): Flea Swarm's Suck Blood drains every damaged victim`.

---

### Task 3: Feed, the audit golden and the version bump

**Files:**
- Modify: `scripts/npc-event-history.mjs` (a `damage` field), `scripts/npc-event-history-apply.mjs` (the apply step), `scripts/dungeon-combat.mjs` (`applyNpcEventHistory` deps: `applyMinimumDamage`), `data/npc-event-history-abilities.json`, `data/schema/npc-event-history-abilities.schema.json`, `tests/fixtures/npc-event-history-slice.json`, `tests/fixtures/npc-self-ability-audit.json` (regenerated), `tests/npc-self-parse-coverage.test.mjs` (`MIN_OFFERED_COUNT`), `module.json` (`version`, `download`)
- Test: the three event-history test files, `tests/npc-self-parse-coverage.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 2's schema pattern.
- Produces: an optional entry field `damage: { kind: "minimumOfStrike" }` (the only allowed kind); `deps.minimumStrikeDamage(target, item)` returning `{ performed, total? }`, implemented in `dungeon-combat.mjs` by finding the creature's melee item named by the entry's `lastActionWas` limb, evaluating its damage rolls minimised and applying them to the last action's first target with `actor.applyDamage`; `applyEventHistory` runs it before the heal and returns `performed: false` when it cannot (nothing spent); the entry `event-history|feed-vampire-rival-necromancer`, requirements `[{ type: "lastActionWas", kind: "strike", limb: "fangs", success: true, damaged: true }]`, `damage: { kind: "minimumOfStrike" }`, `heal: { formula: "10" }`, fixture hash `0caac664d4f68f`.

- [ ] **Step 1 (gate): can minimum damage be applied exactly?** Read how the module already builds and applies a damage roll for a Strike (`dungeon-combat.mjs:16679`, and the Strike executor) and confirm a `DamageRoll` or `Roll` over the item's `damageRolls` can be evaluated with `{ minimize: true }` and applied with `actor.applyDamage({ damage, token })` keeping the damage type and resistances. If the Strike's damage rolls cannot be read from the item or the minimised roll cannot carry the damage type, do not add the `damage` field and do not ship the Feed entry: record the reason on the ticket and in the plan's owner-review point (the spec says the entry stays off in that case), and finish Tasks 1 and 2 only.
- [ ] **Step 2: Write the failing tests.** Validator: `damage: { kind: "minimumOfStrike" }` validates, another kind does not. Vocabulary: Feed offered only after a successful `Fangs` Strike that damaged, not after a miss, a hit that dealt no damage or a Dagger Strike, not at full HP. Execution: the victim takes the minimum of `3d4+7` (10 piercing, reduced by a resistance the victim has) and the creature heals 10 capped at maximum HP; with the item's damage unreadable the ability spends nothing and does not heal.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run` the three event-history files FAIL.
- [ ] **Step 4: Implement** the `damage` field, the dep and the entry, then regenerate the audit golden (`UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`), raise `MIN_OFFERED_COUNT` by the rows that moved and add `#1587: +N (Suck Blood x2, Feed)` to its comment; the golden's `abilityTickets` entries for Suck Blood and Feed still point at #1688 and are left as the audit's own record.
- [ ] **Step 5: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 6: Run the neighbours.** `npx vitest run tests/npc-event-history-table.test.mjs tests/dungeon-combat-npc-event-history-vocabulary.test.mjs tests/dungeon-combat-npc-event-history-execution.test.mjs tests/npc-self-parse-coverage.test.mjs tests/npc-self-audit.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [ ] **Step 7: Commit** `feat(#1587): Feed's minimum damage and the audit golden (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1587, stays open"); the ticket moves to `verification` for the live check.

---

## Gate

- **Architecture impact:** none (edits to existing files; no new import).
- **Deployment impact:** `scripts/` and `data/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Giant Flea hits with its proboscis and uses Suck Blood (Drained 1 on the victim, 5 HP healed); a Flea Swarm bites two victims and uses Suck Blood (both Drained 1, 6 HP healed); a Vampire Rival Necromancer hits with its fangs and uses Feed (minimum damage dealt, 10 HP healed).
- **Owner review points:** (1) Feed's minimum damage is applied as a second, separate damage application after the Strike's own damage; if the module cannot do this exactly the Feed entry ships off (Task 3, Step 1); (2) the Giant Flea entry reads "successful Strike" without requiring damage, as the text does; (3) a victim already Drained 1 still counts toward the swarm's 3 HP per victim; (4) the Chupacabra Suck Blood (a different text) is untouched.
