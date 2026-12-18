# Curses and Ongoing Effects (Groups A to C) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 14 abilities (20 exact texts) whose effect is unlimited, stacking, decaying or extended on reuse are offered to the AI and resolved with a module-managed ongoing-effect record: a repeat save ends it (group A), a stacking value decays by 1 every 24 hours (group B), a reuse extends it by a round (group C).

**Architecture:** A reviewed table (`data/npc-ongoing-effects.json`) pinned per text by `descriptionHash`, loaded by a pure module (`scripts/npc-ongoing-effects.mjs`: validator, matcher, and the pure record maths `stackStep`, `decayStep`, `extendStep`, `saveDue`). An executor (`scripts/npc-ongoing-execute.mjs`) rolls the save per target, applies the degree's conditions through the existing condition path, and creates the record as a module effect with `createTimedEffectFromRules` (`save-outcome-effects.mjs` ~68), adding #1096's curse record (`buildCurseRecord`, `curse.mjs`) for the entries with the curse trait. A scheduler (`scripts/ongoing-schedule.mjs`) runs the world-time hook (decay, due saves) and the turn-start save for AI creatures; a due save for a player character is a GM whisper. Group C's "must move closer" goes through `compelledCandidates` (`sustained-effects.mjs` ~318). `dungeon-combat.mjs` gets only call-through lines (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-ongoing-effects-design.md`. Refs #2381, #1613.

## Global Constraints

- **Entries (20 texts, hashes computed from the real pf2e 8.7.2 items with `descriptionHash`; each pinned separately):**

