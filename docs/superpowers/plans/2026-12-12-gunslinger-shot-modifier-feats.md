# Gunslinger Shot-Modifier Feats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI Gunslinger can use Sniper's Aim, Vital Shot, Headshot and Twin Shot Knockdown, each from a reviewed `GUNSLINGER_FEATS` entry pinned by `verifiedText`.

**Architecture:** Four entries in `scripts/firearm-state.mjs`, offered by `computeGunslingerVocabularyEntries` and run by `executeGunslingerFeat` (`dungeon-combat.mjs`), each on the existing Strike funnel `rollAndApplyStrikeAtVariant`. Sniper's Aim and Vital Shot lean on rule elements and predicates PF2e already evaluates; Headshot adds a small "damaged this target with this weapon in the last minute" record and a death save; Twin Shot Knockdown follows `executeTwinFeint`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-gunslinger-shot-modifier-feats-design.md`

## Global Constraints

- Texts (pf2e 8.7.2, all trait `gunslinger`, 2 actions, prerequisite for the first three: Way of the Sniper): Sniper's Aim (level 6, `concentrate`), Vital Shot (action `vital-shot`), Headshot (level 14, `concentrate`, "Requirements You're wielding a loaded firearm or crossbow"), Twin Shot Knockdown (level 10, "Requirements You're wielding a loaded crossbow or loaded firearm in each hand"). Each entry's `verifiedText` pins two or three sentences of its real description, matched after `renderPlain` and `normalize`; a changed text disables only that entry.
- Sniper's Aim's own rule elements (pack data): a toggleable `RollOption` `snipers-aim` and a `FlatModifier` +2 circumstance on `ranged-attack-roll` predicated on `snipers-aim`; the feat also carries a `Note` for a concealed target. The module activates the option for the one Strike; it does not add a second +2.
- One Shot, One Kill (a free action on Stealth initiative) gives the precision dice `1d6`, `2d6` from level 9 and `3d6` from level 15; Vital Shot's bleed is "the amount of precision damage from your One Shot, One Kill": the dice by the Gunslinger's level (Task 2).
- Headshot: Fortitude save against the class DC, a `death` and `incapacitation` effect; a survivor is immune for 1 day; the `abilityImmunity` pattern of #1817 (`scripts/npc-ability-immunity-record.mjs`: `withImmunityEntry`, `readActorImmunity`, `immunitySourceKey`) keyed by the target.
- Foundry 14 only. Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- Left out, with owners: #2281 Called Shot, #2283 Penetrating Fire, #2284 Siegebreaker and Blast Tackle, #2285 Smoke Curtain and Alchemical Shot. "Refs #1879, stays open"; no closing keyword even negated.

## Review Focus

- Sniper's Aim: the +2 is applied once (the system's rule element, not also a module modifier); a concealed target needs no flat check; a hidden or undetected target still does (Task 1).
- Vital Shot: a target that is not Off-Guard gets neither the extra die nor the bleed; an Off-Guard target gets both, and the bleed uses the precision dice of the Gunslinger's level (Task 2).
- Headshot: a critical success against a target not damaged in the last minute with the same weapon gives no save; a different weapon gives no save; a headless or already-immune target is never offered; a surviving target gets no second save for a day (Task 3).
- Headshot's memory survives turns: a hit made ten rounds earlier counts, one made eleven does not (Task 3).
- Twin Shot Knockdown: Prone only when both Strikes succeed; the second Strike is skipped if the first defeated the target; not offered with one loaded weapon, an unloaded second weapon or a two-handed weapon (Task 4).
- A changed text disables its entry (every task).

## Planner findings

