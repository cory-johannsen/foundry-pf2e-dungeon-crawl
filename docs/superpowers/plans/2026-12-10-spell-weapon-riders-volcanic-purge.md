# Spell Weapon Riders and Volcanic Purge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI NPCs use Breach the Pit / Outer Rifts / Abyss, Brimstone Blessing, Demon-Touched Weapon and Divine Weapon after casting a spell, and the Magma Dragons and Veshumirix use Volcanic Purge before their breath.

**Architecture:** A reviewed table `data/npc-spell-weapon-riders.json` (pinned per item by `descriptionHash`) and a pure module `scripts/npc-spell-weapon-riders.mjs`. Weapon riders are offered as self actions gated by #1688's `lastActionWas` predicate (a non-cantrip cast), or fired by #1699's `ownSpellCast` trigger (Divine Weapon), and apply an effect on the creature with the rules the table or the item's own linked effect carries. Volcanic Purge sets a pending-modifier entry in #1672's ability-memory store that `castBreathWeaponAndApplyDamage` consumes.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-spell-weapon-riders-volcanic-purge-design.md` (#1700; tracker #1587)

**Depends on:** #1688 (event log, `lastActionWas`), #1699 (`ownSpellCast`, the `free` flag, `collectOwnEventOptions`), #1672 (`ability-memory.mjs`), all planned and not yet merged. The worker starts only after all three have merged; the dispatcher holds this ticket until then.

## Global Constraints