| Ability | Carried by | Hash | Save / key numbers |
|---|---|---|---|
| Braincloud | Shoggti | `09dc9624cd5159` | Will DC 25, fail: Stupefied 2, unlimited; a new save once per day |
| Dancer's Curse | Caligni Dancer | `1755d218b9515c` | Will DC 18, fail: Clumsy 1 and Stupefied 1 until removed; 24-hour immunity; a new save once per hour |
| Dreadful Prediction | Bittersweet Sister | `1808787cab890d` | Will DC 38 |
| Dreadful Prediction | Moon Hag | `1b09a92eaee765` | Will DC 29; both: once per round, -2 circumstance if it can see the moon (GM note), failure Stupefied 2, critical failure Stupefied 3, until the curse is removed, 24-hour immunity whatever the result |
| Vanth's Curse | Vanth | `0d1ee9dbcd9a5d` | Will DC 25, three per day: critical success unaffected and 24-hour immunity; success Stupefied 1 for 1 minute; failure Stupefied 2 for 1 hour, +1 on each gain of dying, max 4; critical failure as failure but permanent |
| Vanth's Curse | Vanth Warrior | `0cc8cf8fffd126` | Will DC 34: Stupefied 2 / 3 (max 6) |
| All Becomes Flame | Ravener | `10edc07c406c0d` | Will DC 42; 60 feet; immunity 1 day whatever the result; success cursed 1 round, failure 1 hour, critical failure 1 day; the Ravener's text converts spells and held items' damage to fire |
| All Becomes Flame | Cinder Archdragon | `146615f1ebc86e` | Will DC **43** (the spec says 39) |
| All Becomes Flame | Cinder Dragon (Ancient) | `19842814db9124` | Will DC 39; all damage by any means becomes fire; the curse can be suppressed 1 round as an action (#1096's suppression) |
| Isolating Words | Seraptis | `00e76be8106dfc` | Will DC 37, 30 feet: cut off for 1 minute, permanent on a critical failure; 24-hour immunity whatever the result |
| Hurtful Critique | Aphorite Sharpshooter | `069a3ebddd5439` | Will DC 18, 30 feet: the system's `Effect: Hurtful Critique`, -1 circumstance to attack rolls (-2 on a critical failure) for 1 minute or until it makes a successful Strike against the sharpshooter; a critical success or such a Strike gives 1-hour immunity |
| Wrath of Fate | Theletos | `028070aaca8ee8` | 60-foot cone, Will DC 26, recharge 1d4: Slowed 1 indefinitely through `Effect: Wrath of Fate` |
| Lamia's Caress | Lamia | `1900008b1c9558` | Will DC 23: Stupefied 1; each further failure +1, max 4; -1 every 24 hours |
| Matriarch's Caress | Ishti | `1356ea22499936` | Will DC 40: Stupefied 1 (2 on a critical failure); further failures +1 (+2); max 4 |
| Matriarch's Caress | Lamia Matriarch | `19cad9362fd0c9` | Will DC 28: Stupefied 2 (4 on a critical failure); further failures +1 (+2); max 4 |
| Beckoning Call | Rusalka | `00393470154c30` | Will DC 27 |
| Beckoning Call | Rusalka | `028273f1c965e6` | Will DC 29; both: 300-foot emanation, non-fey; Fascinated for 1 round, +1 round per reuse for all affected; a success gives 24-hour immunity; a failure spends each action moving closer (adjacent: stays still); a critical failure allows a new save if attacked |
| Worm Trill | Frost Worm, Pakano | `0ad042f0011163` | Will DC 32, 100 feet, non-frost-worm: Fascinated 1 round, +1 round on reuse, 24-hour immunity on a success; on a critical failure hostile actions do not end it |
| Fiddle | Grig | `1762ca119d2fe7` | Will DC 18, 30-foot emanation: success 10-minute immunity; failure Off-Guard and -10-foot status penalty to Speeds; critical failure also Slowed 1 (`Effect: Fiddle`); no extra saves while it keeps fiddling |
| Fiddle | Elite Grig | `1c5e908334db63` | the same with Will DC 20 (an extra text, not in the spec) |

  Four texts differ from the spec's list and are extra rows: the three All Becomes Flame texts (DC 42, 43, 39; the spec named 39 and 42) and the Elite Grig Fiddle (DC 20); the Bittersweet Sister Dreadful Prediction (DC 38) is the second text of that ability.
- **The record** (`flags.pf2e-dungeon-crawl.ongoing` on the effect item): `{ key, sourceAbility, sourceCombatantId, sourceActorId, save: { stat, dc }, grants: [{ slug, value }], expiresAt (world seconds, null = unlimited), nextSaveAt (world seconds or null), decay: { everySeconds, nextAt } | null, maxValue, extendRounds, immuneUntil }`. A curse entry also writes #1096's `curse` record, so the existing suppress, counteract and curse panel work on it unchanged.
- **Time base** is world time (`game.time.worldTime`), not rounds (an owner-review point of the spec). A "once per day" or "every 24 hours" step is 86400 seconds, "once per hour" 3600.
- **The save schedule:** an AI-controlled creature's due save is rolled automatically at the start of its turn through the module's save path; a due save for a player character is a whisper to the GM ("<name> may attempt a new Will DC <n> save against <ability>"), never an automatic roll.
- **GM notes (not modelled):** the -2 circumstance penalty to Dreadful Prediction's save while the target can see the moon; All Becomes Flame's conversion of damage to fire (the module cannot rewrite a creature's damage type); Isolating Words' "treats no one as an ally"; Wrath of Fate's roll-twice choice that ends it (the effect is removed on the creature's next attack, saving throw or skill check roll, noted); Ravener's spell/item wording.
- **Left out** (group D, nine abilities, ticketed by the reporter in clusters): Suspend Soul, Generate Sphere, Death Grip, Devour Life, Bore into Brain, Brand of the Impenitent, Compel Condemned, False Foe, Luring Cry, Spray Pollen.
- Runtime change: world reload, no restart. Agents do not bump `module.json` (#2386). "Refs #2381, stays open"; after the last task merges the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability | item description HTML | `descriptionHash(item.system.description.value)` per row; `system.actions.value`, `system.frequency` (`{ max, per, value }`), `system.traits.value` (an Array) read in Task 1 Step 1 for all 20 |
| effect items | `Effect: Hurtful Critique`, `Effect: Wrath of Fate`, `Effect: Fiddle` in `bestiary-effects` | `fromUuid` returns an effect with `system.duration { value, unit, expiry }` and `system.rules`; a created effect has `flags` as an object |
| world time | n/a | `game.time.worldTime` (number of seconds) |
| dying | n/a | `actor.getCondition("dying")?.value`; the gain is seen in the existing condition-applied hook (#960); Task 3 Step 1 reads it live |
| curse record | n/a | `effect.flags["pf2e-dungeon-crawl"].curse` (#1096) |
| control | n/a | `combatant.getFlag(MODULE_ID, "agentControlled") === true` |
| stacked condition | n/a | `actor.getCondition("stupefied")?.value` (number; badge value); `actor.itemTypes.condition` entries carry `system.value.value` |

Type branches: AI versus player-controlled target; first application versus a repeat; a target already immune; a target already at the stack maximum; a decay step at 0; each of the four degrees.

## Review Focus

- A target in the 24-hour (or other) immunity window is not affected and the window is not extended (Task 2).
- A repeat save is rolled only when due, and a pass ends exactly the effect it belongs to, not another source's (Task 3).
- A stacking value never exceeds its maximum and decays only at 24-hour steps of world time, removing the condition at 0 (Task 3).
- A reuse extends the Fascinated round count for creatures already affected and does not extend an immune creature (Task 4).
- A changed description drops that text's entry and only that one (Task 1).

## Wiring-red and mutation requirement

- **Wiring red:** Task 5's wiring test drives the real vocabulary builder, dispatch, executor and scheduler with a Shoggti, a Lamia and a Rusalka against fixture targets; it must **fail** while any of the table, the executor or the scheduler registration is absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** raising a stack past 4 (Task 3, cap test); decaying every 12 hours (Task 3, decay test); rolling a due save early (Task 3, schedule test); ending an effect on another source's pass (Task 3, source test); extending an immune creature (Task 4); rolling no save for a PC but not whispering (Task 3, whisper test); swapping two hashes (Task 1, pin test).

---

### Task 1: Table, matcher and the pure record maths

**Files:**
- Create: `data/npc-ongoing-effects.json` (20 rows, keys `ongoing|<ability-slug>|<creature-slug>-<hash4>`, fields `name`, `descriptionHash`, `group` (`"A"|"B"|"C"`), `save { stat, dc }`, `shape`, `degrees` (the outcome per degree: `none`, `conditions [{ slug, value, durationSeconds | null }]`, `immuneSeconds`, `permanent`), `repeat { everySeconds }`, `stack { onFailure, onCriticalFailure, max, decayEverySeconds }`, `extend { rounds }`, `curse { suppressible }`, `effectUuid`, `gmNotes`, `reviewer`, `fixture`), `data/schema/npc-ongoing-effects.schema.json`, `scripts/npc-ongoing-effects.mjs` (`validateOngoingTable`, `loadOngoingTable`, `getOngoingTable`, `setOngoingTable`, `ongoingEntryFor(item)`, `stackStep(record, degree, entry) -> { value, changed }`, `decayStep(record, now) -> { value, nextAt, ended }`, `extendStep(record, entry) -> record`, `saveDue(record, now) -> boolean`)
- Test: `tests/npc-ongoing-effects.test.mjs` (new)

**Interfaces:**
- Produces: the table row shape and the five pure functions above; none touches Foundry globals.

- [x] **Step 1 (live gate, worker, read-only):** read the 14 abilities' items from the world; print each hash against the table above, `system.actions.value`, `system.frequency` and traits; `fromUuid` the three bestiary effects and print their `system.duration` and `system.rules`. Record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests:** every row loads without problems and its fixture equals its entry; a changed text drops only its row; `stackStep` follows each row's numbers (Lamia: 1, 2, 3, 4, 4; Ishti and the Matriarch with +2 on a critical failure up to 4); `decayStep` reduces by 1 at each 86400-second step, never below 0, and reports `ended` at 0; `extendStep` adds the round; `saveDue` is true only at or after `nextSaveAt`. Run `npx vitest run tests/npc-ongoing-effects.test.mjs`: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2381): the ongoing-effects table and record maths`.

---

### Task 2: Offer and apply (groups A and B first application)

**Files:**
- Create: `scripts/npc-ongoing-execute.mjs` (`executeOngoing(ctx, deps)`: per target a legality check (immunity window, range, filters), the save through `deps.rollSave`, the degree's conditions through `deps.applyCondition`, the record effect through `deps.createRecord` (which wraps `createTimedEffectFromRules` and, for a curse entry, `buildCurseRecord`), the immunity window through the module's `setNpcAbilityImmunityUntil`, one card naming the save, the effect and its duration)
- Modify: `scripts/agent-candidates.mjs` (the vocabulary: one `ongoing` candidate per legal target, preferring a target not already carrying its effect or immunity), `scripts/dungeon-combat.mjs` (**call-through lines only**: the table load, the vocabulary line, one dispatch branch `if (candidate.family === "ongoing") return executeOngoing(..., ONGOING_CORE)` and the frozen `ONGOING_CORE`), `scripts/module.mjs` (table load)
- Test: `tests/npc-ongoing-execute.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1's entry and record shapes.
- Produces: `executeOngoing(ctx, deps) -> { performed, text, gmNote? }`; the created effect carries `flags.pf2e-dungeon-crawl.ongoing` as in Global Constraints.

- [x] **Step 1: Write the failing tests** (compendium-shaped and live-shaped fixtures): each degree of each ability gives its conditions, values, durations and immunity (Braincloud unlimited Stupefied 2; Dancer's Clumsy 1 and Stupefied 1 and a 24-hour immunity; Vanth's four degrees with a permanent critical failure; All Becomes Flame's three durations as a curse record; Isolating Words 1 minute or permanent; Hurtful Critique through its effect; Wrath of Fate indefinite Slowed 1; the Lamia stack's first application); an immune target is skipped; nothing is spent when no legal target exists; the GM notes are on the card. Run `npx vitest run tests/npc-ongoing-execute.test.mjs`: FAIL.
- [x] **Step 2: Implement.**
- [x] **Step 3: Run to verify they pass**, plus `tests/curse.test.mjs` and `tests/save-outcome-effects.test.mjs` (neighbours; `ls tests | grep -i "curse\|save-outcome"`). PASS.
- [x] **Step 4: Commit** `feat(#2381): apply ongoing effects`.

---

### Task 3: The schedule (repeat saves, stacking, decay)

**Files:**
- Create: `scripts/ongoing-schedule.mjs` (`dueRepeatSaves(actor, now)`, `runTurnStartSaves(combat, combatant, deps)`, `runWorldTimeDecay(now, deps)`, `onConditionGained(actor, slug, deps)` for Vanth's dying rule)
- Modify: `scripts/npc-ongoing-execute.mjs` (Task 2's file): a repeat application of a stacking entry calls `stackStep`; `scripts/module.mjs` (one registration line for the `updateWorldTime` hook and the turn-start call), `scripts/dungeon-combat.mjs` (one call-through line)
- Test: `tests/ongoing-schedule.test.mjs` (new)

- [x] **Step 1 (live gate, worker, read-only):** read a creature's `dying` gain through the real condition hook and print the event the module sees; read `game.time.worldTime` before and after a time advance. Record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests:** an AI-controlled target with a due Will save rolls it at turn start; a pass ends only this source's effect (Braincloud once per day, Dancer's once per hour); a player-controlled target gets one GM whisper and no roll; a not-yet-due save rolls nothing; Vanth's stupefied value rises by 1 on each gain of dying up to the cap (4, or 6 for the Warrior) and a permanent critical failure never expires; the Lamia stack rises and decays by 1 per 24 hours of world time and the effect ends at 0. Run `npx vitest run tests/ongoing-schedule.test.mjs`: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2381): ongoing-effect schedule`.

---

### Task 4: Group C (extension, compulsion, Fiddle)

**Files:**
- Modify: `scripts/npc-ongoing-execute.mjs` (a reuse on a later round extends the effect on each already-affected creature by 1 round through `extendStep`; an immune creature is not extended), `scripts/sustained-effects.mjs` or the existing `withCompulsion` seam via a new `compulsion` record on the Beckoning Call effect (the creature must Stride closer, adjacent means it stays still: the existing `compelledCandidates`), `scripts/ongoing-schedule.mjs` (Beckoning Call's critical-failure new save if attacked)
- Test: `tests/ongoing-extend.test.mjs` (new)

- [x] **Step 1: Write the failing tests:** Beckoning Call fails: Fascinated 1 round and the AI's candidates are narrowed to approaching the rusalka (`compelledCandidates`); a reuse extends it by one round for all affected and not for a creature that saved (24-hour immunity); Worm Trill likewise and its critical failure is not ended by hostile actions; Fiddle: success gives a 10-minute immunity, failure Off-Guard and -10 Speed, critical failure also Slowed 1, and no new saves while the source fiddles on consecutive rounds. Run `npx vitest run tests/ongoing-extend.test.mjs tests/sustained-effects.test.mjs`: FAIL.
- [x] **Step 2: Implement.**
- [x] **Step 3: Run to verify they pass.** PASS.
- [x] **Step 4: Commit** `feat(#2381): extend-on-reuse effects`.

---

### Task 5: Wiring check, audit rows and architecture

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` and the offered-count floor `MIN_OFFERED_COUNT` in `tests/npc-self-parse-coverage.test.mjs` (the abilities' rows move to offered), `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS` for each of the 14 to #2381), `docs/architecture.md` (via `update-architecture-docs`: the three new `scripts/` files and their importers)
- Test: `tests/npc-ongoing-wiring.test.mjs` (new)

- [x] **Step 1: Write the failing wiring test** (the wiring-red requirement). Run: FAIL before Tasks 1 to 4, PASS after.
- [x] **Step 2: Update the fixture and count**; run the coverage tests; refresh the architecture docs; run each mutation once by hand and note on the ticket.
- [x] **Step 3 (live gate, worker, owner-confirmed for any Foundry write):** a Shoggti's Braincloud on a test PC: Stupefied 2 unlimited, a GM whisper when the daily save is due; a Lamia's Caress failed twice gives Stupefied 2 and decays after 24 hours of world time; a Rusalka's Beckoning Call pulls an AI creature toward it and extends on reuse. Record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 4: Commit** `feat(#2381): audit rows and architecture`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2381, stays open"). Do not hand-bump `module.json`.

---

## Gate

- **Architecture impact:** three new `scripts/` files (`npc-ongoing-effects.mjs`, `npc-ongoing-execute.mjs`, `ongoing-schedule.mjs`) imported by `agent-candidates.mjs`, `dungeon-combat.mjs` and `module.mjs`; Task 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 5 Step 3.
- **Owner-review points:** (1) the owner approves each table row at plan time (umbrella #1613 rule): the 20 rows above, including the four extra texts; (2) the repeat-save schedule is world time, a PC's due save is a GM whisper (the spec's choice); (3) All Becomes Flame, Isolating Words and Wrath of Fate are recorded curses/effects with GM notes for what the module cannot rewrite; (4) Cinder Archdragon's DC is 43, not the spec's 39.
- **Ordering:** edits `agent-candidates.mjs`, `dungeon-combat.mjs` seams, the audit fixture and `tools/npc-self-audit.mjs`, shared with the other open plans: run one at a time. It is the largest of the current plans (five tasks); the dispatcher may split Tasks 4 and 5 off after Task 3 if a worker's session runs long.