- **Sniper's Aim.** The feat's `snipers-aim` option is a toggle, so the module only has to pass `extras.rollOptions: ["snipers-aim"]` to `rollAndApplyStrikeAtVariant` (`dungeon-combat.mjs:21099`, `extras.rollOptions` is already supported). The concealed flat check is `lightFlatCheckMisses` (`:2779`), called from the same function; Task 1 adds `extras.ignoreConcealment` and makes `lightFlatCheckMisses` return false when the visibility is `concealed` and the flag is set. **Spec deviation:** the spec says "no concealed or hidden flat check", but the feat says "ignore the target's concealment", and a Hidden creature's DC 11 flat check is not concealment in PF2e (Hidden is its own state); the plan skips only the concealed check and records the difference as an owner-review point. The kickback exception is not carried at all: `grep -n kickback scripts/` finds no kickback-penalty code, so the module never applies that penalty (the spec's own condition).
- **Vital Shot is native predicates.** A temporary effect on the Gunslinger for the one Strike carries two `DamageDice` rules, both predicated `["target:condition:off-guard"]`: one extra die of the weapon's own die size on `strike-damage`, and a persistent bleed `{ category: "persistent", damageType: "bleed", diceNumber: <1|2|3>, dieSize: "d6" }` (the same persistent-in-a-damage-roll technique #1590's Chant of Dominance uses; PF2e applies the persistent damage only to a creature that takes damage from the hit). PF2e evaluates the Off-Guard predicate when the damage is rolled, which is the spec's "read before the damage". The effect is deleted in a `finally` (`withCoverBonus`'s pattern, `:14392`). The precision dice come from `oneShotOneKillDice(level)`: 1 below level 9, 2 at 9-14, 3 from 15, so the entry stays on.
- **Headshot needs a new record.** The creature event log keeps only the current and previous turn (`rollTurn`, `creature-events.mjs`), but a minute is ten rounds. Task 3 adds an actor flag `headshotMemory` on the Gunslinger: `{ [targetId]: { [weaponId]: worldTime } }`, written where `recordCreatureEvent` (`dungeon-combat.mjs:8440`) sees a Strike event with a damaged target and pruned to the last 60 s of `game.time.worldTime`. The 1-day immunity uses #1817's record on the Gunslinger actor with source key `immunitySourceKey` of the target and slug `headshot` (the spec says "keyed by the target"; the helpers read the target's actor flag, so the plan stores it on the Gunslinger's actor with the target as the source key and reads it with `readActorImmunity(gunslinger.actor, targetKey, "headshot")`).
- **Headless creatures.** The module has no marker; neither a trait nor a flag says "no head". Task 3 adds a small reviewed list `HEADLESS_CREATURES` in `scripts/firearm-state.mjs`: the `ooze` trait and the slugs `dullahan` and `headless-rustler`, each with a reason, and the owner-review point records that any other headless creature is offered (the spec's fallback: "offered only against targets not headless by their traits").
- **The save and the death.** Headshot's save follows `killSave` (own-state, #1686) and `rollNpcAbilitySave` (`dungeon-combat.mjs`, `rollNpcAbilitySave(combatant, target, item, { save, dc, traits, rollOptions })`) with the class DC from `resolveFeatDC(actor, "classDC")` (Task 3, Step 1 confirms the name) and the traits `death`, `incapacitation`. Incapacitation: when the target's level is higher than the Gunslinger's, a critical failure is a failure and a failure is a success (the system's rule); the helper in Step 1 is reused if the module already has one. A failure kills: the target is reduced to 0 and defeated by the same helper `killSave` uses.
- **Twin Shot Knockdown** needs a pair of loaded one-handed crossbows or firearms: `twinFeintStrikePair` (`:11325`) pairs melee weapons, so Task 4 adds `twinShotPair(actor)` in `firearm-state.mjs` over `wieldedWeapons(actor)` (`isRangedFirearm`, `handsOf === 1`, `ammoLoaded`, two distinct items, one per hand). The executor follows `executeTwinFeint` (`:27403`): first Strike at `mapIncrement`, the second at `mapIncrement + 1` unless the first defeated the target, then Prone through `target.actor.increaseCondition("prone")` when both outcomes are hits.
- **Audit.** The feat-audit fixtures and the Gunslinger golden gain the four feats; the left-out six (Called Shot, Penetrating Fire, Siegebreaker, Blast Tackle, Smoke Curtain, Alchemical Shot) are annotated with #2281, #2283, #2284 and #2285.

---

### Task 1: Sniper's Aim

**Files:**
- Modify: `scripts/firearm-state.mjs` (`GUNSLINGER_FEATS`), `scripts/dungeon-combat.mjs` (`lightFlatCheckMisses` ~2779, `rollAndApplyStrikeAtVariant` ~21099, `computeGunslingerVocabularyEntries`, `executeGunslingerFeat`)
- Test: `tests/gunslinger-feats.test.mjs`, `tests/gunslinger-feats-exec.test.mjs`

**Interfaces:**
- Produces: `GUNSLINGER_FEATS.get("snipers-aim") = { kind: "snipersAim", verifiedText: [...], reviewer }`; `extras.ignoreConcealment: true` honoured by `lightFlatCheckMisses(combat, attacker, target, { ignoreConcealment })` (skips only the `concealed` check); the executor passes `extras: { rollOptions: ["snipers-aim"], ignoreConcealment: true }`; vocabulary entries, one per (wielded ranged weapon, foe in range), cost 2.