- Entries, each pinned by `descriptionHash`, wording as written (the item's own text the source of every number, cross-checked in the table test against the compendium effect's rules where one exists):
  - Breach the Pit (Gredress Tilnanos), Breach the Outer Rifts (Demonologist), Breach the Abyss (Studied Orcish Demonologist), 4 rows: free action; requirement `lastActionWas { kind: "cast", nonCantrip: true }`; until the end of the turn the weapon deals an extra 2d6 damage of a type rolled once on a d20. Pit: cold 1-4, fire 5-12, poison 13-16, void 17-20. Outer Rifts and Abyss: acid 1-7, cold 8-9, electricity 10-11, fire 12-18, void 19-20. The roll uses the module's seeded dice (`splitmix32(seedFromString(...))`, `scripts/prng.mjs`) seeded from combat id, round, combatant id and the ability key, so a given turn always rolls the same value.
  - Brimstone Blessing (Chelaxian Devilcaster, 2 rows): free action; the same requirement; the item's own linked effect `Effect: Brimstone Blessing` (`Compendium.pf2e.bestiary-effects.Item.Hmj1N4JkqQHIxb7i`): extra 2d6 fire on the trident, the unholy trait and a returning rune, until the end of the turn.
  - Demon-Touched Weapon (Shenga Heartrender, Captain Shenga Heartrender): 1 action, once per turn (the item's `frequency`); the same requirement; `Effect: Demon-Touched Weapon` (`3PiE6Wka0ylO5V1x`): an extra 1d6 bleed with melee Strikes until the end of its next turn; the Captain's text is 1d6+2 and its entry adds a +2 bleed flat modifier to a copy of that effect.
  - Divine Weapon (4 texts: Chelaxian Cleric and Hierophant share one effect, `BWmrfNcFfjvWh8SV`; the other two texts each use the effect their own item links): free action, once per turn (the item's `frequency`), fired by `ownSpellCast` when the spell just finished used a divine spell slot on the creature's own turn; Strikes gain the unholy trait and +1d4 spirit damage, 2d4 against holy creatures, until the end of the turn. Eteleon's "if you are holy or unholy" reads the creature's own traits.
  - Volcanic Purge (Veshumirix, Magma Dragon Adult and Ancient, Magma Archdragon; 4 rows): 1 action; offered only while the named breath (`breath-weapon` for Veshumirix, `pyroclastic-breath` for the dragons) is not recharging and has a legal target; sets a pending entry; the next action the creature uses, if it is that breath, makes each creature that fails (failure or critical failure) its save take persistent fire damage (4d6 Adult and Veshumirix, 5d6 Ancient, 6d6 Archdragon, from each text) plus `Effect: Volcanic Purge` (`7qoZauizAKfPIXeu`, –10 ft status penalty to Speeds while the creature has persistent fire); any other next action clears the pending entry.
- Left out and listed with reasons, never offered: Shackling Cold (the text does not define who is "affected" by a spell, and its two texts differ in duration) and Necrotic Infusion (an ally effect when Harm restores HP to one undead creature).
- A rider not offered after a cantrip, after a Strike or with no cast this turn; a cast on the previous turn does not count (the log's `current` turn only).
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/npc-spell-weapon-riders.mjs`, so the last task runs `update-architecture-docs`. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **Most effects already exist in the compendium, with the rules built in.** Read from the installed `bestiary-effects` pack: `Effect: Demon-Touched Weapon` is a `DamageDice` 1d6 bleed on `melee-strike-damage` (expiry `turn-end`, 1 round); `Effect: Divine Weapon (Chelaxian Cleric)` is a spirit 1d4 `DamageDice`, a `DamageAlteration` that makes it 2d4 against `target:trait:holy` and an `AdjustStrike` adding `unholy`; `Effect: Brimstone Blessing` is `AdjustStrike` `unholy` and `AdjustStrike property-runes returning` (both limited to `item:slug:trident`) plus a 2d6 fire `DamageDice` on `trident-damage`; `Effect: Volcanic Purge` is a `FlatModifier` –10 status to `all-speeds` with predicate `self:condition:persistent-damage:fire`. The plan applies these through `agentSelfEffectSource` (`dungeon-combat.mjs:21428`) rather than rebuilding their rules, and builds module effects only where the compendium cannot serve (Breach, the Captain's +2).
- **Breach cannot use the compendium effect.** Its linked effect (`68oispwYGLUUxjzt`, used by the Pit, Outer Rifts and Abyss items alike) rolls its own `1d20` badge and keys five `DamageDice` rules on the badge with the Outer Rifts table, so the Pit's different table (cold 1-4, fire 5-12, poison 13-16, void 17-20) would be wrong and the system's roll is not the module's seeded one. Each Breach entry instead carries its own table and the module creates an effect with one `DamageDice` rule (`{ key: "DamageDice", selector: "strike-damage", diceNumber: 2, dieSize: "d6", damageType: <rolled> }`), expiry `turn-end`, and names the rolled number and type in a chat line.
- **The returning rune on Brimstone Blessing is carried by the system rule element, nothing to add.** The module has no handling of weapon runes at all (no `returning` anywhere in `scripts/`); the effect's own `AdjustStrike property-runes returning` is applied by the PF2e system on the trident, and the module never models thrown-weapon retrieval, so the entry is kept (not left out). Because every rule is limited to a trident, the entry is offered only when the actor owns a Strike whose item slug is `trident`; otherwise the effect would do nothing.
- **"Last action was a non-cantrip cast" needs one new field on #1688's cast event.** #1688's event for a cast is `{ kind: "cast", name, ... }` and has no spell rank. Task 1 adds `cantrip: boolean` and `rank: number` to `buildEvent` for casts (read from the cast candidate's spell: `rank` and the `cantrip` trait) and `nonCantrip: true` to `lastActionWas`'s accepted fields; a cast with unreadable rank is `nonCantrip: false` (never offered).
- **Divine Weapon as a trigger, not a self entry.** The text is a Trigger ("finishes Casting a Spell using one of their divine spell slots"), so it uses #1699's `ownSpellCast` emitter, whose `ctx` gains `divineSlot: boolean` from `divineSlotCastRecorded` (`agent-feature-state.mjs:248`, the same source #1343's Divine Weapon uses for characters). It is a free def (`free: true`, policy `always`): it never spends the reaction.
- **How persistent fire ends, and the Speed penalty.** The system's persistent-damage condition ends by the flat check at the creature's turn end or by being removed by healing or an effect; the module has no persistent-damage handling of its own. The compendium penalty is predicated on the condition, so it is inert once the condition is gone, but the effect itself has unlimited duration and would revive on any later persistent fire. The plan therefore registers a `deleteItem` hook (next to the existing `Hooks.on("deleteItem", ...)` registrations in `module.mjs`) that, when a condition with slug `persistent-damage` and `system.persistent.damageType === "fire"` is deleted from an actor, removes that actor's module-created `Effect: Volcanic Purge` (flagged `flags.pf2e-dungeon-crawl.volcanicPurge`).
- **Applying persistent fire.** #1672's plan found no helper that adds a persistent-damage condition (only parsing, `npc-ability-parse.mjs:1152`) and has its Flay task create the system's `persistent-damage` condition with `{ persistent: { damageType, formula, dc: 15 } }`. This plan reuses whichever helper that task left in the code; if none exists the worker creates `applyPersistentDamage(target, { damageType, formula, dc })` in `npc-spell-weapon-riders.mjs` and Flay may adopt it.
- **The pending entry.** `setAbilityMemory(combat, combatantId, "volcanic-purge", breathSlug)` (#1672's store, value is the named breath's slug). `castBreathWeaponAndApplyDamage` (`dungeon-combat.mjs:20310`) returns per-target `outcomes`; its caller at the `breathWeapon` candidate branch (`:26419`, which knows `candidate.slug`'s ability) reads the entry, and when the breath slug matches applies the persistent fire and the effect to each target whose outcome is failure or critical failure and clears the entry. At the single funnel after every executed candidate (the `recordLastAction` call, `:26618`), any candidate other than Volcanic Purge itself and the matching breath clears a still-set entry; combat end clears the store (#1672).
- **Volcanic Purge availability.** The offer reuses the breath candidate builder that produces `breathWeapon:<slug>:...` candidates (`agent-candidates.mjs:818`): the entry is offered only when that breath candidate would be available this turn (not on recharge, at least one target); the cost of the breath after it is checked by the normal budget at decision time (a 1-action Purge plus a 2-action breath need three actions, and the offer requires `actionsRemaining >= 1 + breathCost`).
- **Duration wording.** "Until the end of the turn" uses the compendium effects' `turn-end` expiry with the value they carry, created on the creature's own turn exactly as `agentSelfEffectSource` creates other self effects (whose expiry the existing tests already cover); Demon-Touched's "until the end of her next turn" is the effect's own `turn-end`, 1 round.

## Review Focus

- Each rider offered only after a non-cantrip cast as the last action; not after a cantrip, a Strike, a Stride, no cast, or a cast two actions back; offered again after a second cast.
- Breach: d20 boundaries map to the right type for each table (Pit 4/5, 12/13, 16/17; Outer Rifts and Abyss 7/8, 9/10, 11/12, 18/19); the same turn rolls the same value (seeded), another round or another creature may differ; the effect has exactly one 2d6 `DamageDice` of the rolled type and ends at turn end; a chat line names the roll and type.
- Brimstone Blessing: not offered without a trident Strike; the effect applied is the compendium one.
- Demon-Touched: once per turn; ordinary text 1d6 bleed; the Captain's 1d6+2; lasts through the creature's next turn.
- Divine Weapon: fires only for a divine-slot spell on the creature's own turn (not an arcane or innate cast, not a spell cast off-turn), once per turn; the 2d4 applies only against a `holy` target; Eteleon's holy-or-unholy reading uses the creature's own traits.
- Volcanic Purge: not offered with the breath on recharge, no target or too few actions; after it, the named breath applies persistent fire and the effect only to creatures that fail, a success and critical success get neither; any other action (or the Purge twice) clears the pending entry; the persistent fire's end removes the module effect (and a later unrelated persistent fire does not revive a –10 ft penalty).
- The left-out abilities are never offered; a changed description disables its entry; an unreviewed variant fails the audit test.

---

### Task 1: Cast-event fields and the pure module

**Files:**
- Create: `scripts/npc-spell-weapon-riders.mjs`
- Modify: `scripts/creature-events.mjs` (#1688: `buildEvent` for casts gains `cantrip` and `rank`; `lastActionWas` accepts `nonCantrip: true`)
- Test: `tests/npc-spell-weapon-riders.test.mjs` (new), `tests/creature-events.test.mjs` (existing stays green)

**Interfaces:**
- Produces (pure): `rollBreachType(entry, { combatId, round, combatantId }): { roll: number, type: string }` (d20 from `splitmix32(seedFromString(...))`, mapped through `entry.table`: `[{ from, to, type }]`); `breachEffectSource(entry, roll, type): object` (the effect item data: name `Effect: <Breach name>`, one `DamageDice` rule as in the findings, duration `{ unit: "rounds", value: 0, expiry: "turn-end", sustained: false }`, `flags[MODULE_ID].weaponRider = { entryKey, roll, type }`); `validateRiderTable(raw): { entries, problems }`, `matchRiderEntry(entries, item): entry | null`, `loadRiderTable()`, `getRiderTable()`, `setRiderTable(entries)` (shape of `scripts/npc-swallow.mjs`).
- Entry: `{ key, name, descriptionHash, family: "breach" | "linkedEffect" | "divineWeapon" | "volcanicPurge", cost, requirements: Predicate[], frequency?: "item", table?: [...], effectUuid?: string, extraRules?: RuleElement[], purge?: { breathSlug, persistentFormula, persistentType: "fire", effectUuid }, reviewer, fixture: { name, cost, descriptionHash } }`.

- [x] **Step 1: Write failing tests:** every Review Focus boundary of both d20 tables, the seeded roll repeating for equal inputs and varying with the round, `breachEffectSource` shape, the validator rejecting an unknown family or table gap (a d20 value uncovered or covered twice), a cast event with a cantrip or an unreadable rank reading `nonCantrip: false`.
- [x] **Step 2: Run** `npx vitest run tests/npc-spell-weapon-riders.test.mjs tests/creature-events.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the exports and the #1688 event additions.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1700: weapon rider helpers and cast-event rank`.

### Task 2: Reviewed table and slice

**Files:**
- Create: `data/npc-spell-weapon-riders.json`, `data/schema/npc-spell-weapon-riders.schema.json` (shape of `data/schema/npc-swallow-whole.schema.json`), `tests/fixtures/npc-spell-weapon-riders-slice.json`
- Modify: `scripts/npc-spell-weapon-riders.mjs` (`loadRiderTable` reads the data file)
- Test: `tests/npc-spell-weapon-riders-table.test.mjs` (new)

**Interfaces:**
- Produces: one entry per distinct item text of the ten rows named in Global Constraints (the slice is built from the installed pf2e packs, because `tests/fixtures/npc-self-ability-slice.json` has only the self-effect items and not every Divine Weapon or Volcanic Purge text).

- [x] **Step 1: Write failing tests:** each real item matches exactly its entry and a one-word change matches none; every dice figure, effect UUID, table range, persistent formula and breath slug equals the item's text and link; each entry's compendium effect (where `effectUuid` is set) carries the rules the findings list (a mismatch fails); Shackling Cold and Necrotic Infusion have no entry and are asserted in a `LEFT_OUT` list with their reasons; the validator accepts the shipped table.
- [x] **Step 2: Run** `npx vitest run tests/npc-spell-weapon-riders-table.test.mjs`. Expected: FAIL.
- [x] **Step 3: Write the table** from the slice; read each Divine Weapon text for its own linked effect; record in each `reviewer` what the effect already carries.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1700: reviewed spell weapon rider table`.

### Task 3: Offer and apply the riders

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`computeNpcSelfEntries` gains a `riderCandidate(combat, combatant, item)` step before `parseSelfAbility`, beside `swallowCandidate`; `executeNpcSelfCandidate` gains the `weaponRider` branch; the `ownSpellCast` emitter's `ctx` gains `divineSlot`), `scripts/npc-reactions.mjs` (a `divine-weapon` def: `triggers: ["ownSpellCast"]`, `kind: "divineWeapon"`, `free: true`, policy `always`), `tools/npc-self-audit.mjs` (`PARSERS` gains `spellWeaponRider`)
- Test: `tests/dungeon-combat-spell-weapon-riders.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1/2 exports; #1688 `getCreatureLog`, `lastActionWas`; #1699 `collectOwnEventOptions`.
- Produces: `riderCandidate(combat, combatant, item): { entry } | null` and vocabulary entries `family: "weaponRider"` (Breach, Brimstone Blessing, Demon-Touched); `applyNpcWeaponRider(combat, combatant, item, entry): { performed, text, tone }` (Breach: roll, `breachEffectSource`, create, chat line; linked-effect entries: `agentSelfEffectSource` from `fromUuid(entry.effectUuid)` plus `entry.extraRules` merged for the Captain; frequency decremented once; usage card posted).

- [x] **Step 1: Write failing tests:** every Review Focus offer and not-offer case (cantrip, Strike, no cast, no trident for Brimstone, frequency spent), the Breach roll and effect, the Captain's +2 rule, the Divine Weapon trigger (divine slot only, own turn only, once per turn, holy 2d4 through the effect's own rules), a free action not spending the reaction, a stale history aborting with nothing spent.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-spell-weapon-riders.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the offering, the executor and the Divine Weapon def.
- [x] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-npc-self-vocabulary.test.mjs tests/dungeon-combat-npc-self-execution.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1700: offer and apply spell weapon riders`.

### Task 4: Volcanic Purge

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (offering and executor for `family: "volcanicPurge"`; the consumption after `castBreathWeaponAndApplyDamage` at the `breathWeapon` branch; the clear at the post-candidate funnel), `scripts/module.mjs` (the `deleteItem` hook), `scripts/npc-spell-weapon-riders.mjs` (`applyPersistentDamage` only if #1672 left none)
- Test: `tests/dungeon-combat-volcanic-purge.test.mjs` (new)

**Interfaces:**
- Consumes: #1672 `setAbilityMemory`, `getAbilityMemory`, `clearAbilityMemory`; the breath candidate builder's availability for the named breath.
- Produces: the Purge entry (cost 1, summary naming the breath), executor setting `volcanic-purge` to the breath slug, `consumeVolcanicPurge(combat, combatant, breathSlug, outcomes, targets): Promise<{ applied: string[] }>` (persistent fire and the flagged effect on each failed target), the clear rule, and the hook removing the flagged effect when a fire `persistent-damage` condition is deleted.

- [ ] **Step 1: Write failing tests:** the Review Focus Volcanic Purge cases: not offered with the breath recharging, no target or too few actions; after it, the breath applies 4d6 / 5d6 / 6d6 persistent fire and the effect to failures and critical failures only, a success and critical success get neither; another action, or a second Purge, clears the entry; a breath of a different slug does not consume it; the hook removes the module effect when the fire condition is deleted and leaves one with no flag alone; combat end clears the pending entry.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-volcanic-purge.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** it as described in the findings.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-breath*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1700: Volcanic Purge`.

### Task 5: Audit, architecture and release

**Files:**
- Modify: `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS`: the ten built rows leave #1700; Shackling Cold and Necrotic Infusion become `neverOffered` with their reasons), `tests/fixtures/npc-self-ability-audit.json` (regenerated), `docs/architecture.md`, `module.json`
- Test: `tests/npc-self-audit.test.mjs`, `tests/npc-self-parse-coverage.test.mjs`

- [ ] **Step 1: Write failing tests:** the ten rows classify `handledElsewhere`; the two left-out ones keep their reasons.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-audit.test.mjs tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the audit edits; regenerate the golden (`UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`) and review the diff (only these rows move). Run the `update-architecture-docs` skill (new `scripts/npc-spell-weapon-riders.mjs`). Fetch `origin/main` and bump `module.json` past the highest version there. Comment on #1700 listing the left-out abilities.
- [ ] **Step 4: Run** the full suite once: `npx vitest run`. Expected: PASS (later rebases run only the targeted tests above).
- [ ] **Step 5: Commit** `#1700: audit rows, architecture doc and version bump`. Open the PR with "Refs #1700, stays open"; after merge the ticket moves to `verification` for a live playtest of a Breach after a cast and a Magma Dragon's Volcanic Purge breath.
