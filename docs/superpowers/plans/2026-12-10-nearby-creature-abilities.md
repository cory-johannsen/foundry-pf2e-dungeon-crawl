# NPC Nearby-Creature Abilities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI NPCs use Feed on Despair, Consume Essence, Drink Emotions, Blood in the Water and Turkek's Siphon Blood with their real "a nearby creature is in some state" requirements, heals and riders.

**Architecture:** A pure module `scripts/npc-nearby-creature.mjs` (the `creatureNear` filters, nearest-target choice, table validation and matching) plus a reviewed table `data/npc-nearby-creature-abilities.json` pinned per item by `descriptionHash`. Entries carry their requirement predicate explicitly, so the requirement grammar is untouched. `computeNpcSelfEntries` / `executeNpcSelfCandidate` in `scripts/dungeon-combat.mjs` carry a `nearbyCreature` family beside `swallowWhole`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-nearby-creature-abilities-design.md` (#1687; tracker #1586)

## Global Constraints

- `creatureNear { within, relation: "enemy" | "any", filter, auraSlug? }`, distance footprint-aware (`pf2eDistanceFeet`, as `enemyWithin` measures), never the actor itself. `auraSlug` replaces `within` by the radius of the actor's own `Aura` rule with that slug.
- Filters (one per predicate): `states` (any of condition slugs plus the reserved `fear-effect`, via `underFearEffect`), `emotionEffect` (an effect item carrying the `emotion` trait), `persistentDamage: "bleed"` (a `persistent-damage` condition whose `system.persistent.damageType` is `bleed`; an expired one is gone from the actor, so it fails), `traitOrName { trait, name }` (the actor has the trait, or its name includes `name`, case-insensitive).
- Entries (each pinned by `descriptionHash`, wording as written):
  - Feed on Despair (Dread Wisp): 1 action; enemy within 15 ft with `states: ["fear-effect","drained","dying"]`; user regains 2d8 (only offered when hurt); the nearest such creature takes 3d8 void, basic Fortitude DC 25; the item's own once-per-round frequency. The "Gone Dark reignites" clause keeps the existing "not automated" GM note.
  - Consume Essence (Spitting Sawfly): 1 action; relation `any`, within 5 ft, `traitOrName { trait: "wood", name: "coiled conifer" }`; user regains 5d6 (only when hurt); a target matched by the wood trait makes a Fortitude DC 29 save (failure Drained 1, critical failure Drained 2, success nothing); a target matched only by the name (the conifer's sap) takes no save; the item's own once-per-day frequency.
  - Drink Emotions (Unfeeling Empath): 1 action; enemy within 20 ft with `emotionEffect`; user regains 1d4 (only when hurt) and gets `Effect: Drink Emotions` (`Compendium.pf2e.bestiary-effects.Item.wL4QI1h4YvdHoOuG`, 3 rounds); not offered while that effect is active.
  - Blood in the Water (Ulat-Kini Scout): free action; relation `any`, within 30 ft, `persistentDamage: "bleed"`; 9 temporary HP (never lowering a larger value) and `Effect: Blood in the Water` (`Compendium.pf2e.bestiary-effects.Item.gnD8X7SpMaHet941`, +4 status to Strike damage until its next turn).
  - Siphon Blood (Turkek): 2 actions; relation `any`, `auraSlug: "sanguine-aura"`, `persistentDamage: "bleed"`; user regains 7 (only when hurt).
- Rider target: the nearest matching creature, ties by lowest current HP, then by id. Abilities with no rider on the creature only need one to exist.
- Temp HP never lowers an existing larger value. An item's own `system.frequency` is decremented on use through the existing executor path.
- Left out and listed with reasons, each never offered: Consume Confusion (extends another creature's Confused duration), Feed on Magic (3 texts: a spell-cast interception; "who can cast spells" is undefined), Junth Rundel's Siphon Blood (an item state the module lacks), Feed on Sorrow (2 texts; see findings).
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/npc-nearby-creature.mjs`, so the last task runs `update-architecture-docs`. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **Turkek's aura radius: 30 ft, confirmed.** Turkek's `Sanguine Aura` item (`packs/generated-creature-art/_source/DqjgKUlxPKEJmxNO.json`, compiled from the quest-for-the-frozen-flame bestiary) carries the rule `{ key: "Aura", radius: 30, slug: "sanguine-aura" }`. The entry stores the slug and the evaluator reads the radius from the actor's own rule at use time (no hard-coded 30); a missing rule fails closed. Junth Rundel's text is a different ability and stays out.
- **Blood in the Water can be offered at turn start: yes, as "no action spent yet this turn".** The text is "begins their turn within 30 feet". An agent's first decision of a turn is exactly turn start, and `getAgentTurnState(combat, combatantId)` (`dungeon-combat.mjs:10829`) has `lastAction === null` and `actionsRemaining === MAX_ACTIONS_PER_TURN` until something is done, so the entry is offered only while both hold (a free action taken first, such as this one, then makes it unavailable again via the effect-active check). The entry carries `{ turnStartOnly: true }`; `computeNpcSelfEntries` reads the turn state for it. It is not left out.
- **Feed on Sorrow is ticketed to #1687 in the audit but not in the spec.** `tools/npc-self-audit.mjs:310` points "Feed on Sorrow" (Popobawa, Ndede) at #1687; the spec does not model it (it heals 10 per enemy with a listed condition within a 30 ft emanation, a per-creature count, a different shape). The plan lists it as left out and the final task comments on #1687 so a follow-up ticket is filed and the audit pointer is re-pointed at it (the reporter files it; the worker does not invent a ticket number).
- **Consume Essence's save depends on how the target matched.** The text says "a targeted creature must attempt a save", while a coiled conifer is consumed for its sap. A creature matched by the `wood` trait gets the save; a match by name alone is the sap and gets none. The worker confirms against the real Coiled Conifer item (traits) in Task 2 and records the result in the entry's `reviewer` note; if a conifer carries the wood trait it is saved against like any other wood creature, which is the conservative reading.
- **Why not `parseSelfAbility`.** Feed on Despair parses as `selfHeal` today only when its requirement reads; the audit shows it blocked (`requirementPredicate`), and the rider damage is not parsed at all. All five are recognized from the table before `parseSelfAbility`, as `swallowCandidate` is (`dungeon-combat.mjs:8970`), so no ability is offered twice.
- **Evaluator context.** `npcSelfRequirementHolds(predicate, actor, opponents)` (`dungeon-combat.mjs:8171`) gets a fourth `ctx = {}` argument carrying `{ nearby }` (the list the pure module builds). #1686's plan adds the same fourth argument for `{ turnState, ... }`; whichever merges second merges the two fields into one object and does not add a fifth parameter.
- **Executor helpers reused:** `applyNpcSelfHeal(combatant, item, descriptor)` (`:21680`, descriptor `{ params: { formula } }`), `rollNpcAbilitySave(combatant, target, item, { save, dc, traits: [], rollOptions: [] })` (`:24865`), `applyBasicSaveDamage(damageRoll, outcome, target)` (`:19218`), `agentSelfEffectSource(combatant, item, effect, target)` (`:21428`), `target.actor.increaseCondition(slug, { value })` (as `applyNpcSwallowWhole`), the temp HP write of `:18732`. Blood in the Water's compendium effect may already carry a `TempHP` rule; the worker checks the effect's rules in Task 4 and grants the 9 temp HP directly only when the effect does not.