- [ ] **Step 1 (gate): read the real text and the rule.** Print the feat from the 8.7.2 pack; confirm the three sentences used as pins, the option slug `snipers-aim` and that a Strike made with that roll option carries the +2 (build the roll options exactly as the existing `extras.rollOptions` callers do).
- [ ] **Step 2: Write the failing tests.** Table: the entry exists, its pins match, drift disables it. Vocabulary: offered with a wielded ranged weapon (loaded if it needs ammunition) and a foe in range, cost 2; not without a ranged weapon or at a foe out of range. Execution: the Strike's roll options include `snipers-aim`; a concealed target gets no flat check; a hidden target still gets its flat check; `attacks` is 1; with no option passed the existing Strike behaviour is unchanged.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/gunslinger-feats.test.mjs tests/gunslinger-feats-exec.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass, then the neighbours** (`tests/dungeon-combat-*flat-check*`, `grep -ln lightFlatCheckMisses tests/`). PASS.
- [ ] **Step 6: Commit** `feat(#1879): Sniper's Aim`.

---

### Task 2: Vital Shot

**Files:**
- Modify: `scripts/firearm-state.mjs` (entry, `oneShotOneKillDice`), `scripts/dungeon-combat.mjs` (vocabulary, executor)
- Test: `tests/gunslinger-feats.test.mjs`, `tests/gunslinger-feats-exec.test.mjs`

**Interfaces:**
- Produces: `oneShotOneKillDice(level): 1 | 2 | 3`; `vitalShotEffectSource({ weaponDie, dice })` (exported from `firearm-state.mjs` or a new `scripts/gunslinger-shots.mjs` if the file grows): `{ name: "Effect: Vital Shot", type: "effect", system: { duration: { value: 0, unit: "rounds", expiry: "turn-end", sustained: false }, rules: [<extra die DamageDice>, <persistent bleed DamageDice>] } }` with both rules predicated `["target:condition:off-guard"]`; `GUNSLINGER_FEATS.get("vital-shot") = { kind: "vitalShot", verifiedText, reviewer }`; the executor creates the effect on the Gunslinger, makes the ranged Strike, and deletes the effect in a `finally`.

- [ ] **Step 1 (gate): the weapon die and the precision table.** Read the weapon's die size from the Strike's item (`system.damage.die`) and confirm the 1d6/2d6/3d6 thresholds from the One Shot, One Kill item text in the actions pack (`actionspf2e`, id `Tlrde2xh7AhesXNB`): "1d6 ... 2d6 at 9th level and 3d6 at 15th level".
- [ ] **Step 2: Write the failing tests.** `oneShotOneKillDice` at levels 1, 8, 9, 14, 15, 20; the effect source's rules and predicates; vocabulary as Task 1 (ranged weapon, foe in range, cost 2); execution: an Off-Guard target's damage roll carries the extra die and a persistent bleed of the right dice, a target that is not Off-Guard neither; the effect is deleted when the Strike throws; Sniper's Aim and the existing Strike paths are unchanged.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/gunslinger-feats.test.mjs tests/gunslinger-feats-exec.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#1879): Vital Shot`.

---

### Task 3: Headshot

**Files:**
- Modify: `scripts/firearm-state.mjs` (entry, `HEADLESS_CREATURES`, memory helpers), `scripts/dungeon-combat.mjs` (`recordCreatureEvent` ~8440, vocabulary, executor), `scripts/npc-ability-immunity-record.mjs` only if a helper is missing
- Test: `tests/gunslinger-feats.test.mjs`, `tests/gunslinger-feats-exec.test.mjs`, a new `tests/headshot-memory.test.mjs` for the pure helpers

**Interfaces:**
- Produces: `rememberDamage(memory, { targetId, weaponId, worldTime })` and `damagedWithinMinute(memory, { targetId, weaponId, worldTime })` (pure; the memory is pruned to 60 s on every write); the actor flag `headshotMemory`; `isHeadless(actor)` over `HEADLESS_CREATURES`; `GUNSLINGER_FEATS.get("headshot") = { kind: "headshot", verifiedText, reviewer }`; the vocabulary offers Headshot only when the target was damaged with that weapon within a minute, is not headless and the Gunslinger holds no live `headshot` immunity for it; the executor makes the Strike and, on a critical success, rolls the save against the class DC (traits `death`, `incapacitation`) and kills on a failure, then writes the 1-day immunity on a survivor (and on a death it is moot).

