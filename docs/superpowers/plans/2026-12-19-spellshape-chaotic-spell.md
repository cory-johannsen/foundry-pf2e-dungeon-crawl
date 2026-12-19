# Spellshape Chaotic Spell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI caster with Chaotic Spell (level 8 spellshape: bard, oracle, sorcerer, witch, wizard) can set the shape and have the next qualifying spell roll a d6 (done by the module) that retypes the spell's acid, cold, electricity, fire or sonic damage and gives each creature the spell damages the matching added effect.

**Architecture:** The pending-spellshape machinery (#1120, #1856) and its seams (`applySpellshapeEffects`, `dungeon-combat.mjs` ~10685, called after each target's damage by the save, area and attack executors) already exist. This plan (1) gives `changeDamageType` a reviewed **table variant** and makes it executable with one hash-pinned allowlist entry, (2) adds `scripts/chaotic-spell.mjs` with the pure rules (the d6 row, the damage retype, the effect plan) and the Foundry-side steps behind a deps bag, and (3) adds two call-through lines per damage seam: `shapeDamageRoll` just before a target's damage is applied (retypes the roll, rolls the d6 once per cast, records the target's HP) and a branch in `applySpellshapeEffects` that calls `applyChaoticEffect` after it (gives the effect when the target lost HP). `dungeon-combat.mjs` gets call-through lines only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-spellshape-chaotic-spell-design.md`. Refs #2163, #1856, #1574, #2162.

## Global Constraints

- **Pack text (`feats/class/shared-class-feats/level-8/chaotic-spell.json`, 8.7.2; 1 action; traits bard, manipulate, oracle, sorcerer, spellshape, witch, wizard; `descriptionHash` `0201b4c8f4d0f0`, printed by the planner; the worker re-prints it from the world), quoted:** "If the next action you use is to Cast a Spell that deals acid, cold, electricity, fire, or sonic damage, roll a d6. The spell's damage type changes to the type below associated with the result of the roll, and each creature who is damaged by the spell takes the listed additional effect. 1 (Acid): Sickened 1. 2 (Cold): -10 ft. penalty to all Speeds until the end of your next turn. 3 (Electricity): Off-Guard until the end of your next turn. 4 (Fire): Persistent fire damage equal to the spell's rank. 5 (Force): No added effect. 6 (Sonic): Deafened for 2 rounds."
- **The reviewed table (spec 1)** is exactly six rows, held in `FEAT_STATE_META["chaotic-spell"]`: `{ modification: { kind: "changeDamageType", from: ["acid","cold","electricity","fire","sonic"], table: [ { roll: 1, type: "acid", effect: { kind: "condition", slug: "sickened", value: 1 } }, { roll: 2, type: "cold", effect: { kind: "speedPenalty", feet: 10, effectUuid: "Compendium.pf2e.feat-effects.Item.sgK3JkyLbXLoNjPI" } }, { roll: 3, type: "electricity", effect: { kind: "condition", slug: "off-guard", value: null, until: "casterNextTurnEnd" } }, { roll: 4, type: "fire", effect: { kind: "persistent", type: "fire", amount: "castRank" } }, { roll: 5, type: "force", effect: { kind: "none" } }, { roll: 6, type: "sonic", effect: { kind: "condition", slug: "deafened", value: null, durationRounds: 2 } } ] } }`. `validateModification` (`spellshape-state.mjs` ~44) accepts the `table` variant only when it equals this table (the validator compares each row to the reviewed row); any other table, a missing row or an extra row is rejected; the existing `{ from, to }` variant keeps validating as today. `classifySpellshape` (~88) gets a **pinned-hash branch** (as the #2162 plan adds for its two feats): the exact text with hash `0201b4c8f4d0f0` returns `parses-with-modification` with this modification; any other text stays `spellshape`. `changeDamageType` joins `EXECUTABLE_KINDS` (`spellshape-pending.mjs` ~17); `modificationRunnable` accepts it when the table is the reviewed one. The slug joins `FEAT_ALLOWLIST.caster` (`feat-action-allowlist.mjs` ~55).
- **Eligibility (spec 2):** the spell deals acid, cold, electricity, fire or sonic damage, read from the item: the `type` of each entry of `spell.system.damage` (an object keyed by id live and in the compendium) intersected with `from`. A spell dealing only other types (or force only) is filtered out while the record is pending, as other modifications do. Candidates carry `damageTypes` (Array of strings, unique) from the ready lists (Task 1). Applies to `cast`, `castArea` and `castAttack` candidates (the three `SUPPORTED_SPELL_TYPES`).
- **The d6 (spec 3):** rolled by the module (`new Roll("1d6")`, evaluated, posted as a roll message so the table shows it), **once per cast**, lazily by the first `shapeDamageRoll` of that cast and stored on the cast options object (`castOptions.chaotic = { row }`, which is the one object every target of that cast shares). A cast that deals no damage rolls nothing.
- **Retype (spec 4):** every damage part of type acid, cold, electricity, fire or sonic takes the row's type; parts of other types (including force, persistent, precision) are untouched. Retyping keeps the dice results and the total. Immunity, resistance and weakness follow the system on the new type (the retyped roll goes through `actor.applyDamage` as before). **Live gate (Task 1 Step 1) decides the mechanism:** preferred (a) `roll.toJSON()`, edit each instance's type and flavor, `DamageRoll.fromData(json)`, which keeps results; (b) if (a) loses the instances, set the system's own roll option and selection (`flags.system.rulesSelections.chaoticSpell` on the feat plus the spellshape toggle, which the feat's `DamageAlteration` rule reads) before `rollDamage`; (c) never re-roll the dice.
- **Added effect (spec 5):** given to each creature the spell actually damaged: the target's HP plus temporary HP is read just before the damage (`shapeDamageRoll`) and again after (`applyChaoticEffect`); **a creature that lost no HP gets nothing** (a creature immune or resisted to 0, or a spell that missed). No save. Per row: **Sickened 1** and **Deafened (2 rounds, 12 s)** through `core.applyDegree` with `{ none: false, conditions: [{ slug, value, durationSeconds }], immuneSeconds: null, penalties: [] }` exactly as the Dizzying Spell rider does (`dungeon-combat.mjs` ~10710), which flags `sourceFamily` and `sourceActorId` (#1784), `sourceFamily: "chaotic-spell"`; **Off-Guard** until the end of the **caster's** next turn: applied through `applyConditionWithReactions` and recorded with `recordNpcAbilityExpiry(combat, { targetId, conditionSlug: "off-guard", expiry: { untilRoundTurn: endOfTargetsNextTurn(combat, caster.id) }, expiresAtWorldTime: null, source: "Chaotic Spell" })`; **-10 ft Speed**: the system's `Effect: Chaotic Spell` (`Compendium.pf2e.feat-effects.Item.sgK3JkyLbXLoNjPI`, FlatModifier -10 on `all-speeds`, duration 1 round, expiry `turn-end`) created on the target with `system.start = { value: worldTime, initiative: caster initiative }` so it ends at the end of the caster's next turn (the Clear as Air pattern, `clear-as-air-feat.mjs`); **persistent fire**: a `DamageRoll` of the flat formula `${castRank}[persistent,fire]` (flat number equal to the cast rank, **owner-review**: the text gives no dice) applied through `target.actor.applyDamage` so the system creates the persistent condition at its default DC 15 (`dungeon-combat.mjs` ~10209); **force**: nothing.
- **Cast rank:** `castRank(spell)` (`npc-reactions-spells.mjs`), the module's reader, read after the cast.
- **Display (spec 6):** the decision card shows the roll, the resulting type and an effect line per damaged creature (`chaoticLine(row, target, applied)`); the roll message is the d6.
- **Left out:** every other spellshape feat, spells with no matching damage type, the spell-effect granting of the system's own `spellshape` toggle.
- **Overlap:** #2162's Task 2 edits the same `readySpells`/`readyAttackSpells` objects and `buildSpellCandidates`/`buildAttackSpellCandidates` (`agent-candidates.mjs` ~257, ~668) to add `traits` and `hasDuration`; this plan adds `damageTypes` to the same objects. Whichever lands second merges both fields (a one-line conflict).
- New code goes outside `scripts/dungeon-combat.mjs` (#2388): call-through lines only. Runtime change (`scripts/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2163, stays open; after the last task merges the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| spell `system.damage` | object keyed by id: `{ formula, type, kinds, ... }` | the same object on the live spell; Step 1 prints one for a fire and a mixed-type spell |
| `spell.rollDamage()` result | n/a | a `DamageRoll` with `instances` (each `DamageInstance` with `type`, `options.flavor`); Step 1 prints `roll.formula`, `roll.instances.map(i => i.type)`, `roll.toJSON()` |
| target HP | `system.attributes.hp` `{ value, max, temp }` | live `actor.system.attributes.hp.value` and `.temp` numbers; the module reads value + temp |
| pending record / `castOptions` | `{ slug, modification, setAtAction }` | `spellshapeCastOptions(candidate)` returns the options object shared by all targets of one cast (`applyModificationToCast`); this plan adds `{ chaotic: { table, from } }` to it |
| condition items | n/a | `actor.conditions` with `slug`; `applyDegree` flags `sourceFamily` and `sourceActorId` |
| effect item | `Effect: Chaotic Spell` duration `{ value: 1, unit: "rounds", expiry: "turn-end" }` | embedded effect with `system.start { value, initiative }`; the caster's `combatant.initiative` a number |
| persistent damage | n/a | `actor.applyDamage` with a `[persistent,fire]` instance creates `persistent-damage` (`system.persistent.damageType`, `formula`); Step 1 confirms on a scratch target (a live write: the worker asks the owner first) |

Type branches: the six rolls; spell with one versus several damage types (acid plus force); save, area and attack spells; damaged versus undamaged creature; critical hit and basic-save scaling (the retyped roll is scaled by the caller as before).

## Review Focus

- A spell with only force, bludgeoning or no damage is never offered the modification (Task 1).
- A mixed-type spell retypes only the five listed types and leaves the rest (Task 2).
- A creature that takes 0 damage (resisted, immune, saved on a basic save with critical success) gets no effect (Task 3).
- One d6 per cast, shared by every target of an area spell (Task 3).
- Persistent fire uses the cast rank, and a heightened cast uses the heightened rank (Tasks 2 and 3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's wiring test sets the real pending record from a live-shaped Chaotic Spell item, builds candidates with the real builders and `applyPendingSpellshape`, runs the real save-spell outcome seam with a stubbed d6 and a two-target area cast; it must **fail** while the allowlist entry, the damage seam or the effect branch is absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** rolling the d6 per target (Task 3); retyping force or persistent parts (Task 2); giving the effect to an undamaged creature (Task 3); using the base rank for persistent fire (Task 3); accepting a table with a changed row (Task 1); changing the pinned hash (Task 1).

---

### Task 1: The table variant, the pin and the eligibility

**Files:**
- Modify: `scripts/spellshape-state.mjs` (`validateModification` `changeDamageType` table variant; `classifySpellshape` pinned-hash branch), `scripts/spellshape-pending.mjs` (`EXECUTABLE_KINDS`, `modificationRunnable`, `applies`, `describeModification`, `applyModificationToCast` returns `{ chaotic: { table, from }, label }`), `scripts/feat-action-allowlist.mjs` (`FEAT_ALLOWLIST.caster`, `FEAT_STATE_META`), `scripts/agent-candidates.mjs` (`buildSpellCandidates` ~257, `buildAttackSpellCandidates` ~668 and the area builders copy `damageTypes` from the ready entry), `scripts/dungeon-combat.mjs` (**ready-list `.map` objects only, #2388:** `damageTypes: [...new Set(Object.values(spell.system?.damage ?? {}).map((d) => d?.type).filter(Boolean))]` on the `readySpells`, `readyAttackSpells` and `readyAreaSpells` entries)
- Test: `tests/spellshape-chaotic-state.test.mjs` (new); neighbours `tests/feat-action-allowlist.test.mjs` (expected key list and `caster` set include `chaotic-spell`), `tests/spellshape-state.test.mjs`, `tests/spellshape-pending.test.mjs`, `tests/agent-candidates.test.mjs`, and `tests/fixtures/caster-feat-audit.json` (the entry's outcome moves to `parses`: regenerate with `tools/audit-archetype-feats.mjs`)

**Interfaces:**
- Produces: `applyModificationToCast` for the kind returns `{ chaotic: { table, from }, label: "Chaotic Spell: damage retyped by a d6" }`; `describeModification` returns that label; candidates carry `damageTypes`.

- [ ] **Step 1 (live gate, worker, read-only except the scratch write below, which needs the owner's explicit confirmation first, naming the action and the scratch target; skip it and note the gap if not confirmed):** on a live caster with Chaotic Spell print the feat hash (expect `0201b4c8f4d0f0`; if different, stop and tell the dispatcher), a spell's `system.damage`, and the `DamageRoll` from `spell.rollDamage({ createMessage: false })`: `formula`, `instances` types, `toJSON()`; try mechanism (a) from Global Constraints and say whether `fromData` keeps results and types; with the scratch confirmation, apply a `[persistent,fire]` roll to a scratch actor and confirm the `persistent-damage` condition. Paste on #2163.
- [ ] **Step 2: Write the failing tests:** `validateModification` accepts the reviewed table and rejects a table with a changed type, a changed effect, a missing row, an extra row, a duplicate roll, and a non-table `{ from, to }` still validates as before; `classifySpellshape` returns `parses-with-modification` for the exact pack text and `spellshape` for one changed word; `featStateMeta("chaotic-spell")` returns the entry; `applyPendingSpellshape`: a `cast`/`castArea`/`castAttack` candidate with `damageTypes: ["fire"]` or `["acid","force"]` is rewritten, `["force"]`, `["bludgeoning"]` and `[]` are filtered; `applyModificationToCast` returns the options above; a record of another kind behaves as before (regression). FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass:** `npx vitest run tests/spellshape-chaotic-state.test.mjs tests/feat-action-allowlist.test.mjs tests/spellshape-state.test.mjs tests/spellshape-pending.test.mjs tests/agent-candidates.test.mjs` (plus the caster audit-fixture test): PASS.
- [ ] **Step 5: Commit** (`#2163: chaotic spell table and eligibility`).

### Task 2: The pure rules

**Files:**
- Create: `scripts/chaotic-spell.mjs` (this task: `CHAOTIC_TYPES`, `rowFor`, `retypeInstances`, `effectPlan`, `chaoticLine`)
- Test: `tests/chaotic-spell.test.mjs`

**Interfaces:**
- Produces: `rowFor(table, d6) -> row` (rolls 1-6; anything else null); `retypeInstances(instances, row, from) -> Array<{ ..., type }>` (only types in `from` change; keeps order, dice and totals); `effectPlan(row, { castRank, casterId }) -> { kind: "condition" | "speedPenalty" | "persistent" | "none", ... }` (a plain description the executor runs: condition slug/value/durationSeconds or `until: "casterNextTurnEnd"`, the effect uuid and feet, the persistent formula `"<rank>[persistent,fire]"`); `chaoticLine({ roll, row, target, applied }) -> string`.

- [ ] **Step 1: Write the failing tests:** `rowFor` for each of 1-6 returns the reviewed row and null for 0, 7 and non-integers; `retypeInstances` retypes acid/cold/electricity/fire/sonic parts and leaves force, bludgeoning, persistent and precision parts alone, never touches totals, and a part already of the rolled type stays; `effectPlan` for each row (Sickened `{ slug, value: 1 }`, Deafened `durationSeconds: 12`, Off-Guard `until: "casterNextTurnEnd"`, speed `feet: 10` and the uuid, persistent `"3[persistent,fire]"` for rank 3 and `"5[persistent,fire]"` for rank 5, none); `chaoticLine` names the roll, type and effect. FAIL.
- [ ] **Step 2: Implement** (pure, no Foundry globals).
- [ ] **Step 3: Run to verify they pass.** PASS.
- [ ] **Step 4: Commit** (`#2163: chaotic spell rules`).

### Task 3: The seams and the executor steps

**Files:**
- Modify: `scripts/chaotic-spell.mjs` (add `shapeDamageRoll`, `applyChaoticEffect`), `scripts/dungeon-combat.mjs` (**call-through lines only:** in `applySaveSpellOutcomeMarked` (~10724), the area executor's per-target loop (~10857) and `applyAttackSpellOutcome` (~10960): `damageRoll = await shapeDamageRoll(damageRoll, { castOptions, combatant, target, spell, core: CHAOTIC_CORE });` right before the damage is applied; in `applySpellshapeEffects` (~10685): `if (cast.chaotic) await applyChaoticEffect({ cast, combatant, target, spell, outcome, core: CHAOTIC_CORE });`; and `export const CHAOTIC_CORE = Object.freeze({ rollD6, applyDegree: applyNpcAbilityDegree, applyCondition: applyConditionWithReactions, recordExpiry: recordNpcAbilityExpiry, endOfTargetsNextTurn, createEffect, applyDamage, castRank, gmCard: whisperGmContent })`)
- Test: `tests/chaotic-spell-execute.test.mjs`

**Interfaces:**
- Consumes: Task 2; `castOptions.chaotic = { table, from }` from Task 1 (the executor adds `row` and `hpBefore: { [targetId]: number }` to that same object).
- Produces: `shapeDamageRoll(roll, ctx) -> Promise<DamageRoll>` (rolls the d6 once per cast through `core.rollD6()` and posts it, retypes the roll by the Step 1 mechanism, records the target's HP + temp HP; returns the roll unchanged when `ctx.castOptions?.chaotic` is absent, when the roll is null, or on any failure, with a warning); `applyChaoticEffect(ctx) -> Promise<void>` (never throws; does nothing when the target lost no HP, when no row was rolled, or for the `none` row).

- [ ] **Step 1: Write the failing tests** (live-shaped actors and the compendium-shaped spell): (a) the d6 is rolled once for a three-target cast and the same row applies to all; a cast with no damage rolls none; (b) for each row the effect appears on a damaged target: Sickened 1 and Deafened through `applyDegree` with `sourceFamily: "chaotic-spell"` (Deafened 12 s), Off-Guard applied and recorded with `untilRoundTurn` from `endOfTargetsNextTurn(combat, caster.id)`, the speed effect created with the caster's initiative in `system.start`, persistent fire through `applyDamage` with the flat cast-rank formula (rank 3 and a heightened rank 5), force nothing; (c) a target whose HP did not change (resisted to 0, saved, missed) gets nothing and no card line; (d) a target at 0 HP defeated by the damage still gets the effect only if it lost HP (it did): the effect call is guarded against a defeated token; (e) a failing `core` call is caught, logged, and the spell's own result stands; (f) without `castOptions.chaotic` both functions are byte-for-byte no-ops; (g) the retyped roll keeps its total and the new type (a fake `DamageRoll` with `instances` and `toJSON/fromData`). FAIL.
- [ ] **Step 2: Implement** with the live gate's mechanism.
- [ ] **Step 3: Run to verify they pass:** `npx vitest run tests/chaotic-spell-execute.test.mjs tests/chaotic-spell.test.mjs`, neighbours `tests/spellshape-*.test.mjs` unchanged. PASS.
- [ ] **Step 4: Commit** (`#2163: chaotic spell executors`).

### Task 4: Wiring, architecture and live check

**Files:**
- Modify: `docs/architecture.md` (via `update-architecture-docs`; imports of `chaotic-spell.mjs` from `dungeon-combat.mjs`)
- Test: `tests/chaotic-spell-wiring.test.mjs`

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red): live-shaped wizard with a fire save spell and a two-creature area, the real record, the real builders and seams, a stubbed d6 of 4 (fire) and again of 2 (cold): expect the retyped damage, one d6, the persistent fire on the damaged creatures and the speed effect on the cold roll, none on a creature that took no damage. FAIL while any wiring is absent.
- [ ] **Step 2: Fix any wiring gap the test finds** (the call-through lines were added in Task 3; this step only closes what the real seams expose).
- [ ] **Step 3: Run to verify they pass:** `npx vitest run tests/chaotic-spell-wiring.test.mjs tests/chaotic-spell-execute.test.mjs tests/chaotic-spell.test.mjs tests/spellshape-chaotic-state.test.mjs` and the neighbours `tests/spellshape-state.test.mjs tests/spellshape-pending.test.mjs` (unchanged). PASS.
- [ ] **Step 4: Mutations** (list above), run once by hand and noted on the ticket.
- [ ] **Step 5: Architecture:** `update-architecture-docs` (a new `scripts/` file and imports); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification):** an AI wizard with Chaotic Spell and a fire spell against two goblins: the AI sets the shape then casts; one d6 appears in chat, the damage card shows the new type, each damaged goblin gets the listed effect (and a goblin that resisted to 0 does not); on a 2 the Speed penalty ends at the end of the wizard's next turn; on a 4 a persistent fire condition equal to the cast rank appears. Note results on the ticket.
- [ ] **Step 7: Commit** (`#2163: wire Chaotic Spell`).

---

## Gate

- **Architecture impact:** one new `scripts/` file and imports in `dungeon-combat.mjs`; Task 4 Step 5 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 6.
- **Owner-review points:** (1) the one allowlist entry and its six-row table (Task 1) are the owner's to approve at plan time; the dispatcher has the owner see them before a worker merges Task 1; (2) "your next turn" is read as the caster's next turn (spec); (3) a creature reduced to 0 damage by resistance gets no effect, reading "damaged by the spell" (spec); (4) **persistent fire "equal to the spell's rank"** is read as a flat number equal to the cast rank (the text gives no dice); the dispatcher confirms; (5) the pack's own `DamageAlteration` rule also lists force among the retyped types while the text says acid, cold, electricity, fire or sonic; the plan follows the text (the spec); (6) the live gate's retype mechanism.
- **Ordering:** Task 1, then 2, then 3, then 4. `agent-candidates.mjs` and `dungeon-combat.mjs` seams overlap #2162 (spellshape extra targets), #2494 and #1991: run one at a time; #2162 and #2163 both add fields to the same ready lists.