## Review Focus

- Each filter true and false: a creature at 15 ft versus 20 ft (Feed on Despair), an ally versus an enemy (`relation: "enemy"`), a Frightened/Drained/Dying enemy versus a healthy one, a bleed condition versus an expired (removed) one and a persistent fire one, a large creature whose footprint edge is in range while its centre is not.
- Turkek: a bleeding creature inside 30 ft offers it, one at 35 ft does not, an actor with no `sanguine-aura` rule never offers it.
- Blood in the Water: offered with nothing done yet this turn; not offered after a Stride or Strike, or while its effect is already active; temp HP 9 does not lower an existing 12.
- Feed on Despair and Consume Essence at full HP are not offered (no heal to gain); Drink Emotions likewise; once-per-round / once-per-day exhausted: not offered, the use is decremented once.
- Nearest-match tie-break: two equally distant candidates pick the lower HP, then the lower id, deterministically; the rider (damage or Drained) lands on that creature only; a target that moves out of range or loses the state between offer and execution aborts with nothing spent.
- Basic save results for Feed on Despair: critical success none, success half, failure full, critical failure double; Consume Essence: failure Drained 1, critical failure Drained 2, success none, a sap-only match no save.
- A changed description disables its entry (hash pin); the left-out rows are never offered and an unreviewed variant fails the audit test.