- [ ] **Step 1 (gate): the helpers exist.** Confirm the class DC reader name (`resolveFeatDC(actor, "classDC")` or its equivalent), the death helper `killSave` uses for a failed save (find it from `ownStateOffer`'s `killSave` branch, `dungeon-combat.mjs:25761`) and the incapacitation step-up if any exists; reuse them and record their names in the test header.
- [ ] **Step 2: Write the failing tests.** Pure helpers: a damage ten rounds (60 s) earlier counts, one at 61 s does not, a different weapon id does not, a different target does not, pruning drops old entries, an empty or malformed memory is false. Table: entry, pins, drift. Vocabulary: offered only after damage within a minute with that weapon, not at a headless target (an ooze, a dullahan), not within the 1-day immunity, not without a loaded firearm or crossbow. Execution: a critical success forces the save; a hit that is not a critical success does not; a failed save kills and an immune-record is not written; a passed save writes the immunity and a second Headshot against it is not offered for a day; with a higher-level target the incapacitation step applies; the Strike's own damage is applied as for any Strike.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/headshot-memory.test.mjs tests/gunslinger-feats.test.mjs tests/gunslinger-feats-exec.test.mjs` FAIL.
- [ ] **Step 4: Implement** the pure helpers, the memory write in `recordCreatureEvent`, the entry, the vocabulary branch and the executor.
- [ ] **Step 5: Run to verify they pass, then the neighbours** (`tests/creature-events.test.mjs`, the `recordCreatureEvent` tests: `grep -ln recordCreatureEvent tests/`). PASS.
- [ ] **Step 6: Commit** `feat(#1879): Headshot`.

---

### Task 4: Twin Shot Knockdown, the audit and the version bump

**Files:**
- Modify: `scripts/firearm-state.mjs` (entry, `twinShotPair`), `scripts/dungeon-combat.mjs` (vocabulary, executor), the generated feat audit fixtures, `module.json` (`version`, `download`)
- Test: `tests/gunslinger-feats.test.mjs`, `tests/gunslinger-feats-exec.test.mjs`, `tests/feat-audit-report.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `twinShotPair(actor): [weaponA, weaponB] | null` (two distinct wielded, loaded, one-handed crossbows or firearms); `GUNSLINGER_FEATS.get("twin-shot-knockdown") = { kind: "twinShotKnockdown", verifiedText, reviewer }`; vocabulary one entry per foe in range of both weapons, cost 2; the executor runs the two Strikes (`mapIncrement`, then `mapIncrement + 1`), skips the second if the first defeated the target, and knocks the target Prone only when both outcomes are `success` or `criticalSuccess`; returns `{ performed: true, attacks: 2, strikeRecords, results }`.

- [ ] **Step 1: Write the failing tests.** `twinShotPair`: two loaded one-handed firearms give a pair; one loaded and one empty, a two-handed weapon, one weapon only, a melee weapon, give null. Table: entry, pins, drift. Vocabulary: offered with the pair and a foe in range of both; not otherwise. Execution: both hit gives Prone; one miss gives none; the first Strike defeating the target skips the second; the second Strike's multiple attack penalty is one step worse; no Prone on an already Prone target (no error).
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/gunslinger-feats.test.mjs tests/gunslinger-feats-exec.test.mjs` FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Regenerate the audit fixtures** with the command named in the header of `tests/feat-audit-report.test.mjs` (and the Gunslinger golden's, if separate); confirm the diff moves the four feats to modelled, touches no other row and annotates the six left-out feats with #2281, #2283, #2284 and #2285.
- [ ] **Step 6: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 7: Run the neighbours.** `npx vitest run tests/headshot-memory.test.mjs tests/gunslinger-feats.test.mjs tests/gunslinger-feats-exec.test.mjs tests/feat-audit-report.test.mjs tests/feat-population-audit.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [ ] **Step 8: Commit** `feat(#1879): Twin Shot Knockdown and the audit (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1879, stays open"); the ticket moves to `verification` for the live check.

---

## Gate

- **Architecture impact:** none expected (edits to existing files). If Task 2 moves the effect builders into a new `scripts/gunslinger-shots.mjs`, run `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` and `data/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a live AI gunslinger uses each of the four feats: a Sniper's Aim shot at a concealed target, a Vital Shot at an Off-Guard target (extra die and bleed), a Headshot after a hit with the same weapon, and a Twin Shot Knockdown with two loaded pistols.
- **Owner review points:** (1) Sniper's Aim ignores only concealment, not Hidden (the spec says "concealed or hidden"; the feat text and PF2e say concealment); (2) Vital Shot's bleed is the Gunslinger's One Shot, One Kill dice by level (1d6, 2d6, 3d6), rolled fresh, not a number carried from an earlier shot; (3) the headless list is reviewed (oozes, dullahans, headless rustlers) and any other headless creature is offered; (4) the Headshot immunity is stored on the Gunslinger's actor with the target as the source key; (5) Headshot's memory is a new actor flag because the event log keeps two turns.
