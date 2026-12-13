# A Strike That Carries a Save on a Hit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Twelve NPC abilities whose Strike is followed by a save on a hit (Calculated Blow, Concussive Blow, Create Boulder, Shadowed Blade, Stunning Strike, Frightful Strike, Exquisite Pain, Stunning Flurry, Aging Strikes, and the Daeodon, Ramming Speed and Thundering Charges) resolve as the text says.

**Architecture:** The module already has every part: the Strike-plus shapes and their `applyNpcAbilityDegree` degree engine (conditions with durations, immunity), the free `ownStrikeHit` trigger framework, the two-Strike core `executeTwoUnarmedStrikes` and #1345's text-parsed charge rule. This plan adds one reviewed table (`data/npc-strike-save-abilities.json`, `scripts/npc-strike-save.mjs`, `scripts/npc-strike-save-execute.mjs`) for the single-Strike actives and the two trigger riders, extends the two-Strike table (#2272) for Stunning Flurry and Aging Strikes, and generalises the move parser's post-hit rule for the three charges. No new rules engine.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-strike-save-on-hit-design.md` (#2379); builds on #1345 (`scripts/npc-move-parse.mjs`, `npc-move-trailing.mjs`), #915's degree shape, #978's Strike-plus shapes, #1699's own-event triggers and #2272's two-Strike table.

## Global Constraints

- Entries (pf2e 8.7.2; every hash was computed from the real items with `descriptionHash`; a changed text, DC or number drops its entry; one entry per distinct text, so creature variants with different text or DC are separate entries):

| Ability | Carried by | `descriptionHash` | Table | Strike | Save and outcome |
|---|---|---|---|---|---|
| Calculated Blow (2) | Gurgist Mauler | `1b77a1eba70b48` | strike-save | any melee Strike, on a hit +`1d8` precision (doubled on a critical hit) | Fortitude 23, failure or critical failure: Clumsy 2 for 1 minute |
| Concussive Blow (2) | Harmona | `1e61147a6dbddd` | strike-save | beak Strike, on a hit | Fortitude 30: failure Stunned 1, critical failure Stunned 2; afterwards it may Fly up to half its Fly Speed |
| Create Boulder (1) | Fetch Behemoth | `0009b6516362b5` | strike-save | rock Strike (ranged), on a hit | Reflex 26: failure or critical failure Prone |
| Create Boulder (1) | Stone Giant | `045125379d61d1` | strike-save | as above (its own text) | as above |
| Shadowed Blade (2) | Caligni Vanguard | `0a2420eaf39194` | strike-save | any melee Strike, on a hit | Fortitude 19: failure or critical failure Blinded until the end of its next turn |
| Stunning Strike (1) | Tabellia, Operatic Emissary | `1f3bc2144b09dd` | strike-save | requires a hit on that foe earlier this turn; a weapon Strike at it, on a hit | Fortitude 34: failure Stunned 1, critical failure Stunned 2 |
| Stunning Strike (1) | Ulressia the Blessed | `1f897e71e0ec6c` | strike-save | as above | Fortitude 41: failure Stunned 1, critical failure Stunned 2 |
| Frightful Strike (free) | Hamatula | `1beb07f569a2f1` | strike-save (trigger) | on its own barb Strike hit | Will 27: failure Frightened 2, critical failure Frightened 3; 24 h immunity to Frightful Strike whatever the result |
| Exquisite Pain (1, passive) | Eremite | `0d64d0aa03b62d` | strike-save (trigger) | on each of its melee Strike hits | Fortitude 40: failure Stunned 2, critical failure Stunned 4; 24 h immunity on a critical success |
| Stunning Flurry (1, once per round) | Ghessa (4) / Kurobozu / Monk of Kugaptee and The Chewer / Ghessa (5-6) / Iroran Mummy | `0ef1cbb85505ee` DC 19, `1074613ea63eca` DC 22, `154cf4a7a2170d` DC 22 (fist), `18794266f8047c` DC 23, `1d621929d76d11` DC 29 | two-strike | two unarmed (fist) Strikes; if both hit the same creature, damage combined | Fortitude, incapacitation trait: failure Stunned 1, critical failure Stunned 3 |
| Stunning Flurry | Abbot Tsujon | `164c0c4932557c` | two-strike | two unarmed Strikes (the bell Strike is not used: limitation); damage combined if both hit; the save when either Strike hits and deals damage | Fortitude 39, incapacitation: Stunned 1 / 3 |
| Aging Strikes (2) | Bythos | `110c67baa7a58c` | two-strike | two fist Strikes at one target; the save only if both hit | Fortitude 37 (`inflicts:clumsy,drained,enfeebled`): success none; failure Clumsy, Drained and Enfeebled each 1 or raised by 1; critical failure 2 or raised by 2; each capped at 4; a creature at 4 of each dies (no-age creatures are a GM note) |