---

### Task 1: Pure module — predicate filters, target choice, table plumbing

**Files:**
- Create: `scripts/npc-nearby-creature.mjs`
- Test: `tests/npc-nearby-creature.test.mjs` (new)

**Interfaces:**
- Produces (all pure, exported):
  - `matchesCreatureFilter(filter, actor): boolean`
  - `nearbyCreaturesFor(predicate, self, creatures): NearbyHit[]` where `creatures: { id, actor, name, distanceFeet, isEnemy, hp }[]`, `self: { id, actor }` and `NearbyHit` is the matching creature plus `matchedBy: "trait" | "name" | null`; applies `relation`, the radius (`predicate.within`, or `auraRadiusFeet(self.actor, predicate.auraSlug)`, fail-closed `[]` when absent) and the filter; never returns `self`.
  - `auraRadiusFeet(actor, auraSlug): number | null` (reads the `Aura` rule with that slug from the actor's items' `system.rules`)
  - `pickNearest(hits): NearbyHit | null` (distance, then lowest `hp`, then `id`)
  - `validateNearbyTable(raw): { entries, problems }`, `matchNearbyEntry(entries, item): entry | null` (by `descriptionHash` from `npc-prose-table.mjs:36`), `loadNearbyTable()`, `getNearbyTable()`, `setNearbyTable(entries)` (the shape of `scripts/npc-swallow.mjs` / `npc-prose-table.mjs`).
- Entry: `{ key, name, descriptionHash, cost, requirements: [creatureNear], turnStartOnly?: boolean, healFormula?: string, rider?: { kind: "basicSaveDamage", formula, damageType, save, dc } | { kind: "saveCondition", save, dc, condition, failureValue, criticalFailureValue, saveOnlyWhenMatchedBy: "trait" } , effectUuid?: string, tempHp?: number, reviewer, fixture: { name, cost, descriptionHash } }`.

- [x] **Step 1: Write failing tests** for the Review Focus filter cases with stub actors (conditions via `actor.conditions`, effects via `actor.itemTypes.effect`, a stub `Aura` rule item): `states` including `fear-effect`, `emotionEffect`, `persistentDamage: "bleed"` (true for bleed, false for fire persistent, false when absent), `traitOrName` (trait hit, name hit, neither; `matchedBy` set), `relation` enemy versus any, `within` boundary 15 true / 15.1 false, `auraSlug` (radius 30 read from the rule; no rule → `[]`), self excluded; `pickNearest` ties (distance, then HP, then id; empty → null); the validator rejects an unknown rider kind, a missing hash, a non-`creatureNear` requirement, a `creatureNear` with neither `within` nor `auraSlug`.
- [x] **Step 2: Run** `npx vitest run tests/npc-nearby-creature.test.mjs`. Expected: FAIL (module missing).
- [x] **Step 3: Implement** the exports above in `scripts/npc-nearby-creature.mjs`; reuse `descriptionHash` from `./npc-prose-table.mjs`. `underFearEffect` lives in `dungeon-combat.mjs` and is not importable there without a cycle, so the module takes it as `matchesCreatureFilter(filter, actor, { underFearEffect })` and the caller passes the existing function.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1687: nearby-creature predicate filters and table plumbing`.

### Task 2: Reviewed table, schema and slice fixture

**Files:**
- Create: `data/npc-nearby-creature-abilities.json`, `data/schema/npc-nearby-creature-abilities.schema.json` (shape of `data/schema/npc-swallow-whole.schema.json`), `tests/fixtures/npc-nearby-slice.json`
- Modify: `scripts/npc-nearby-creature.mjs` (`loadNearbyTable` reads the data file)
- Test: `tests/npc-nearby-creature-table.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1's `validateNearbyTable`, `matchNearbyEntry`.
- Produces: the five entries named in Global Constraints, keys `feed-on-despair|dread-wisp`, `consume-essence|spitting-sawfly`, `drink-emotions|unfeeling-empath`, `blood-in-the-water|ulat-kini-scout`, `siphon-blood|turkek`.

