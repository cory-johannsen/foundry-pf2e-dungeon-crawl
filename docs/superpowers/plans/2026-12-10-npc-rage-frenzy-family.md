# NPC Rage and Frenzy Family Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI NPCs use Rage, Tainted Rage, Celestial Rage, Armag's Rage, Badger Rage, Ruinous Rage, Tempest Rage, Divine Frenzy, Renewed Vigor and the Drunken Brawler's Drunken Rage with their real numbers, restrictions and end conditions.

**Architecture:** A reviewed table `data/npc-rage-abilities.json` (hand-entered numbers, pinned per item by `descriptionHash`) and a new pure module `scripts/npc-rage.mjs` (validation, matching, the marker's rule elements, end-condition predicates). `scripts/dungeon-combat.mjs` offers and runs a `rage` self family beside `swallowWhole` (`computeNpcSelfEntries` / `executeNpcSelfCandidate`), creates a `module-rage` marker effect through `createTimedEffectFromRules`, and ends it through one `endRage` funnel. The concentrate ban is a candidate filter at the choke point near `dungeon-combat.mjs:15022`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-npc-rage-frenzy-family-design.md` (#1668; tracker #1584)

## Global Constraints

- The marker slug is `module-rage`, never `rage`, so an item's own `self:effect:rage` rules cannot fire beside it. The marker lasts 1 minute (`durationSeconds: 60`) through normal effect expiry.
- Temp HP is granted as the larger of the current value and the entry's (it does not stack). An exit removes the marker and only the temp HP the rage granted: if the actor's temp HP is at most what the rage granted it becomes 0, and a larger value from another source is left alone.
- End conditions are a closed set: `duration`, `noPerceivedEnemies` (checked at the start of the creature's turn and after each of its actions, through the existing visibility helper; the approximation is flagged for owner review), `unconscious`, `combatEnd`. Every exit goes through `endRage`: marker removed, granted temp HP removed, Fatigued applied when the entry says `fatiguedAfter`, cooldown started.
- Cooldown through `setAbilityRecharge(combat, combatantId, slug, formula)` (`dungeon-combat.mjs:3432`, formula rolled in rounds): 1 minute is `"10"`; Tempest Rage's 1d10 minutes is `"1d10*10"`.
- `noVoluntaryStop` entries generate no Dismiss entry; the others get one (the form Dismiss pattern in `npc-prose-abilities.mjs`).
- Concentrate ban: drops concentrate-trait actions except Seek and rage-trait actions; Divine Frenzy also allows Casting a Spell. "Isn't Fatigued or raging" is read with #1858's predicates (`notHasCondition:fatigued`) plus "no live `module-rage` marker".
- Left out, listed in the audit with the missing requirement and owned by #1586: Fanatical Frenzy (4 rows, "has taken damage"), the Drunkard's Drunken Rage ("is drunk", ends on sobering), Scent of Blood. A pointer comment goes on #1586. Not here: Blood Frenzy and Poison Frenzy (#1669).
- The completeness rule applies: every row of an accepted ability either has an entry or is listed in the audit with its missing mechanic.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/npc-rage.mjs`, so the last task runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **25 distinct item texts** across the accepted abilities (the fixture slice `tests/fixtures/npc-self-ability-slice.json` has them, 711 entries in all; `npc-self-ability-audit.json` has the 42 in-scope rows: Rage 15, Fanatical Frenzy 5, Drunken Rage 3, Tainted Rage 3, and the single-ability ones). The slice stores every item's `rules` as an empty list, so the rule-element cross-check cannot run on it: Task 2 creates `tests/fixtures/npc-rage-slice.json` from the pack JSON (`/home/cjohannsen/pf2e-data/packs/pf2e/*-bestiary*/<creature>.json`, the item entries with their `system.rules`).
- **The texts vary in the ways the spec lists.** Temp HP is a number (3 to 30), a formula ("level plus Constitution modifier": Charau-ka Butcher, Orc Raider) or absent (Badger Rage, Ruinous Rage, Armag's Rage); damage is "additional N with melee Strikes/weapons" (Villamor, Hryngar, Recon Scout, Zashathal, Kharostan), per-weapon (Kargstaad: 12 thrown rocks, 6 hatchets), electric dice (Akki: +6 electricity melee; Tempest Rage 1d4), absolute (Badger Rage: AC 17, jaws 1d8+8, claw 1d6+6; Ruinous Rage: AC 27, spear 2d6+15 plus 2d6 persistent bleed; Villamor: AC 33); AC is a delta (-1, Armag -1 plus +6 damage) or absolute; Celestial Rage adds weakness unholy 10, +10 ft Speed and a spell-cast condition on the temp HP; Hryngar/Recon Scout add +10 ft Speed; Divine Frenzy is -2 Perception and Will, +2 spell DC and spell attack, Casting a Spell allowed; Ragewight 3-6 and Renewed Vigor are bare (temp HP, damage, AC; Renewed Vigor only 12 temp HP, no rage). The worker reads each text and enters numbers by hand; nothing is parsed.
- **Entry numbers vs the item's own rules:** the cross-check compares only what both carry (`rageTempHP` value, the AC delta, damage bonuses) and fails on a mismatch; an absolute value in the text with only a delta in the rules (Villamor Koth, Giant Badger) is cross-checked on the delta alone.
- **Plumbing already present:** the table-family branch pattern is `swallowCandidate` in `computeNpcSelfEntries` (`dungeon-combat.mjs:8965`) and `executeNpcSelfCandidate` (`:22600`); the marker comes from `createTimedEffectFromRules` (`save-outcome-effects.mjs:63`); the form end funnel to copy is `endForm`/`onFormEffectDeleted`/`endForms` (`npc-prose-execute.mjs:82-105`, called at `dungeon-combat.mjs:22811` for combat end); the requirement predicate evaluator is `npcSelfRequirementHolds` (`:8171`); temp HP is `system.attributes.hp.temp` (set the same way `dungeon-combat.mjs:18736` does).
- **Concentrate ban chain.** #1554 (`dropFormRestricted`) and #1664 (`dropSpeechRestricted`) wrap the same choke point. This plan adds `dropRageRestricted(candidates, actor, itemOf)` as its own wrapper and shares their `itemOf` helper if either has merged; it does not depend on them.

## Review Focus

- Rage ends by each condition (duration expiry, no perceived enemies at turn start and after an action, unconscious, combat end): marker gone, temp HP the rage granted gone and a larger foreign temp HP kept, Fatigued applied exactly when `fatiguedAfter`, cooldown running.
- A second Rage while the marker lives, or while Fatigued: not offered. Offered again after the cooldown (10 rounds; Tempest Rage's rolled value).
- Temp HP 12 granted to an actor already holding 15: it stays 15, the record notes `grantedTo: 0`, and the exit leaves the 15 alone. An actor holding 4 gets 12 and the exit sets 0 (or leaves a larger value gained since).
- The concentrate ban: a concentrate action (not Seek, not rage-trait) is dropped while raging; Seek and a Strike are kept; Divine Frenzy keeps Casting a Spell; a missing trait list is kept.
- `noVoluntaryStop` (Charau-ka Butcher, Orc Raider, Villamor): no Dismiss entry; Rage without it: Dismiss offered.
- An item whose text changed: that entry only is disabled (hash pin); a new unreviewed rage variant fails the audit test.
- Combat ends mid-rage, or the creature is defeated: marker and temp HP cleaned, no Fatigued applied after combat end.

---

### Task 1: Pure module, schema and validator

**Files:**
- Create: `scripts/npc-rage.mjs`, `data/schema/npc-rage-abilities.schema.json` (copy the shape of `data/schema/npc-swallow-whole.schema.json`)
- Test: `tests/npc-rage.test.mjs`

**Interfaces:**
- Entry shape: `{ key, name, descriptionHash, cost, requirements: Predicate[], tempHp: number | { formula: "level+con" } | null, ac: { delta?: number, absolute?: number } | null, speedBonusFeet?: number, damage?: Array<{ applies: "melee" | "strike" | "weapon", weaponMatch?: string, bonus?: number, dice?: { formula, type }, persistent?: { formula, type } }>, absoluteStrikes?: Array<{ weaponMatch, formula }>, weakness?: Array<{ type, value }>, modifiers?: Array<{ selector, type, value }>, concentrateBan: "none" | "exceptSeekAndRage" | "exceptSeekRageAndCast", noVoluntaryStop: boolean, endsWhen: Array<"duration" | "noPerceivedEnemies" | "unconscious" | "combatEnd">, durationSeconds: number, fatiguedAfter: boolean, cooldown: string | null, reviewer: string }`.
- `validateRageTable(raw): { entries, problems }`, `loadRageTable()`, `getRageTable()`, `setRageTable(entries)`; `rageEntryFor(item, table): entry | null` (name plus `descriptionHash`).
- `rageMarkerRules(entry): RuleElement[]`: the FlatModifier / Weakness / BaseSpeed rule elements for the marker. They carry no predicate on `self:effect:rage` (the marker is its own effect, so its rules are always active while it lives).
- `grantedTempHp(entry, actor): number`; `applyTempHp(current, grant): { next, grantedTo }` (`next = max(current, grant)`; `grantedTo` is `grant` when it raised the value and `0` when it did not, and is recorded on the marker for the exit); `tempHpAfterRage(current, record): number` (`0` when `record.grantedTo > 0` and `current <= record.grantedTo`, else `current`).
- `rageEnds({ entry, record, now, enemiesPerceived, unconscious, combatEnded }): "duration" | "noPerceivedEnemies" | "unconscious" | "combatEnd" | null`, honoring `entry.endsWhen`.
- `concentrateBanDrops(entry, item): boolean`: true for a concentrate-trait item that is not Seek and not rage-trait (and, for `exceptSeekRageAndCast`, not Casting a Spell); false for a missing trait list.

- [x] **Step 1: Write failing tests:** the validator accepts a full entry and rejects an unknown end condition, a missing hash, a negative number and `endsWhen` without `duration`; `applyTempHp` for current below, equal and above the grant; `tempHpAfterRage` removes a rage's own temp HP and keeps a larger foreign value; `rageEnds` for each condition and for one the entry does not list; `concentrateBanDrops` for Seek, a rage-trait action, a concentrate spell cast (Divine Frenzy allowed, others dropped), a missing trait list; `rageMarkerRules` builds the AC delta, the damage bonus and the Speed bonus for a sample entry.
- [x] **Step 2: Run** `npx vitest run tests/npc-rage.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the module (hand validator mirroring the schema; the loader fetches `data/npc-rage-abilities.json` like the carry/swallow loaders).
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1668: rage table module`.

### Task 2: The table, the slice and the cross-check

**Files:**
- Create: `data/npc-rage-abilities.json`, `tests/fixtures/npc-rage-slice.json`
- Test: `tests/npc-rage-table.test.mjs` (hash pins and audit), `tests/npc-rage-crosscheck.test.mjs`

**Interfaces:**
- One entry per distinct item text of the accepted abilities (25 texts; Fanatical Frenzy, the Drunkard's Drunken Rage and Scent of Blood are not entries). `key`: `<ability-slug>|<creature-slug>`; `descriptionHash` from `descriptionHash(item.system.description.value)`; `reviewer` states the text was read against the real item.
- `npc-rage-slice.json`: `{ source, entries: [{ pack, actor, name, item }] }` for every accepted row, copying each item including its real `system.rules`.

- [x] **Step 1: Write failing tests:** the table validates; every slice item matches exactly one entry and a one-word text change does not; the slice has no accepted-ability item without an entry (completeness) and the three left-out abilities have none; the cross-check passes for each entry against its item's own rules where both carry the value and reports the entry, field and both values on a mismatch.
- [x] **Step 2: Run** `npx vitest run tests/npc-rage-table.test.mjs tests/npc-rage-crosscheck.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement:** extract the slice from the pack JSON, then hand-enter the entries from each real text (the findings list the variation). Where an item's rules disagree with its text, the text wins and the disagreement is noted in `reviewer`.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1668: reviewed rage table and slice`.

### Task 3: Offer, start and cooldown

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`computeNpcSelfEntries`, `executeNpcSelfCandidate`; a private `rageCandidate(combat, combatant, item)` beside `swallowCandidate`)
- Test: `tests/npc-rage-offer.test.mjs` (new)

**Interfaces:**
- `rageCandidate(combat, combatant, item): { descriptor, entry } | null`: null unless the table has an entry for the item, `isAbilityRecharged` holds, every `entry.requirements` holds through `npcSelfRequirementHolds`, the actor is not Fatigued and has no live `module-rage` marker. The self entry has `family: "rage"`, `cost: entry.cost`, `entryKey`.
- Execution: re-resolve live; grant temp HP (`applyTempHp`, written to `system.attributes.hp.temp`); create the marker through `createTimedEffectFromRules(combatant, item, combatant, rageMarkerRules(entry), entry.durationSeconds, { name: "Rage (module)", flags })` with `flags[MODULE_ID].rage = { entryKey, itemId, grantedTo, startedRound, slug: "module-rage" }`; post the item's usage card; return `{ performed: true }`. Renewed Vigor (temp HP only, no marker rules) creates no marker and ends nothing.

- [x] **Step 1: Write failing tests:** offered for a raging-capable NPC with the right requirements; not offered when Fatigued, when a marker exists, on cooldown, or when the hash does not match; executing grants the temp HP (max rule), creates one marker with the entry's rules and the 60 s duration, records the grant, and does not start the cooldown yet; a failed marker creation leaves temp HP unchanged and returns `{ performed: false }`; Renewed Vigor grants 12 temp HP only.
- [x] **Step 2: Run** `npx vitest run tests/npc-rage-offer.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the branches in both functions (copy the `swallowWhole` shape).
- [x] **Step 4: Run** the same command plus `npx vitest run tests/npc-self-parse-coverage.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1668: NPCs start a rage`.

### Task 4: `endRage` and the end conditions

**Files:**
- Modify: `scripts/npc-rage.mjs` (`endRage`), `scripts/dungeon-combat.mjs` (turn-start check, after-action check, combat end beside `endForms` at 22811, the `deleteItem` hook route), `scripts/module.mjs` (the `deleteItem` hook beside `onFormEffectDeleted`)
- Test: `tests/npc-rage-end.test.mjs` (new)

**Interfaces:**
- `endRage(actor, deps, { reason }): Promise<Record | null>`: reads and clears the `rage` record, deletes the marker if still present, sets temp HP with `tempHpAfterRage`, applies Fatigued when the entry has `fatiguedAfter` and the reason is not `combatEnd`, starts the cooldown through `deps.startCooldown(entry.cooldown)`, posts one line (whoever clears the record posts it, as `endForm`); idempotent.
- `checkRageEnds(combat, combatant, deps)`: calls `rageEnds` with `enemiesPerceived = detectableOpponents(combat, combatant).length > 0` and `unconscious` from the condition, then `endRage`. Called at the start of the creature's turn and after each action it takes. `onRageEffectDeleted(item, deps)` ends it with reason `duration`/`effect-deleted`; `endRages(combat, deps)` at combat end.

- [x] **Step 1: Write failing tests:** each end reason per the Review Focus (marker, temp HP, Fatigued, cooldown, one chat line); a second `endRage` is a no-op; Fatigued not applied at combat end; the turn-start and after-action checks end a rage only when no enemy is detectable; an entry that does not list `noPerceivedEnemies` (Tainted Rage, Akki's Rage) is not ended by it; a defeated actor is cleaned without error.
- [x] **Step 2: Run** `npx vitest run tests/npc-rage-end.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** and wire the three call sites and the hook.
- [x] **Step 4: Run** the same command plus `npx vitest run tests/npc-rage-offer.test.mjs tests/npc-prose-execute*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1668: rage ends through one funnel`.

### Task 5: Concentrate ban and Dismiss

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`dropRageRestricted` wrapper at the choke point near 15022; the execution guard for a stale candidate; a Dismiss self entry), `scripts/npc-rage.mjs` (`rageDismissible(entry)`)
- Test: `tests/npc-rage-restrictions.test.mjs` (new)