- Charges are text-parsed, not table entries (#1345's rule already handles any Daeodon DC): Daeodon Charge (hashes `1ef38fa3843511` DC 19, `12375914bbb9f2` DC 22, `11cbfdd7391eb8` DC 21; Stride twice, tusk Strike, +2 circumstance if it moved 20 ft, Medium or smaller struck: Reflex or Prone); Ramming Speed (`08142dd380bbd9` DC 14, `0ca0fdd6668044` and `0ce1224184c2e4` DC 16, `1ed453578b072e` DC 17; **Swim** twice, snout Strike, +1 if it moved 20 ft, Large or smaller hit: Fortitude or Slowed 1 for 1 round); Thundering Charge (`09ab4aad79bee8` DC 17, `1f6340e513db2c` DC 18; Stride twice, antler Strike, Medium or smaller **damaged**: Fortitude or Stunned 1).
- The save is rolled through `rollNpcAbilitySave` with the ability's traits plus `incapacitation` where the text says so (the entry's `save.traits`); outcomes are applied with `applyNpcAbilityDegree`, never a new condition path (conditions raise, never lower; durations and the target's-next-turn expiry are #915's).
- Immunity (`degree.immuneSeconds`, `getNpcAbilityImmunityUntil`): checked before the save; an immune target takes the Strike's damage but no save.
- Left out (reporter, #2758): Spectral Corruption, Isolating Lash, Shadow Chain, Hat Toss. Flying Wheel and the rest are other tickets.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). This plan PR is docs-only. "Refs #2379, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| Strike outcome | n/a | the strings `criticalSuccess`, `success`, `failure`, `criticalFailure` (`isHitOutcome`); `npcStrikeSeries` returns an Array of them, `null` when none |
| Strike records | n/a | `strikeRecords: [{ slug, targetId, outcome }]` in the action result; the turn's earlier hits are in the creature log: `struckAndHitThisTurn(getCreatureLog(combat, combatant.id), targetId)` (`creature-events.mjs` ~104; events `{ kind: "strike", outcome, targetIds }`), not in `lastAction` (which holds only the previous action); Task 2 Step 1 prints a real log |
| Strike actions | melee item `system.traits` | `npcStrikeActions(actor, limb, gridFeet)` (`combat-leaves-3.mjs` ~2275): `limb` null means the ready melee Strikes only; a named limb matches slug or label; reach squares `action.reachSquares`; ranged Strikes (rock) need the named limb |
| own-event context | n/a | `{ target, damageTypes, offGuardBefore, damaged, outcome, limb? }` (`finishOwnDamage`, `npc-own-event.mjs` ~340): `ownStrikeHit` fires only for a Strike hit that **dealt damage** (a hit that deals 0 does not trigger Exquisite Pain or Frightful Strike: entry limitation) |
| size | `system.traits.size.value` slug | `target.actor.system.traits.size.value` in `tiny sm med lg huge grg` (`sizeAtMost`, `npc-move-trailing.mjs`) |
| conditions | n/a | `actor.getCondition(slug)?.value`; raised by `applyConditionWithReactions`, which answers true / false (already at least that) / "negated" |
| degrees | n/a | #915's `{ none?, conditions: [{ slug, value, durationSeconds? }], immuneSeconds? }` per outcome, `durationSeconds` a number, `"untilNextTurn"` (target's next turn end) or `"actorNextTurnEnd"` |
| immunity | n/a | `getNpcAbilityImmunityUntil(combat, item.id, target.id)` world-time seconds; `setNpcAbilityImmunityUntil` |
| table entry | `data/npc-strike-save-abilities.json` | `{ key: "strike-save\|<slug>", name, descriptionHash, family: "strike"\|"trigger", limb, trigger?, requiresEarlierHit?, bonusDamage?, save: { type, dc, traits }, degrees, trailingFly?, reviewer, fixture }` |

Type branches: hit vs miss vs 0 damage; each save degree; target already immune; target at or above the size cap; Stunning Strike with and without the earlier hit; Aging at each stack value (0, 1, 3, 4); both Strikes hit vs one; a reaction negating a condition.

## Review Focus

- A miss never saves or applies anything, and a hit saves whatever damage it dealt (Task 2); the two triggers of Task 3 fire only on a hit that dealt damage (the `ownStrikeHit` contract: a known limit, not RAW).
- A critical failure gives the larger value only where the text says (Stunned 2 vs 4 vs 3, Frightened 3) and never lowers a higher existing condition (Task 2).
- An immune target gets no second save and the 24-hour immunity is set exactly when the text says: Frightful Strike always, Exquisite Pain on a critical success only (Task 3).
- Stunning Strike is not offered without an earlier hit on that foe this turn (Task 2).
- Aging Strikes accumulates by 1 or 2 per failure to a cap of 4 and kills only at 4 of all three (Task 4).
- The three charges apply the new conditions and size caps and every Daeodon test still passes (Task 5).

## Planner findings

- **Flurry and Aging belong in #2272's two-Strike table, not the new table.** Stunning Flurry is a Flurry of Blows (`two-strike|flurry-of-blows-irabel` is the same two-unarmed-Strikes-combined shape) and its executor, offer and Stunning-Blows hook (`executeTwoUnarmedStrikes`, `twoStrikeEntries`, `executeNpcTwoStrike`) already exist; the new table would duplicate them. The spec's "one new table" is kept for the other nine entries.
- **Daeodon needs no new entries.** #1345's rule is text-parsed with the DC read from the enricher, so the three Daeodon DCs already work; the plan's only Daeodon work is keeping its tests green through the generalisation.
- **"Weapon Strike" in Stunning Strike** is read as any Strike recorded in the creature log (a Strike of any kind); the log does not separate weapon from unarmed Strikes.
- **Aging Strikes combines damage:** the core always combines the two Strikes' damage; Aging's text does not say to, so combined resistances are a small known drift (entry limitation); the Abbot's crying temple bell Strike is not used by the core (unarmed only), also a limitation.
- **Calculated Blow's precision die** is applied as extra damage after the Strike on a hit, doubled on a critical hit; a live gate prints the card.
- **Concussive Blow's Fly** reuses the retreat walk (`planPostureWalk(..., { mode: "fly" })`, `dungeon-combat.mjs` ~9208's hit-and-run) for half its Fly Speed; if the creature has no usable Fly Speed it is a note.
- Ordering: independent of the drain chain (#2367 to #2372). Task 5 edits `npc-move-parse.mjs` and `npc-move-trailing.mjs` (touched by other movement tickets such as #2380): one at a time with those.

---

### Task 1: The table, its validator and the matcher

**Files:**
- Create: `scripts/npc-strike-save.mjs` (`validateStrikeSaveTable`, `loadStrikeSaveTable`, `getStrikeSaveTable`, `setStrikeSaveTable`, `strikeSaveEntryFor(item, table)`, `describeStrikeSave(entry, targetName)`, `earlierHitOk(log, targetId)`), `data/npc-strike-save-abilities.json` (nine entries), `data/schema/npc-strike-save-abilities.schema.json`
- Modify: `scripts/dungeon-combat.mjs` (one `await loadStrikeSaveTable()` beside `loadGrabSaveTable` ~4911)
- Test: `tests/npc-strike-save-table.test.mjs` (new)

**Interfaces:**
- Produces: the entry shape in the table above; `strikeSaveEntryFor(item)` returns the entry whose name and hash match and whose `save.dc` equals the item's own `@Check[...|dc:N]`; `earlierHitOk(creatureLog, targetId)` wraps `struckAndHitThisTurn`.

- [ ] **Step 1 (live gate, worker, read-only):** read the nine items from the world and confirm every `descriptionHash` and DC in the table above; record on the ticket.
- [ ] **Step 2: Write the failing tests.** The table loads nine entries with no problems; each matches its real item (hash and DC) and a changed text, DC or name drops it; an entry with an unknown field, a missing `save`, `degrees` without a `failure`, or `requiresEarlierHit` on a trigger is rejected with a problem and the rest still load; `earlierHitOk` is true only for a `strike` event with a hit outcome and that target id. Run `npx vitest run tests/npc-strike-save-table.test.mjs`: FAIL.
- [ ] **Step 3: Implement** the module, schema and data (copy `reviewer` and `fixture {name, cost, descriptionHash}` as the other tables do; `limitations` per Planner findings).
- [ ] **Step 4: Run to verify they pass:** the new test plus `tests/npc-grab-save-table.test.mjs` (the nearest neighbour). PASS.
- [ ] **Step 5: Commit** `feat(#2379): the Strike-with-a-save table`.

---

### Task 2: The five single-Strike actives

**Files:**
- Create: `scripts/npc-strike-save-execute.mjs` (`strikeThenSaveTargets(combat, combatant, entry, core)`, `executeStrikeThenSave(combat, combatant, item, descriptor, target, core)`)
- Modify: `scripts/npc-strike-shapes.mjs` (`parseStrikePlusAbility` consults the table first for a `family: "strike"` entry and returns `{ shape: "strikeThenSave", cost, frequency, requirement, params: { entry } }`; `describeStrikePlus` case), `scripts/combat-leaves-4.mjs` (the target-options branch ~4033 for `strikeThenSave`), `scripts/dungeon-combat.mjs` (register `strikeThenSave: executeStrikeThenSave` in `NPC_STRIKE_EXECUTORS` ~10105, one line, passing a `core` of the helpers it needs)
- Test: `tests/npc-strike-save-execute.test.mjs` (new), `tests/npc-strike-shapes.test.mjs` (neighbour)

**Interfaces:**
- Consumes: Task 1; `npcStrikeActions`, `npcStrikeSeries`, `isHitOutcome`, `rollNpcAbilitySave`, `applyNpcAbilityDegree`, `getNpcAbilityImmunityUntil`, `struckAndHitThisTurn`, `sizeAtMost`.
- Produces: `executeStrikeThenSave(...)` returns the standard Strike-plus result `{ attacks, strikeRecords, results: [{ targetId, text, tone }], gmLines }`; it makes one Strike with the entry's limb at the turn's MAP, and only on a hit (not on a miss) applies `bonusDamage` (doubled on a critical hit), then the save and `applyNpcAbilityDegree(degrees[outcome])`, then the trailing Fly for Concussive Blow; `strikeThenSaveTargets` returns the foes in reach of the entry's Strike (a ranged limb uses its range), and for `requiresEarlierHit` only the foes `earlierHitOk` allows.

- [ ] **Step 1 (live gate, worker, read-only):** on a Gurgist Mauler, a Harmona and a Fetch Behemoth print `npcStrikeActions(actor, null | "beak" | "rock", gridFeet)` (slug, `melee`, reach) and the creature log after a hit; record on the ticket.
- [ ] **Step 2: Write the failing tests.** Per ability: the hit applies the save and degrees (Calculated Blow: Clumsy 2 with `durationSeconds: 60` and +`1d8` precision, doubled on a critical hit; Concussive: Stunned 1 / 2; Create Boulder: Prone on failure and critical failure, none on a success; Shadowed Blade: Blinded `"untilNextTurn"`; Stunning Strike: Stunned 1 / 2 and not offered without an earlier hit on that foe, offered after one); a miss makes no save, while a hit that dealt 0 damage still rolls it (the texts say "on a hit"; only Thundering Charge says "damaged"); an immune target takes no save; a reaction-negated condition is reported; Concussive Blow's Fly is a note when no Fly Speed; a failing step is a GM note and the Strike stands. Fixtures carry the live Strike outcome strings and creature-log events. Run: FAIL.
- [ ] **Step 3: Implement** the module and the three one-line seams.
- [ ] **Step 4: Run to verify they pass:** `npx vitest run tests/npc-strike-save-execute.test.mjs tests/npc-strike-save-table.test.mjs tests/npc-strike-shapes.test.mjs tests/npc-strike-ability-offer.test.mjs` (`ls tests | grep -i "strike-ability\|strike-plus"` for the real neighbours). PASS.
- [ ] **Step 5: Commit** `feat(#2379): Calculated Blow, Concussive Blow, Create Boulder, Shadowed Blade, Stunning Strike`.

---

### Task 3: The two trigger riders

**Files:**
- Modify: `scripts/npc-reactions.mjs` (two registry rows after `numbing-strike`: `frightful-strike` and `exquisite-pain`, `triggers: ["ownStrikeHit"]`, `kind: "strikeSaveRider"`, `free: true`), `scripts/npc-own-event.mjs` (`collectOwnEventOptions`: a `def.kind === "strikeSaveRider"` branch offering the matched entry when its `limb` gate passes: barb for Frightful Strike, any melee Strike for Exquisite Pain), `scripts/npc-trigger-abilities.mjs` (`EXECUTORS.strikeSaveRider`), `scripts/npc-strike-save-execute.mjs` (`executeStrikeSaveRider(args, deps)`), `data/npc-strike-save-abilities.json` already holds the entries
- Test: `tests/npc-strike-save-rider.test.mjs` (new), `tests/npc-own-event.test.mjs` (neighbour)

**Interfaces:**
- Produces: `executeStrikeSaveRider(args, deps)` (same `args` and `deps` as `executeCurseOnDamage`): checks the immunity window, rolls the save (`deps.rollSave`), applies `degrees[degree]` through a new `deps.applyDegree(combat, reactor, item, target, degree)` (the core's `applyNpcAbilityDegree`), and returns `finish(...)` with the card text; immune targets are skipped.

- [ ] **Step 1: Write the failing tests.** Frightful Strike: a barb hit that dealt damage offers it, a non-barb Strike does not; the save by degree (Frightened 2 / 3, none on a success) and the 24-hour immunity set whatever the result; an immune target is skipped. Exquisite Pain: any melee hit offers it, a ranged Strike does not; Stunned 2 / 4; the immunity only on a critical success. Run: FAIL.
- [ ] **Step 2: Implement** the rows, the collector branch and the executor.
- [ ] **Step 3: Run to verify they pass:** `npx vitest run tests/npc-strike-save-rider.test.mjs tests/npc-own-event.test.mjs tests/npc-trigger-abilities.test.mjs`. PASS.
- [ ] **Step 4: Commit** `feat(#2379): Frightful Strike and Exquisite Pain`.

---

### Task 4: Stunning Flurry and Aging Strikes (the two-Strike table)

**Files:**
- Modify: `scripts/npc-two-strike.mjs` (`entryProblems`: optional `save: { type, dc, traits }`, `degrees`, `when: "bothHit" | "eitherHitDamaged"`, `agingStacks`, `strikeFilter` also `"fist"`, `combineDamage` also `false`; `executeNpcTwoStrike`: after the Strikes, the save, per `when`), `data/npc-two-strike-abilities.json` (seven entries), `data/schema/npc-two-strike-abilities.schema.json`
- Test: `tests/npc-two-strike-save.test.mjs` (new), `tests/npc-two-strike.test.mjs` (neighbour; `ls tests | grep -i two-strike`)

**Interfaces:**
- Produces: the new optional entry fields above. `executeNpcTwoStrike` rolls the entry's save (with its `traits`, `incapacitation` for the Flurry) when its `when` holds, applies `degrees[degree]` via `core.applyNpcAbilityDegree`, and for `agingStacks` raises Clumsy, Drained and Enfeebled by 1 (failure) or 2 (critical failure) through `core.applyConditionWithReactions`, each capped at 4, killing the target through `core.kill` when all three are at 4; the existing Irabel entry and its `stanceRider` are unchanged.

- [ ] **Step 1 (live gate, worker, read-only):** read the seven items from the world and confirm the hashes; record on the ticket whether `executeTwoUnarmedStrikes` returns the damage dealt (to decide "either Strike hits and deals damage" for the Abbot) and its `strikeOutcomes`.
- [ ] **Step 2: Write the failing tests.** Each of the six Stunning Flurry hashes loads and matches its DC; both Strikes hit: the save with incapacitation, Stunned 1 / 3; one hit: no save; the Abbot saves when either Strike hit and dealt damage; Aging Strikes: success none, failure Clumsy/Drained/Enfeebled 1 on a clean target, 2 on a critical failure, +1 / +2 on top of existing values, capped at 4, death at 4 of each, a target already at 4 of one gets only the others; the Irabel tests still pass. Run: FAIL.
- [ ] **Step 3: Implement** the validator, executor and entries.
- [ ] **Step 4: Run to verify they pass:** `npx vitest run tests/npc-two-strike-save.test.mjs tests/npc-two-strike.test.mjs`. PASS.
- [ ] **Step 5: Commit** `feat(#2379): Stunning Flurry and Aging Strikes`.

---

### Task 5: The three charges (the generalised post-hit rule)

**Files:**
- Modify: `scripts/npc-move-parse.mjs` (the `post-hit-save` rule ~310: accept "struck", "hit" or "damaged"; the save after "or": `be knocked Prone` or `be <Condition> <n> [for <duration>]`; store `postHitSave = { save, dc, maxSize, shoveFeet, conditions: [{ slug, value, durationSeconds }], when: "hit" | "damaged" }`; the `charge` rule accepts the +1 bonus; the move rule accepts `Swims twice`; the rider description ~1083), `scripts/npc-move-trailing.mjs` (`applyPostHitSave`: `when`, the condition list through a new `deps.applyConditions(list)`, "damaged" needs the Strike's damage dealt), `scripts/dungeon-combat.mjs` (~9190: pass `applyConditions` as `applyNpcAbilityDegree(..., { conditions })` and `damaged` from the Strike result)
- Test: `tests/npc-move-parse.test.mjs` and `tests/npc-move-trailing.test.mjs` (extend; the existing Daeodon and Rhinoceros assertions stay as they are, with `conditions` now objects: update only the expected shape)

**Interfaces:**
- Produces: `plan.postHitSave.conditions` becomes `[{ slug, value?, durationSeconds? }]` (Prone is `[{ slug: "prone" }]`); `applyPostHitSave(combat, combatant, target, outcome, plan, gridFeet, deps)` gains `deps.applyConditions(conditions)` and `deps.damagedBy(target) -> number` (used when `when === "damaged"`); the shove, size cap and Prone behaviour for the Daeodon and Rhinoceros are unchanged.

- [ ] **Step 1: Write the failing tests** with the real texts: Ramming Speed (all four hashes) parses Swim twice, +1 circumstance, Large or smaller, Fortitude 14 / 16 / 17, Slowed 1 for 6 s (1 round); Thundering Charge parses `when: "damaged"`, Medium or smaller, Fortitude 17 / 18, Stunned 1; Daeodon and Rhinoceros plans keep their DC, size, shove and Prone; a hit that deals no damage skips Thundering Charge's save; a Large creature is exempt from Ramming Speed's cap only above Large. Run: FAIL.
- [ ] **Step 2: Implement** the parser, trailing and call-site changes.
- [ ] **Step 3: Run to verify they pass:** `npx vitest run tests/npc-move-parse.test.mjs tests/npc-move-trailing.test.mjs tests/npc-move-riders-audit.test.mjs`. PASS, and every Daeodon and Rhinoceros assertion unchanged in meaning.
- [ ] **Step 4: Commit** `feat(#2379): generalise the post-hit save for Ramming Speed and Thundering Charge`.

---

### Task 6: Audit, architecture and the live check

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` and the relevant coverage test (the twelve abilities' rows move to offered; `grep -n "Calculated Blow\|Concussive Blow\|Create Boulder\|Shadowed Blade\|Stunning Strike\|Frightful Strike\|Exquisite Pain\|Ramming Speed\|Thundering Charge\|Aging Strikes\|Stunning Flurry\|Daeodon Charge" tests/fixtures/*.json`), `docs/architecture.md` (via `update-architecture-docs`: the two new `scripts/` files and their importers)
- Test: the coverage tests found by that grep

- [ ] **Step 1: Update the audit rows and counts** and run `npx vitest run` on the coverage tests the grep names. PASS.
- [ ] **Step 2: Refresh `docs/architecture.md`** with `update-architecture-docs`. Do not hand-bump `module.json`.
- [ ] **Step 3 (live gate, worker, owner-confirmed for any Foundry write):** a Gurgist Mauler Calculated Blow (Clumsy 2 for 1 minute, the +1d8 on the card), a Harmona Concussive Blow (Stunned and the Fly), a Hamatula barb hit (Frightened and immunity), an Eremite melee hit (Stunned 2), a Kurobozu Stunning Flurry (both hit: Stunned), a Bythos Aging Strikes twice (stacking), a Moose Thundering Charge and a Bottlenose Dolphin Ramming Speed. Record on the ticket.
- [ ] **Step 4: Commit** `feat(#2379): audit rows and architecture`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2379, stays open").

---

## Gate

- **Architecture impact:** two new `scripts/` files (`npc-strike-save.mjs`, `npc-strike-save-execute.mjs`) and edits to existing ones; Task 6 Step 2 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 6 Step 3.
- **Owner-review points:** (1) the generalised charge parser and reading Stunning Strike's "earlier this turn" from the creature log (the spec's calls); (2) Stunning Flurry and Aging Strikes live in the two-Strike table, not the new one; (3) `ownStrikeHit` needs damage dealt, so a 0-damage hit does not trigger Exquisite Pain or Frightful Strike; (4) Aging Strikes combines its two Strikes' damage and the Abbot's bell Strike is not used.
- **Ordering:** independent of #2367 to #2372; Task 5 shares `npc-move-parse.mjs` and `npc-move-trailing.mjs` with other movement work (#2380): one at a time.
