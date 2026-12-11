# Trigger Abilities Through the Reaction Framework Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI NPCs use Never Fall, Lifedrinker, Thus Always to Tyrants, Numbing Strike, Warded Casting and Pallid Curse when their Trigger happens, as free actions that do not spend the reaction.

**Architecture:** Each ability is a row in the existing `scripts/npc-reactions.mjs` registry (name match, trigger, `kind`, policy `always`, `free: true`) with its numbers in a reviewed table `data/npc-trigger-abilities.json` (pinned per item by `descriptionHash`). Three new triggers (`ownStrikeHit`, `ownSpellCast`, `ownDamageDealt`) are emitted by the executors that already know the result, and the `died` subject filter gains `killedByReactor`. Execution lives in a new `scripts/npc-trigger-abilities.mjs`, called from the existing collector/executor seams in `dungeon-combat.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-trigger-abilities-reaction-framework-design.md` (#1699; tracker #1587)

**Depends on:** #1675's free-action death step (`runFreeDeathCancels`, `kind: "freeCancelDefeat"`; `docs/superpowers/plans/2026-12-10-undying-myth.md`), planned and not yet merged. Task 3 (Never Fall) reuses it; the worker starts Task 1 at once but does not start Task 3 until #1675 has merged, and the dispatcher holds the ticket if it has not.

## Global Constraints

- Every entry is a free action: it runs without calling `markReactionUsed` and without being gated by `getReactionUsed`, so the creature's reaction stays available. Policy `always`.
- Entries (each pinned by `descriptionHash`, the item's own text the source of every number; `@Damage` / `@Check` / `@UUID` in the text cross-checked in the table test):
  - Never Fall (Obrimar): trigger `reducedToZero`; only the first time in a day (a flag `neverFall.usedAt` on the actor holding `game.time.worldTime`, available again 86 400 s later); the defeat is cancelled and the creature stands with 25 HP (the text: "remains standing with 25 Hit Points").
  - Lifedrinker (Balor): trigger `died`, `subject { relation: "any", killedByReactor: true, wasLiving: true, levelAtLeast: 15 }`; regains `(10d8+80)` through `applyNpcSelfHeal`.
  - Thus Always to Tyrants (Fangwood Sentinel Corps): trigger `died` (a creature reduced to 0), `subject { relation: "enemy", killedByReactor: true, levelAtLeastReactor: true }`; once per hour (the item's `frequency` `PT1H`); each ally in a 15-ft emanation of the reactor gets `Effect: Thus Always to Tyrants` (`Compendium.pf2e.bestiary-effects.Item.MMTeeCVAr6rDgYtI`, +1 status to attack rolls, 1 round); each enemy in the same emanation makes a Will DC 18 save, a failure taking an untyped –1 penalty to attack rolls for 1 round.
  - Numbing Strike (Lograsi): trigger `ownStrikeHit`, fired when the reactor's Strike hit a creature that was Off-Guard and dealt damage; the target gets `Effect: Numbing Strike` (`cBxjqExA5RZ4UNAz`, Clumsy 1 and –10 ft status penalty to Speeds, until the end of Lograsi's next turn).
  - Warded Casting (Emaliza Zandivar): trigger `ownSpellCast`; once per round (the item's `frequency`); 20 temporary HP and resistance 20 to one of acid, cold, electricity or fire until the beginning of her next turn; the type is the one that most of the reactor's current detectable opponents can deal with a Strike (`damageTypesForStrike`), ties and no data falling back to fire.
  - Pallid Curse (Sanctum Guardian): trigger `ownDamageDealt`, fired when the reactor dealt void damage to a creature within 30 ft; once per day (the item's `frequency`); the target makes a Fortitude DC 32 save: critical success nothing; success Sickened 1 and `Effect: Pallid Curse (Success)` (`mJCiOTLp9eLxxsjb`, weakness to void 5 until the end of its next turn); failure Sickened 2 and `Effect: Pallid Curse (Failure)` (`iZgvkZJ14Su7jWNE`, weakness to void 5, unlimited); critical failure as failure with weakness to void 10 (the failure effect's weakness value raised to 10 on a copy). The rise-as-undead and revert-to-Dying-3 sentences are reported to the GM as a "not automated" note on every failure or critical failure (as the Gone Dark reignite note is).
- Left out and listed with reasons, each never offered: Recovery (see findings), Absorb Sin (see findings), Chemical Fertilizer and Primal Sink (the module holds neither an alchemical-item activation nor an effect's primal trait), Shelyn's Thanks and Ancestral Response (not evaluable), Warning Hoot and Read the Cards (initiative-timing triggers that never reach `resolveReactions`; Warning Hoot's ally buff also needs #1590, pointer there), Blood Soak and Bloodletting (pointer on #1688), Unleash Psyche, Debilitating Strike and Precise Debilitations (pointer on #1701).
- A beneficial free response is never withheld by a policy; a stale trigger (the creature no longer matches at execution) spends nothing.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/npc-trigger-abilities.mjs`, so the last task runs `update-architecture-docs`. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **Recovery is left out (decided): not answerable.** The Spiral Seal is a `hazard` actor (pf2e kingmaker-bestiary, level 16, hardness 27, HP 106 with `details: "recovery"`) and its data has no broken threshold field (`system.attributes.hp` carries only `max`, `temp`, `value`, `details`). The reaction framework only reacts for agent-controlled creature combatants; a hazard is neither. Not offered, listed.
- **Absorb Sin is left out (decided): the range is readable, the target set is not.** The Atrixyl's `True Sin Scent` item gives "within 60 feet as a precise sense" and ends "the GM ultimately determines which creatures are appropriately sinful", with only "typically sinspawn and certain demons" as a guide. Evaluating "a creature it can smell" would mean inventing a sin test; the module would be applying a house rule. Not offered, listed (the owner may re-open it with a defined creature set).
- **Warded Casting's type choice is evaluable.** `damageTypesForStrike(action)` (`agent-candidates.mjs:49`) returns the damage types of any Strike, so counting detectable opponents (`detectableOpponents`, `dungeon-combat.mjs:2689`) that own a Strike of each of the four types is deterministic. Casters' spell damage is not counted (not readable without casting); that is stated in the code comment, and fire is the fallback.
- **The killer is not known at the death seam.** `applyDefeatIfReducedToZero(target)` (`dungeon-combat.mjs:12031`, 35 call sites) receives only the victim, so `killedByReactor` cannot be read from it. The module already notes per-damage facts in memory for the same reason (`noteCriticalDamage(actor.id, ...)` in `applyDamageWithAllyResistance`, `:6498`). The plan adds `noteDamageSource(targetActorId, { attackerCombatantId, damageTypes, kind })` and `takeDamageSource(targetActorId)` (an in-memory map, cleared on read and at combat end), called immediately before the damage is applied at the executors that know the attacker: both Strike executors (`rollAndApplyStrike` and `rollAndApplyStrikeAtVariant`, `:19138`), `castSpellAndApplySave` (`:19329`) and the NPC ability save-damage executors (the worker greps the callers of `applyBasicSaveDamage`, `:19218`, and covers every one with an attacker combatant in scope). Damage with no note (a hazard, persistent damage) leaves `killedByReactor` false, so a kill the module cannot attribute never fires Lifedrinker. This is the single new piece of shared state.
- **`died` facts.** `collectOtherDeathReactionOptions` (`:12277`) builds `facts` for `subjectMatches` (`npc-reactions-death.mjs:164`); it gains `killedByReactor` (`takeDamageSource(subject.actor.id)?.attackerCombatantId === reactor.id`, read once per death before the loop so every reactor sees the same source), `subjectLevel`, `reactorLevel` and `wasLiving`. `subjectMatches` gains `killedByReactor`, `levelAtLeast` (a number) and `levelAtLeastReactor` (boolean) and `wasLiving`. `alive` filters are not used (the subject is dead).
- **Free means no reaction spend.** `executeOtherDeathReaction` calls `markReactionUsed` first (`:12356`) and the collector skips a reactor whose reaction is used (`:12294`). A def with `free: true` skips both, in the `died` collector and in the new own-event collector; the rest of the pipeline (policy, `resolveReactions`, chat note) is shared. Never Fall instead goes through #1675's `runFreeDeathCancels`, since it cancels a defeat.
- **The three new triggers have emitters, not evaluators.** `ownStrikeHit` and `ownDamageDealt` fire from the same place as `noteDamageSource` (after the damage lands and the HP is re-read: Strike hit, damage above 0, the target's pre-hit Off-Guard state captured before damage). `ownSpellCast` fires once from `castSpellAndApplySave` and from the NPC cast executors after the cast resolves (`executeCastThenStrike`, `:18673`, is one). A new `collectOwnEventOptions(combat, reactor, trigger, ctx)` finds the reactor's rows (`reactionItemsFor(actor)`, def `triggers` includes the trigger) and runs them through `resolveReactions` and the executor table keyed by def id, as the other collectors do.
- **Pallid Curse's undead-rise text.** The failure text makes the target rise as an undead of the GM's choice if it dies cursed and revert to Dying 3 when destroyed. The module has no GM-picks-an-undead step; the sentence stays a note to the GM on every failure (decided, reported to the specifier; the owner may prefer it left out entirely).
- **Frequencies.** Warded Casting (`once per round`), Thus Always (`PT1H`) and Pallid Curse (`once per day`) have a structured `system.frequency`: offered only while `value > 0` and decremented on use (as `executeNpcSelfCandidate`, `dungeon-combat.mjs:22700s`). Never Fall has none, hence its flag.
- **Effects to read, not assume.** The worker reads the rules of each linked effect (Thus Always, Numbing Strike, Pallid Curse x2) in Task 2 and records in the entry's `reviewer` what each already grants; Thus Always's enemy penalty and Pallid Curse's critical-failure weakness 10 are built on copies where the compendium effect does not already carry them.

## Review Focus

- Never Fall: first drop to 0 stands at 25 HP and the reaction is still available; a second drop within the day is a normal defeat; 24 h later it works again; a creature without the item is untouched. #1675's Undying Myth still runs before it.
- Lifedrinker: fires only for the balor's own kill of a living creature of level 15 or higher (level 14 no; an ally's kill no; a construct or undead no; persistent-damage or hazard death, with no recorded source, no); heals (10d8+80) once per kill; the balor's reaction stays usable.
- Thus Always: a kill of an enemy of equal or higher level fires it, a lower-level or ally kill not; once per hour holds; allies in 15 ft get the +1 for 1 round, enemies there save at DC 18 and a failure gives –1.
- Numbing Strike: fires on a hit that dealt damage to an Off-Guard target and not on a miss, a hit with zero damage (fully resisted), or a target that was not Off-Guard before the hit; the effect lasts to the end of Lograsi's next turn.
- Warded Casting: fires after the reactor casts (a spell, not a Strike), once per round, 20 temp HP not lowering a larger value, resistance 20 of the chosen type until her next turn; type choice: opponents with cold Strikes pick cold, none picks fire, a tie picks the earlier of acid, cold, electricity, fire.
- Pallid Curse: fires only for void damage to a creature within 30 ft (31 ft no, fire damage no), once per day; the four save degrees apply the right Sickened value and weakness; a note about the undead rise appears on failure and critical failure only.
- A changed description disables its entry; the listed-out abilities are never offered and an unreviewed variant fails the audit test; a normal reaction (Reactive Strike) is still available after each free entry fires.

---

### Task 1: Pure module, damage-source note, table plumbing

**Files:**
- Create: `scripts/npc-trigger-abilities.mjs`
- Test: `tests/npc-trigger-abilities.test.mjs` (new)

**Interfaces:**
- Produces (pure unless stated): `chooseWardType(opponentStrikeTypes: string[][]): "acid" | "cold" | "electricity" | "fire"` (most opponents with a Strike of that type, ties in that listed order, none → fire); `neverFallAvailable(actor, worldTime): boolean`, `markNeverFall(actor, worldTime): Promise<void>`; `noteDamageSource(targetActorId, { attackerCombatantId, damageTypes, kind }): void`, `takeDamageSource(targetActorId): object | null`, `clearDamageSources(): void` (in-memory map); `validateTriggerTable(raw): { entries, problems }`, `matchTriggerEntry(entries, item): entry | null` (by `descriptionHash` from `npc-prose-table.mjs:36`), `loadTriggerTable()`, `getTriggerTable()`, `setTriggerTable(entries)` (the shape of `scripts/npc-swallow.mjs`).
- Entry: `{ key, name, descriptionHash, trigger, subject?, healFormula?, tempHp?, effects?: [{ uuid, to: "target" | "alliesInEmanation" | "self" }], save?: { stat, dc, enemiesOnly?: boolean }, resistance?: { amount, types, until: "nextTurn" }, frequencyKind: "flag-day" | "item", notes?: string[], reviewer, fixture: { name, cost, descriptionHash } }`.

- [x] **Step 1: Write failing tests:** `chooseWardType` cases (cold majority, none, tie), `neverFallAvailable` at 0 s, 86 399 s and 86 400 s after use, the source map round trip (take clears it, a second take is null, `clearDamageSources` empties), the validator rejects an unknown trigger, a missing hash, a non-numeric DC.
- [x] **Step 2: Run** `npx vitest run tests/npc-trigger-abilities.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the exports above.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1699: trigger-ability helpers and damage-source note`.

### Task 2: Reviewed table, schema and slice fixture

**Files:**
- Create: `data/npc-trigger-abilities.json`, `data/schema/npc-trigger-abilities.schema.json` (shape of `data/schema/npc-swallow-whole.schema.json`), `tests/fixtures/npc-trigger-slice.json`
- Modify: `scripts/npc-trigger-abilities.mjs` (`loadTriggerTable` reads the data file)
- Test: `tests/npc-trigger-abilities-table.test.mjs` (new)

**Interfaces:**
- Produces: the six entries named in Global Constraints (keys `never-fall|obrimar`, `lifedrinker|balor`, `thus-always-to-tyrants|fangwood-sentinel-corps`, `numbing-strike|lograsi`, `warded-casting|emaliza-zandivar`, `pallid-curse|sanctum-guardian`).

- [x] **Step 1: Write failing tests:** each real item in the fixture (copied from `tests/fixtures/npc-self-ability-slice.json`: the six built plus Recovery, Absorb Sin and the listed-out ones that appear in the slice) matches exactly its entry and a one-word change matches none; every heal formula, DC, effect UUID and the 25 HP in the table equals the item's own `@Damage` / `@Check` / `@UUID` / text; Recovery and Absorb Sin have no entry and appear in `LEFT_OUT` with their reasons from the findings; the validator accepts the shipped table.
- [x] **Step 2: Run** `npx vitest run tests/npc-trigger-abilities-table.test.mjs`. Expected: FAIL.
- [x] **Step 3: Write the table** from the fixture texts; read the rules of the four linked effects from the installed pf2e packs and record in each `reviewer` what they already grant (see findings).
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1699: reviewed trigger-ability table`.

### Task 3: Registry rows, new triggers, filters and Never Fall

**Files:**
- Modify: `scripts/npc-reactions.mjs` (`REACTION_TRIGGERS` gains `ownStrikeHit`, `ownSpellCast`, `ownDamageDealt`; six `REACTION_DEFS` rows with `free: true`), `scripts/npc-reactions-death.mjs` (`subjectMatches` gains `killedByReactor`, `levelAtLeast`, `levelAtLeastReactor`, `wasLiving`), `scripts/dungeon-combat.mjs` (`collectOtherDeathReactionOptions` facts and the `free` skips, Never Fall through #1675's `runFreeDeathCancels`)
- Test: `tests/npc-reactions-trigger-abilities.test.mjs` (new), the existing `tests/npc-reactions*.test.mjs` stay green

**Interfaces:**
- Consumes: Task 1 `takeDamageSource`, `neverFallAvailable`, `markNeverFall`; #1675 `runFreeDeathCancels` and `kind: "freeCancelDefeat"`.
- Produces: defs `{ id, label, match: /^<Name>\b/i, triggers: [...], kind, priority, policy: always, free: true, subject? }` with kinds `freeCancelDefeat` (Never Fall), `healOnKill` (Lifedrinker), `killAura` (Thus Always), `ownStrikeEffect` (Numbing Strike), `wardedCasting`, `curseOnDamage`; `subjectMatches(filter, facts)` honouring the four new filter fields (a filter without them behaves exactly as before).

- [x] **Step 1: Write failing tests:** `subjectMatches` for each new field true and false (level 14 versus 15, `levelAtLeastReactor` equal / lower, `killedByReactor` the reactor versus another, `wasLiving` for a construct); each registry row matches only its own item name; `collectOtherDeathReactionOptions` offers Lifedrinker only for the reactor's own recorded kill and a free option does not require an unused reaction; Never Fall cancels the first drop (25 HP, flag set) and not the second.
- [x] **Step 2: Run** `npx vitest run tests/npc-reactions-trigger-abilities.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the rows, filters, facts and the `free` skip (no `markReactionUsed`, no `getReactionUsed` gate for a `free` def); Never Fall's HP write reuses #1675's seam without touching Ferocity's branch.
- [x] **Step 4: Run** the same command plus `npx vitest run tests/npc-reactions*.test.mjs tests/dungeon-combat-death-reactions*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1699: trigger-ability reaction rows and died filters`.

### Task 4: Emit the new triggers and note damage sources

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`noteDamageSource` before each attacker-known damage application listed in the findings; the emitters for `ownStrikeHit`, `ownDamageDealt`, `ownSpellCast`; new `collectOwnEventOptions` and its run through `resolveReactions`)
- Test: `tests/dungeon-combat-own-event-reactions.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1 `noteDamageSource`; Task 3 rows.
- Produces: `collectOwnEventOptions(combat, reactor, trigger, ctx): Option[]` where `ctx` is `{ target, damageTypes, offGuardBefore, damaged, outcome, distanceFeet }`; `emitOwnEvent(combat, reactor, trigger, ctx): Promise<void>` (awaited by the emitting executor after the damage and defeat handling, never throws).

- [x] **Step 1: Write failing tests:** a hit that dealt damage to an Off-Guard target emits `ownStrikeHit`; a miss, zero damage and a non-Off-Guard target do not; void damage to a target at 30 ft emits `ownDamageDealt` and at 31 ft or with fire damage does not; a spell cast emits `ownSpellCast` once; the source is noted before the damage so a kill by the reactor reads `killedByReactor` at the death seam; a hazard-caused death has no source.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-own-event-reactions.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the note calls and emitters at the executors named in the findings; capture the target's Off-Guard state before the damage call.
- [x] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-*strike*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1699: emit own-strike, own-spell and own-damage triggers`.

### Task 5: Execute the abilities

**Files:**
- Modify: `scripts/npc-trigger-abilities.mjs` (executors `executeHealOnKill`, `executeKillAura`, `executeOwnStrikeEffect`, `executeWardedCasting`, `executeCurseOnDamage`, each taking `(args, deps)` as `executeSoulFeast` does in `npc-reactions-death.mjs`), `scripts/dungeon-combat.mjs` (the executor dispatch for the new kinds and their `deps`: `applyNpcSelfHeal`, `rollNpcAbilitySave`, `agentSelfEffectSource`, `createTimedEffectFromRules` from `save-outcome-effects.mjs:63`, `increaseCondition`, `whisperGmContent`)
- Test: `tests/npc-trigger-abilities-execute.test.mjs` (new)

**Interfaces:**
- Produces: each executor returns `{ performed, text, tone, gmNote? }`; every executor re-checks its trigger facts against the live board and returns `{ performed: false }` with nothing spent when they no longer hold, then decrements the item frequency (when `frequencyKind: "item"`) exactly once and posts the usage card.

- [x] **Step 1: Write failing tests:** the Review Focus execution cases per ability: Lifedrinker heal amount and no reaction spent; Thus Always allies get the effect and an enemy fails the DC 18 save and takes –1 while one that passes does not; Numbing Strike applies its effect to the Strike's target; Warded Casting grants 20 temp HP (keeping a larger value) and the chosen resistance effect; Pallid Curse at all four degrees (Sickened 1 / 2, weakness 5 / 5 / 10, the crit-success nothing) with the undead-rise note only on failure and critical failure; frequency used once; a stale trigger aborts with nothing spent.
- [x] **Step 2: Run** `npx vitest run tests/npc-trigger-abilities-execute.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the executors; the emanation selection reuses the ally-buff and enemy-radius helpers the area-heal code already uses (`resolveAreaHealRecipients`, `dungeon-combat.mjs` near `:22800`); the copy-with-changed-weakness for the critical failure is built from the compendium effect's `toObject()` and never mutates the compendium document.
- [x] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-npc-self-execution.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1699: execute trigger abilities`.

### Task 6: Audit, architecture and release

**Files:**
- Modify: `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS`: the six built abilities leave #1699 and classify handled elsewhere via a `triggerAbility` parser; Recovery and Absorb Sin, Chemical Fertilizer, Primal Sink, Shelyn's Thanks, Ancestral Response become `neverOffered` with their reasons; Warning Hoot, Read the Cards, Blood Soak, Bloodletting, Unleash Psyche, Debilitating Strike and Precise Debilitations are re-pointed to #1590 / #1688 / #1701 as the spec lists), `tests/fixtures/npc-self-ability-audit.json` (regenerated), `docs/architecture.md`, `module.json`
- Test: `tests/npc-self-audit.test.mjs`, `tests/npc-self-parse-coverage.test.mjs`

- [x] **Step 1: Write failing tests:** the six built abilities classify `handledElsewhere`; each left-out ability keeps its reason or its owner ticket.
- [x] **Step 2: Run** `npx vitest run tests/npc-self-audit.test.mjs tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the audit edits; regenerate the golden (`UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`) and review the diff (only these rows move). Run the `update-architecture-docs` skill (new `scripts/npc-trigger-abilities.mjs`, new imports in `dungeon-combat.mjs`). Fetch `origin/main` and bump `module.json` past the highest version there. Comment on #1699 listing every left-out ability and its reason.
- [x] **Step 4: Run** the full suite once: `npx vitest run`. Expected: PASS (later rebases run only the targeted tests above).
- [x] **Step 5: Commit** `#1699: audit rows, architecture doc and version bump`. Open the PR with "Refs #1699, stays open"; after merge the ticket moves to `verification` for a live playtest of Lifedrinker (balor kills a level 15+ creature) and Never Fall.
