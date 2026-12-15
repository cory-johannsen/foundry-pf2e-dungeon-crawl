# Fanatical Frenzy and Bully's Rage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fanatical Frenzy (3 texts) and Bully's Rage (1 text) are offered to the AI and resolve as the text says.

**Architecture:** Fanatical Frenzy is three new rows in the existing rage table (`data/npc-rage-abilities.json`, #1668; engine `scripts/npc-rage.mjs` and `scripts/npc-rage-execute.mjs`) plus one new requirement type the table does not yet read ("has taken damage"). Bully's Rage is one new row in the event-history table (`data/npc-event-history-abilities.json`, #1688) plus one new event predicate ("has dealt damage since the start of its previous turn"). No new engine; the audit screen's owner map is updated.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** none (ticket #2833, split from the #1584 audit gap; design from the pack text). Refs #1584, #1586 (the rows' old owner), #1668, #1688.

## Global Constraints

- Entries (pf2e 8.7.2; each hash computed from the real item with `descriptionHash`; one entry per distinct text):

| Ability | Carried by | Hash | Numbers |
|---|---|---|---|
| Fanatical Frenzy (1) | Vaggas the Fanatic | `0a61c0a830ff7b` | +1 status attack, +2 status damage, **-2 status** AC |
| Fanatical Frenzy (1) | Cultist, Screaming Grub Cultist, Screaming Grub Priest | `1c7ae9be4f4e7a` | +1 status attack, +2 status damage, **-2 untyped** AC (the text says "a -2 penalty to AC", not status) |
| Fanatical Frenzy (1) | Groetus's Chosen (1-2), (3-4), Deskari Cultist, Div Worshipper, the Weak and "Enlightened" variants | `1e296f6319823b` | +1 status attack, +2 status damage, **-2 status** AC |
| Bully's Rage (1) | Bugbear Bully | `1790808f5d76ae` | +2 status to Intimidation checks and damage until the end of its turn |

- Fanatical Frenzy text (all three): "Requirements The fanatic has taken damage and is neither Fatigued nor already in a frenzy. Effect The cultist flies into a frenzy that lasts 1 minute. While frenzied, the cultist gains a +1 status bonus to attack rolls and a +2 status bonus to damage rolls, and they take a -2 [status] penalty to AC. The cultist can't voluntarily stop their frenzy. After their frenzy, the cultist is fatigued." No temporary HP, no concentrate ban, no damage dice. Row fields: `cost: 1`, `startsRage: true`, `requirements: [notHasCondition fatigued, hpBelowMax]`, `tempHp: null`, `ac: { delta: -2, type: "status" }` (the Cultist text: `{ delta: -2 }` untyped, as the Bunyip row does), `modifiers: [{ selector: "attack", type: "status", value: 1 }, { selector: "damage", type: "status", value: 2 }]` (selectors as Armag's Rage's `damage`; `attack` is checked live, Task 1 Step 1), `concentrateBan: "none"`, `noVoluntaryStop: true`, `endsWhen: ["duration", "unconscious", "combatEnd"]`, `durationSeconds: 60`, `fatiguedAfter: true`, `fatiguedSeconds: null` (the text states no duration), `cooldown: null`.
- **How the end of the frenzy is detected** (the dispatcher's question): the existing rage engine ends it on the first of its `endsWhen` list: the 60-second `duration` (the marker effect's world-time expiry), `unconscious` (the creature falling Unconscious, which covers dropping to 0 HP) and `combatEnd` (the marker sweep when the encounter ends). The end funnel (`endRage`) then removes the marker and applies Fatigued (`fatiguedAfter`, no stated duration). "Can't voluntarily stop" means the free Dismiss entry is not offered (`noVoluntaryStop: true`, as Blood Frenzy). "Already in a frenzy" is the engine's own refusal to start while a rage record or a rage-flagged effect exists (`rageCandidate`, `npc-rage-execute.mjs` ~45).
- **"Has taken damage"** has no per-creature damage record; the new predicate `hpBelowMax` is true when current HP is below maximum HP (`system.attributes.hp.value < max`). This is a proxy that a creature healed back to full does not satisfy; the limitation is stated in each row's `reviewer` text (owner-review point).
- Bully's Rage text: "Requirements The bugbear bully has dealt damage to a creature or knocked a creature Prone since the start of its previous turn. Effect The bully gains a +2 status bonus to Intimidation checks and damage until the end of its turn." The pack effect `Effect: Bully's Rage` (`a0nJK2mKHwWYzpdG`, a `FlatModifier` on `["intimidation", "damage"]`, status +2, unlimited duration) is applied by the event-history engine's `effect`; "until the end of its turn" is the engine's own end-of-turn removal for a self effect (checked in Task 2 Step 1; if the engine does not remove it, the task adds the removal at turn end). The new predicate `dealtDamageSince` reads the creature event log's `previous` and `current` lists for an event with a non-empty `damagedIds`; "or knocked a creature Prone" is **not** read (no event records it): a limitation stated in the row.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). This plan PR is docs-only. "Refs #2833, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability | item name and description | `descriptionHash(item.system.description.value)` of the live item; `system.actions.value` is `1`; no frequency (Task 1 prints them for one creature of each text) |
| HP | n/a | `actor.system.attributes.hp { value, max, temp }`, numbers |
| fatigued / frenzied | n/a | `actor.conditions` is a collection of conditions with `slug`; the module rage marker is an effect item with `slug` `module-rage` and `flags["pf2e-dungeon-crawl"].rage`; `actor.itemTypes.effect` is an Array |
| rage record | n/a | `rageRecordOf(actor)` (the record flag on the actor) |
| modifiers | n/a | rule elements `FlatModifier { selector, type, value }` built by `rageMarkerRules(entry)`; AC as `{ selector: "ac", type, value }`; the system reads them from the marker effect's `system.rules` |
| creature log | n/a | `getCreatureLog(combat, combatantId)` returns `{ current: Event[], previous: Event[], heldHpAtTurnEnd }`; an event has `damagedIds` (an Array of combatant ids, empty for a miss) |
| table entries | `data/npc-rage-abilities.json` | the entry shape in `entryProblems` (`npc-rage.mjs`); `data/npc-event-history-abilities.json` entries `{ key, name, descriptionHash, cost, requirements: [predicate], effect: { uuid }, ... }` |

Type branches: HP at max versus below; Fatigued or already frenzied; the event log with a damaging strike in `current`, in `previous`, in neither, and only misses.

## Review Focus

- A creature at full HP is not offered Fanatical Frenzy; one that is Fatigued or already frenzied is not (Task 1).
- The frenzy ends at 60 seconds, on falling Unconscious and at combat end, leaves the creature Fatigued, and offers no Dismiss entry (Task 1).
- The Cultist text's AC penalty is untyped while the other two are status (Task 1).
- Bully's Rage is offered only after damage dealt this turn or last turn, not before any, and not after only misses (Task 2).
- Bully's Rage ends at the end of its turn (Task 2).

## Wiring-red and mutation requirement

- **Wiring red:** Task 3 drives the real vocabulary builder and dispatcher with a Cultist (frenzy) and a Bugbear Bully (rage), and must **fail** while the rows or the predicates are absent (write it first, run it red).
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** `hpBelowMax` returning true at full HP (Task 1, full-HP test); the Cultist row's AC typed `status` (Task 1, AC-type test); dropping `noVoluntaryStop` (Task 1, no-Dismiss test); `dealtDamageSince` reading only `current` (Task 2, previous-turn test); changing `durationSeconds` to 600 (Task 1, duration test).

---

### Task 1: Fanatical Frenzy rows and the `hpBelowMax` requirement

**Files:**
- Modify: `data/npc-rage-abilities.json` (3 rows), `scripts/npc-rage.mjs` (the requirement allow-list: `REQUIREMENT_TYPES` gains `hpBelowMax`, with no `slug`; `requirementValid`; remove the three Fanatical Frenzy rows from `LEFT_OUT_RAGE` (keep the Drunkard row, owned by #2834); `RAGE_ABILITY_NAMES` already lists Fanatical Frenzy), `scripts/npc-own-state.mjs` (`hpBelowMax(actor)`), `scripts/combat-leaves-3.mjs` (`npcSelfRequirementHolds`: `case "hpBelowMax"`), `data/schema/npc-rage-abilities.schema.json`
- Test: `tests/npc-rage-fanatical-frenzy.test.mjs` (new), `tests/npc-rage.test.mjs` (neighbour; `ls tests | grep -i rage`)

**Interfaces:**
- Produces: `hpBelowMax(actor) -> boolean` (`hp.value < hp.max`, false when either is not a number); the requirement `{ type: "hpBelowMax" }` accepted by `requirementValid` and evaluated by `npcSelfRequirementHolds`.

- [ ] **Step 1 (live gate, worker, read-only):** read a Cultist, a Vaggas the Fanatic and a Groetus's Chosen (3-4) from the world; print each Fanatical Frenzy hash, `system.actions.value`, `hp`; print which attack selector the pack's own `Effect: Blood Frenzy` uses for an all-attacks modifier (`attack` vs `attack-roll`) from `bestiary-effects`; record on the ticket.
- [ ] **Step 2: Write the failing tests.** Table: the three rows load with no problems and match their real items; a changed text drops each; the Cultist row's AC is untyped and the other two are `status`; every row's `reviewer` names the proxy. Offer (compendium-shaped and live-shaped actors): offered when HP is below max and neither Fatigued nor frenzied; not offered at full HP, with Fatigued, or while `module-rage` is on; the started marker carries `FlatModifier` attack +1 status, damage +2 status, ac -2, no Dismiss entry (`noVoluntaryStop`), a 60-second expiry, and ends Fatigued with no duration; `hpBelowMax` is false for missing or non-numeric HP. Run `npx vitest run tests/npc-rage-fanatical-frenzy.test.mjs tests/npc-rage.test.mjs`: FAIL.
- [ ] **Step 3: Implement** the rows, the predicate, the allow-list and the evaluator case; update the `LEFT_OUT_RAGE` list and its audit test.
- [ ] **Step 4: Run to verify they pass:** the two tests plus `tests/npc-self-parse-coverage.test.mjs`. PASS.
- [ ] **Step 5: Commit** `feat(#2833): Fanatical Frenzy rows`.

---

### Task 2: Bully's Rage and the `dealtDamageSince` predicate

**Files:**
- Modify: `scripts/creature-events.mjs` (`dealtDamageSince(log)`: true when any event in `log.previous` or `log.current` has a non-empty `damagedIds`; add `"dealtDamageSince"` to `PREDICATE_TYPES`; `predicateProblems` accepts it with no fields), `scripts/combat-leaves-3.mjs` (`npcSelfRequirementHolds`: `case "dealtDamageSince"`), `data/npc-event-history-abilities.json` (1 row: `key: "event-history|bullys-rage"`, `requirements: [{ type: "dealtDamageSince" }]`, `effect: { uuid: "Compendium.pf2e.bestiary-effects.Item.a0nJK2mKHwWYzpdG" }`), the schema, `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS`: point Fanatical Frenzy, Bully's Rage and Drunken Rage at their new tickets #2833 and #2834, and Stoke the Fervent at #2835)
- Test: `tests/creature-events-damage-since.test.mjs` (new), `tests/npc-event-history.test.mjs` (neighbour)

**Interfaces:**
- Produces: `dealtDamageSince(log) -> boolean`; the requirement `{ type: "dealtDamageSince" }`.

- [ ] **Step 1 (live gate, worker, read-only):** read a Bugbear Bully; print its Bully's Rage hash; print one real creature log (`getCreatureLog`) after it hit a creature and after only missing; confirm how the event-history engine ends a self effect at the end of the turn (read `npc-event-history-apply.mjs`); record on the ticket. If it does not remove the effect at turn end, add that removal in this task.
- [ ] **Step 2: Write the failing tests.** `dealtDamageSince`: true for a damaged event in `current`, in `previous`, false with neither, false with only a miss (`damagedIds: []`), false for a malformed or empty log; the row loads and matches the real item; offered after a damaging strike last turn, not offered with no events, not offered after only misses; the effect created is `Effect: Bully's Rage` and is gone after the creature's turn ends. Run: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass:** `npx vitest run tests/creature-events-damage-since.test.mjs tests/npc-event-history.test.mjs tests/npc-self-audit.test.mjs`. PASS.
- [ ] **Step 5: Commit** `feat(#2833): Bully's Rage`.

---

### Task 3: Wiring check, audit rows and architecture

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` and its coverage test (the Fanatical Frenzy and Bully's Rage rows move to offered; raise `MIN_OFFERED_COUNT`; regenerate with the audit tool as `tests/npc-self-audit.test.mjs` documents), `docs/architecture.md` only if an import changed (run `update-architecture-docs`; no new file is added)
- Test: `tests/npc-rage-wiring.test.mjs` (new)

- [ ] **Step 1: Write the failing wiring test** (the wiring-red requirement): through the real vocabulary builder and dispatcher, a damaged Cultist is offered Fanatical Frenzy and, when chosen, gains the marker; a Bugbear Bully with a damaging event is offered Bully's Rage. Run: FAIL before Tasks 1 and 2, PASS after.
- [ ] **Step 2: Update the audit fixture and counts** and run the coverage tests. PASS.
- [ ] **Step 3: Run each mutation above once by hand** and note on the ticket that its named test went red.
- [ ] **Step 4 (live gate, worker, owner-confirmed for any Foundry write):** a Cultist at 5 of 9 HP frenzies (+1 attack, +2 damage, -2 AC for 60 seconds, Fatigued after); a Bugbear Bully that hit a creature last turn gains +2 damage until its turn ends. Record on the ticket.
- [ ] **Step 5: Commit** `feat(#2833): audit rows`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2833, stays open"). Do not hand-bump `module.json`.

---

## Gate

- **Architecture impact:** none expected (data rows and two small predicates in existing files); Task 3 Step 1 runs `update-architecture-docs` only if an import changed.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 3 Step 4.
- **Owner-review points:** (1) "has taken damage" is read as HP below maximum (a creature healed back to full does not qualify); (2) "or knocked a creature Prone" in Bully's Rage is not read; (3) Fatigued after the frenzy carries no stated duration.
- **Ordering:** edits `npc-rage.mjs`, `npc-own-state.mjs`, `combat-leaves-3.mjs`, `creature-events.mjs`, `tools/npc-self-audit.mjs` and the audit fixture, shared with #2834 and #2835: run #2833, #2834, #2835 one at a time.