- [ ] **Step 1: Write failing tests:** each real item in the fixture (copied from `tests/fixtures/npc-self-ability-slice.json`: the five above plus Consume Confusion, both Feed on Magic texts, Feed on Sorrow, and a stand-in for Junth Rundel's Siphon Blood) matches exactly its entry and a one-word change to the description matches none; the heal formulas equal the item's `@Damage[...[healing]]` (2d8, 5d6, 1d4, 7); the save DCs equal the item's `@Check` (25, 29) and the rider damage equals `3d8[void]`; the effect UUIDs equal the item's `@UUID` links; each left-out item has no entry and is asserted in a `LEFT_OUT` list with its reason; the validator accepts the shipped table with zero problems.
- [ ] **Step 2: Run** `npx vitest run tests/npc-nearby-creature-table.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Write the table** by reading each fixture text (cost 1 / 1 / 1 / 0 / 2; Blood in the Water `turnStartOnly: true`); confirm the real Coiled Conifer's traits against the pf2e packs and note the result in Consume Essence's `reviewer`; confirm Blood in the Water's effect rules (does it carry a `TempHP` rule) and record it in that entry's `reviewer` and in a `tempHpFromEffect: boolean` field the executor reads.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1687: reviewed nearby-creature ability table`.

### Task 3: Offer the entries

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`npcSelfRequirementHolds` gains `ctx = {}` and a `creatureNear` case reading `ctx.nearby`; `computeNpcSelfEntries` gains a `nearbyCandidate` step before `parseSelfAbility`, next to `swallowCandidate`), `tools/npc-self-audit.mjs` (`PARSERS` gains `nearbyCreature: (item) => matchNearbyEntry(getNearbyTable(), item)`)
- Test: `tests/dungeon-combat-npc-nearby-vocabulary.test.mjs` (new), `tests/npc-self-parse-coverage.test.mjs` (counts)

**Interfaces:**
- Consumes: Task 1 `nearbyCreaturesFor`, `pickNearest`, `matchNearbyEntry`, `getNearbyTable`.
- Produces: `async function nearbyCandidate(combat, combatant, item): { entry, hit } | null` in `dungeon-combat.mjs` (re-resolved live by the executor too), and vocabulary entries `{ itemId, slug, name, family: "nearbyCreature", cost, traits, hpFraction, tier: 2, effectSummary, durationLabel, frequencyLabel, targetId, affectedIds, summary }` where `targetId` is the picked creature's id (`null` for abilities with no rider on it).

- [ ] **Step 1: Write failing tests** (stub combat/combatants as `dungeon-combat-npc-self-vocabulary.test.mjs` does): every Review Focus offer/not-offer case (range, ally versus enemy, states, bleed present/expired, Turkek aura present/absent, full-HP not offered for the heal entries, frequency spent, cost above `actionsRemaining`, Blood in the Water offered only with no action taken this turn and not while its effect is active) and the tie-break picking the same target twice.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-nearby-vocabulary.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `nearbyCandidate`: build the `creatures` list from every living combatant but the actor (`isEnemy` from `combatantOpponents`, `distanceFeet` from `pf2eDistanceFeet(combatant.token, c.token, gridSize, gridDistanceFt)`), run `nearbyCreaturesFor` with the entry's predicate passing `underFearEffect`, read the turn state through `getAgentTurnState` only when `entry.turnStartOnly`. Keep the `descriptor.frequency` / `isAbilityRecharged` / cost gates the same as the swallow step. Update the audit test's offered/not-offered counts and add the five abilities' rows to the handled set; regenerate the golden with `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs` and review the diff (only these five rows move, from `requirementPredicate` to `handledElsewhere`).
- [ ] **Step 4: Run** `npx vitest run tests/dungeon-combat-npc-nearby-vocabulary.test.mjs tests/npc-self-parse-coverage.test.mjs tests/npc-self-audit.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1687: offer nearby-creature abilities`.