**Interfaces:**
- `dropRageRestricted(candidates, actor, itemOf): Candidate[]`: with a live marker, drops each candidate whose item `concentrateBanDrops(entry, item)`; no marker or no item keeps it. The Dismiss entry (`family: "rage", mode: "dismiss"`, cost 0) is offered only for an entry with `noVoluntaryStop === false`, and runs `endRage(..., { reason: "dismiss" })`.

- [ ] **Step 1: Write failing tests:** the Review Focus ban cases; a stale concentrate candidate chosen before the rage began is refused at execution with `{ skipped: "can't use concentrate actions while raging" }`; Dismiss offered and working for a plain Rage, absent for Villamor Koth; `formNote`-style status text (if #1554 merged) lists the ban.
- [ ] **Step 2: Run** `npx vitest run tests/npc-rage-restrictions.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the wrapper (beside #1554's/#1664's if merged), the guard and the entry.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/agent-candidates.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1668: rage concentrate ban and Dismiss`.

### Task 6: Audit, architecture, release

**Files:**
- Modify: `tools/npc-self-audit.mjs` / `tests/fixtures/npc-self-ability-audit.json` (the accepted abilities move to modeled; Fanatical Frenzy, the Drunkard's Drunken Rage and Scent of Blood keep their `#1586` owner with the missing requirement), `docs/architecture.md`, `module.json`
- Test: `tests/npc-self-parse-coverage.test.mjs`

- [ ] **Step 1: Write failing tests:** the coverage ratchet expects the accepted `characterLinkedEffect` abilities modeled and the three left-out ones listed with owner `#1586`; `MIN_OFFERED_COUNT` is raised only if the regenerated count rises.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Regenerate the audit with `node tools/npc-self-audit.mjs` and update the ticket map; post a pointer comment on #1586 (the three abilities and their unevaluable requirements).
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Run `update-architecture-docs` (new `npc-rage.mjs` imported by `dungeon-combat.mjs` and `module.mjs`); fetch `origin/main`; bump `module.json` (minor: a new feature family); commit `#1668: NPC rage and frenzy family (vX.Y.0)`.

### Gate

- `npx vitest run` green.
- Merge with `Refs #1668` and `Refs #1584`, no closing keyword. Live check by the verifier: a goblin-sized Rage NPC uses Rage (temp HP and -1 AC appear, concentrate actions vanish from its options), the rage ends when no enemy is perceivable (temp HP gone, cooldown set), a Fatigued-after rage leaves Fatigued, and a Villamor Koth rage offers no Dismiss. The "no enemies it can perceive" approximation is flagged for the owner's review on the PR.