### Task 4: Execute the entries

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeNpcSelfCandidate` gains the `nearbyCreature` branch; new `applyNpcNearbyCreature(combat, combatant, item, entry, candidate)`)
- Test: `tests/dungeon-combat-npc-nearby-execution.test.mjs` (new)

**Interfaces:**
- Consumes: Task 3 `nearbyCandidate`; the helpers named in the planner findings.
- Produces: `applyNpcNearbyCreature(...) : { performed, healed?, text, tone, target?, gmNote? }`, same result shape as `applyNpcSelfHeal`.

- [ ] **Step 1: Write failing tests** (injected fakes as `dungeon-combat-npc-self-execution.test.mjs`): Feed on Despair heals 2d8 and applies basic-save damage to the nearest creature at each of the four degrees; Consume Essence failure → Drained 1, critical failure → Drained 2, success nothing, a name-only match no save; Drink Emotions heals and creates the effect on the user once; Blood in the Water sets temp HP 9 (keeps a larger 12) and creates the effect (and does not double-grant when the effect carries `tempHpFromEffect`); Turkek heals 7; a target gone or no longer matching at execution time → `{ performed: false }` with nothing spent and the frequency untouched; frequency decremented exactly once; the usage card posted; Feed on Despair's GM note about the Gone Dark reignite clause is present.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-nearby-execution.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `applyNpcNearbyCreature`: re-resolve through `nearbyCandidate` and require the live target id to equal `candidate.targetId`; heal through `applyNpcSelfHeal` with `{ params: { formula: entry.healFormula } }`; apply the rider (`basicSaveDamage`: roll the formula as a DamageRoll the way the other basic-save callers at `dungeon-combat.mjs:18461` do, save via `rollNpcAbilitySave`, then `applyBasicSaveDamage`; `saveCondition`: save, then `target.actor.increaseCondition`); create the effect with `agentSelfEffectSource`; write temp HP as `:18732` does. The shared tail of `executeNpcSelfCandidate` (usage card, frequency decrement, recharge) is reused, not copied.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-npc-self-execution.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1687: execute nearby-creature abilities`.

### Task 5: Audit rows, listed ability pointers, docs and version

**Files:**
- Modify: `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS`: remove the five modeled abilities; keep Consume Confusion, Feed on Magic as `neverOffered` with their reasons; re-point Feed on Sorrow once its ticket exists), `tests/fixtures/npc-self-ability-audit.json` (regenerated), `docs/architecture.md`, `module.json`
- Test: `tests/npc-self-audit.test.mjs`, `tests/npc-self-parse-coverage.test.mjs`

- [ ] **Step 1: Write failing tests:** the five abilities are no longer ticketed to #1687 and classify `handledElsewhere`; the left-out abilities keep their `neverOffered` reasons (Junth Rundel's Siphon Blood is told apart from Turkek's by the description hash, not the name).
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-audit.test.mjs tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the audit edits; regenerate the golden (`UPDATE_NPC_SELF_AUDIT=1 ...`) and review the diff. Comment on #1687 listing Feed on Sorrow (2 texts) as uncovered so the reporter files its follow-up. Run the `update-architecture-docs` skill (new `scripts/npc-nearby-creature.mjs` and its imports) and apply its diff to `docs/architecture.md`. Fetch `origin/main` and bump the `module.json` patch version past the highest number there.
- [ ] **Step 4: Run** the full suite once: `npx vitest run`. Expected: PASS (one full run for the branch; later rebases only run the targeted tests above).
- [ ] **Step 5: Commit** `#1687: audit rows, architecture doc and version bump`. Open the PR with "Refs #1687, stays open" (no closing keyword); the ticket moves to `verification` after merge for a live playtest of Feed on Despair and Blood in the Water.
