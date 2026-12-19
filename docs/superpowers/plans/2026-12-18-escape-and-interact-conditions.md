# Conditions Ended by Escape or Interact Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ten abilities (11 exact texts) that hold a condition on the victim until it Escapes, takes Interact actions or a timer runs out are offered to the AI and resolved with an "ended by" record on the applied effect.

**Architecture:** A reviewed table (`data/npc-ended-by-abilities.json`) pinned per text by `descriptionHash`, a pure module (`scripts/npc-ended-by.mjs`: validator, matcher, the pure steps `interactStep`, `timerExpired`, `escapeDegree`) and an executor (`scripts/npc-ended-by-execute.mjs`) that rolls the save per target, applies the degree's conditions through the existing condition path and creates one module effect carrying `flags.pf2e-dungeon-crawl.endedBy`. The Escape side generalises `flash-web.mjs` (`escapeWebCandidates`, `executeEscapeWeb`, `onEscapeMessage`, `escapeDegreeFromRoll`) from the one `flashWeb` marker to any effect with an `endedBy.escape` DC, without changing the web's own behaviour. Interacts: the AI takes them as candidates (an adjacent AI ally may too); a player's Interact is counted by a GM whispered button. Smother is one more entry on #2371's Smothering Grasp table (closed, merged). Amber Strikes is offered after a successful Strike (#2368's `lastStrike` requirement). `dungeon-combat.mjs` gets only call-through lines (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-14-escape-and-interact-conditions-design.md`. Refs #2382, #1613.

## Global Constraints

- **Entries** (hashes computed from the real pf2e 8.7.2 items with `descriptionHash`; one per distinct text; numbers per the pack):

| Ability | Carried by | Hash | Save | How it ends / key numbers |
|---|---|---|---|---|
| Hair Snare | Korred | `0d85d236ce2b18` | Reflex DC 21, recharge 1d4 rounds, adjacent creature | failure: -10-foot circumstance penalty to all Speeds until it Escapes (DC 21) or the korred uses Hair Snare again (the previous snare drops); critical failure: Immobilized on the same terms; the system's `Effect: Hair Snare` |
| Ravenous Earthunholy | Urglid | `12f00fb515b5b0` | Reflex DC 30 | failure: Restrained, Escape DC 30; 3 rounds restrained is buried 6 feet and suffocating within 1 minute, and a creature slain rises as a Ghoul: **GM notes** (burial has no model) |
| Amber Strikes | Sorvuth-Ka | `086e2fa9e71d15` | per option | requires the previous action was a successful Strike against the target (free if that was a critical hit). Crystallize: Reflex DC 48, Immobilized and Off-Guard until it Escapes; falls if flying. Inject: Fortitude DC 48, Sickened 2 (3 on a critical failure). Splash: Dazzled until the end of its next turn. The blood's counteract (rank 10, +38) and the blood pool are **GM notes** |
| Cone of Chalk | Living Graffiti (Chalk) | `10b04090539dea` | Reflex DC 20, 15-foot cone, recharge 1d4 rounds | Blinded for 1 round or until the victim takes 1 Interact |
| Viscous Choke | Fuath | `1b614f95f9d30f` | Reflex DC 17, once per day, 30 feet, one air-breathing creature | holds its breath for 1 minute; a total of 3 Interact actions by the victim or adjacent creatures (not consecutive, any creature) wipe the film away, then a new Reflex save at +2 circumstance ends it |
| Stick a Fork in It | Animated Cookware Swarm | `00ebf7f7b430bd` | Reflex DC 17 | critical success unaffected; success -10-foot circumstance penalty to Speeds while in the swarm's space; failure also cannot Step until it leaves the space; critical failure Immobilized until it Escapes (DC 17) or uses 2 Interact actions |
| Stick a Fork in It | Animated Silverware Swarm | `13f427f5d032d4` | the same text with silverware | as above |
| Web Burst | Ether Spider | `131500300b4285` | Reflex DC 22, 30-foot cone, once per day | Immobilized "as ethereal web trap", ended by Escape (the web's DC, 22 here) |
| Hydraulic Asphyxiation | Merfolk Wavecaller | `088b98579fdd5d` | Fortitude DC 18 | requires the target fully submerged, within 30 feet and holding its breath; Immobilized for 1 round and loses 1d4 rounds of air (twice that on a critical failure), through the breath machinery |
| Rootbound | Gathlain Wanderer | `0df7b031b02693` | Fortitude DC 17, 2 actions | requires the gathlain is not flying; Grabbed until the start of the gathlain's next turn |
| Smother | Omox | `0c03ca5c770500` | Fortitude DC 32 | requires a creature Grabbed or Restrained; Blinded and holding its breath or suffocating for as long as the omox holds it: an entry in the grab-save table (`npc-grab-save-abilities.json`, `smotheringGrasp`), not in the new table |

- **The record** (`flags.pf2e-dungeon-crawl.endedBy` on the effect): `{ source: { combatantId, itemName }, escape: { dc } | null, interact: { needed, done, by: "victim" | "victimOrAdjacent", then: "end" | { saveStat, dc, bonus } } | null, timer: { untilRoundTurn? , untilNextTurnOf? , rounds? } | null, replaces: <ability slug> | null }`.
- **Escape** (RAW: the system's Escape action against the effect's DC): an AI creature carrying the effect gets an Escape candidate costing 1 action; a player's Escape roll is read from chat exactly as the web does (`onEscapeMessage`: roll option `action:escape`, outcome success or critical success, or the roll total against the record's DC when the card has no outcome). A success ends the effect and removes only the conditions that effect applied.
- **Interact:** an AI victim gets an Interact candidate (1 action) while an `interact` record is live; an adjacent AI ally may take it toward a "victimOrAdjacent" count. A player's Interact cannot be observed: the GM gets a whispered card with a button "Interact done (n of N)" that counts it, rolls any follow-up save at the stated bonus and ends the effect on the last one.
- **Hair Snare's reuse** drops the korred's earlier snare (the record's `replaces` names it; the older effect is deleted when a new one is applied by the same source).
- **Timers:** Rootbound ends at the start of the gathlain's next turn; Hydraulic Asphyxiation's Immobilized ends after 1 round; Web Burst ends on Escape only.
- **Left out** (GM notes): burial and digging out (Ravenous Earthunholy), the counteract and blood pool (Amber Strikes), plural grabbers of the Omox.
- Runtime change: world reload, no restart. Agents do not bump `module.json` (#2386). "Refs #2382, stays open"; after the last task merges the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability | item description HTML | hash per row; `system.actions.value`, `system.frequency` (`{ max, per, value }`), traits (an Array), read in Task 1 Step 1 for all 11 |
| pack effects | `Effect: Hair Snare`, `Effect: Stick a Fork in It` | `fromUuid` returns an effect with `system.duration { value, unit, expiry }`; a created effect's `flags` is an object |
| Escape roll | n/a | a chat message with `flags.pf2e.context.options` including `action:escape`, `context.outcome` possibly missing (the web's #2062 handling) |
| submerged / holding breath | n/a | the breath machinery's state for the victim (`submerged-regions.mjs`, `breathesAir`); Task 4 Step 1 reads it live |
| last Strike | n/a | the event log's `lastStrike` requirement (#2368, `npc-grab-save.mjs` `REQUIRES`), the same read the blood-drain rows use |
| flying | n/a | `actor.system.movement.speeds` / the flying condition; read live |
| combatant control | n/a | `combatant.getFlag(MODULE_ID, "agentControlled") === true` |

Type branches: AI versus player victim; Escape success versus failure; first Interact versus the last; a reuse of Hair Snare by the same korred; an ally Interact versus the victim's.

## Review Focus

- A changed description drops only its row (Task 1).
- An Escape success removes the effect and only the conditions it applied; a failure leaves it (Task 2).
- Viscous Choke needs exactly 3 Interacts from any mix of victim and adjacent creatures, then rolls the +2 save; Cone of Chalk ends on 1; the Stick a Fork critical failure on 2 (Task 3).
- The GM button never counts past the needed number and ends the effect on the last Interact (Task 3).
- A second Hair Snare by the same korred removes the first (Task 2).
- Amber Strikes is offered only after a successful Strike against that target (Task 4).

## Wiring-red and mutation requirement

- **Wiring red:** Task 5's wiring test drives the real vocabulary builder, dispatch, executor and the Escape/Interact candidate builders with a Korred and a Fuath against fixture victims; it must **fail** while the table, executor or candidates are absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** ending Viscous Choke after 2 Interacts (Task 3); ending on a failed Escape (Task 2); not dropping the old snare (Task 2); offering Amber Strikes without a prior Strike (Task 4); swapping two hashes (Task 1, pin test); making the Rootbound timer one round (Task 4).

---

### Task 1: Table, matcher and pure record steps

**Files:**
- Create: `data/npc-ended-by-abilities.json` (10 rows; Smother lives in the grab-save table), `data/schema/npc-ended-by-abilities.schema.json`, `scripts/npc-ended-by.mjs` (`validateEndedByTable`, `loadEndedByTable`, `getEndedByTable`, `setEndedByTable`, `endedByEntryFor(item)`, `interactStep(record) -> { record, finished, followUp }`, `timerExpired(record, combat, now) -> boolean`, `escapeSucceeded(roll, dc) -> boolean` reusing `escapeDegreeFromRoll`)
- Modify: `data/npc-grab-save-abilities.json` (one `smotheringGrasp` row: `key: "grab-save|smother-omox-0c03"`, `descriptionHash: "0c03ca5c770500"`, `dc: 32`, `requires: "heldGrabbedOrRestrained"`, `save: "fortitude"`, `blinded` and `holdBreath` `{ whileGrabbed: true }`, `limitations`, `reviewer`, `fixture`)
- Test: `tests/npc-ended-by.test.mjs` (new), `tests/npc-grab-save-table.test.mjs` (neighbour; `ls tests | grep -i grab-save`)

**Interfaces:**
- Produces: the row shape `{ key: "ended-by|<slug>|<creature>-<hash4>", name, descriptionHash, save { stat, dc }, shape?, requires?, degrees { criticalSuccess, success, failure, criticalFailure }, endedBy, effectUuid?, gmNotes, reviewer, fixture }`; `interactStep` counts one Interact (`done + 1`), returns `finished: true` at `needed`, and the `then` follow-up.

- [ ] **Step 1 (live gate, worker, read-only):** read all 11 abilities' items from the world; print each hash against the table above, `system.actions.value`, `system.frequency` and traits; `fromUuid` the two pack effects and print `system.duration` and `system.rules`; read the Ether Spider's existing web trap handling to reuse its DC for Web Burst. Record on the ticket.
- [x] **Step 2: Write the failing tests:** every row loads without problems and its fixture equals its entry; a changed text drops only its row; `interactStep` counts 1 to 3 for Viscous Choke and finishes on the third with the +2 Reflex follow-up, finishes at 1 for Cone of Chalk and at 2 for the Fork's critical failure; `timerExpired` is true at the gathlain's next turn start and after 1 round. Run `npx vitest run tests/npc-ended-by.test.mjs tests/npc-grab-save-table.test.mjs`: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2382): the ended-by table and record steps`.

---

### Task 2: Apply and Escape (Hair Snare, Ravenous Earthunholy, Web Burst, Stick a Fork)

**Files:**
- Create: `scripts/npc-ended-by-execute.mjs` (`executeEndedBy(ctx, deps)`: per target the save through `deps.rollSave`, the degree's conditions and penalties through `deps.applyCondition`/`deps.createRecord` (`createTimedEffectFromRules`, `save-outcome-effects.mjs`), the `endedBy` flag, the replaced earlier effect removed, one card naming the save, the condition and how it ends; `endedByEscapeCandidates(combatant, deps)`)
- Modify: `scripts/flash-web.mjs` (`onEscapeMessage` and `freeFromWeb` generalised to any effect carrying `endedBy.escape`, the web's marker still handled exactly as before), `scripts/agent-candidates.mjs` (the vocabulary and the Escape candidate), `scripts/dungeon-combat.mjs` (**call-through lines only**: table load, vocabulary line, one dispatch branch, a frozen `ENDED_BY_CORE`), `scripts/module.mjs` (table load)
- Test: `tests/npc-ended-by-execute.test.mjs` (new), `tests/flash-web.test.mjs` (neighbour; `ls tests | grep -i flash-web`)

- [x] **Step 1: Write the failing tests** (compendium-shaped and live-shaped fixtures): each degree of each ability applies its conditions and penalties; an AI Escape success removes the effect and only its conditions; a failure leaves it; a player's Escape roll message (with and without `outcome`) ends it; a second Hair Snare from the same korred removes the first; Ravenous Earthunholy carries the burial GM note. The web's existing tests stay green. Run `npx vitest run tests/npc-ended-by-execute.test.mjs tests/flash-web.test.mjs`: FAIL.
- [x] **Step 2: Implement.**
- [x] **Step 3: Run to verify they pass.** PASS.
- [x] **Step 4: Commit** `feat(#2382): Escape-ended effects`.

---

### Task 3: Interact actions and the GM button (Cone of Chalk, Viscous Choke, Stick a Fork's critical failure)

**Files:**
- Modify: `scripts/npc-ended-by-execute.mjs` (`endedByInteractCandidates(combatant, deps)`, `executeInteract(args, deps)`: counts one Interact via `interactStep`, ends the effect on the last or rolls the follow-up save), create `scripts/ended-by-gm-card.mjs` (`postInteractCard(effect)`, `onInteractButton(message, { isActiveGm })`: the whispered card with the button "Interact done (n of N)", wired like the module's other GM card handlers), `scripts/module.mjs` (one registration line for the button handler)
- Test: `tests/ended-by-interact.test.mjs` (new)

- [ ] **Step 1 (live gate, worker, read-only):** read how an existing module whispered GM card with a button is built and handled (grep `renderChatMessage` in `curse-panel.mjs`/`counteract` for the precedent) and use that precedent. Record on the ticket.
- [x] **Step 2: Write the failing tests:** an AI victim and an adjacent AI ally (for Viscous Choke) get an Interact candidate; counts reach 3 and the +2 Reflex save is rolled and ends or keeps the effect by its degree; Cone of Chalk ends on 1; the Fork's critical failure on 2; the GM button counts a player's Interact, never past `needed`, and ends the effect on the last; a non-GM click does nothing. Run `npx vitest run tests/ended-by-interact.test.mjs`: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2382): Interact-ended effects and the GM button`.

---

### Task 4: Timers, Amber Strikes and Hydraulic Asphyxiation

**Files:**
- Modify: `scripts/npc-ended-by-execute.mjs` (Rootbound's `untilNextTurnOf` timer, Hydraulic Asphyxiation's 1-round Immobilized and its air loss through the breath machinery (`submerged-regions.mjs`), Amber Strikes' three options chosen by the AI: Crystallize when the target is not already Immobilized, else Inject, else Splash; the `lastStrike` requirement through `npc-grab-save.mjs`'s read; falling for a flying Crystallize target by the existing fall helper)
- Create: `scripts/ended-by-timers.mjs` (`expireTimers(combat, combatant, deps)`, called from the existing turn-start call-through)
- Test: `tests/ended-by-timers.test.mjs` (new)

- [ ] **Step 1 (live gate, worker, read-only):** read a submerged breath-holding creature's air state live; read the fall helper's entry point. Record on the ticket.
- [x] **Step 2: Write the failing tests:** Rootbound's Grabbed ends at the gathlain's next turn start and not before; Hydraulic Asphyxiation is offered only to a submerged, breath-holding creature within 30 feet and loses 1d4 rounds (2d4 on a critical failure); Amber Strikes is offered only after a successful Strike against that target, free after a critical hit, and each option applies its text. Run `npx vitest run tests/ended-by-timers.test.mjs`: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2382): timers and Amber Strikes`.

---

### Task 5: Wiring check, audit rows and architecture

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` and `MIN_OFFERED_COUNT` in `tests/npc-self-parse-coverage.test.mjs` (the 11 texts move to offered), `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS` for the 10 abilities to #2382), `docs/architecture.md` (via `update-architecture-docs`: the new `scripts/` files and their importers)
- Test: `tests/npc-ended-by-wiring.test.mjs` (new)

- [x] **Step 1: Write the failing wiring test** (the wiring-red requirement). Run: FAIL before Tasks 1 to 4, PASS after.
- [x] **Step 2: Update the fixture and count**; run the coverage tests; refresh the architecture docs; run each mutation once by hand and note on the ticket.
- [ ] **Step 3 (live gate, worker, owner-confirmed for any Foundry write):** a Fuath's Viscous Choke on a test PC: the GM whisper button counts three Interacts and the +2 save is rolled; a Korred's Hair Snare on an AI creature: it Escapes by its Escape candidate. Record on the ticket.
- [x] **Step 4: Commit** `feat(#2382): audit rows and architecture`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2382, stays open"). Do not hand-bump `module.json`.

---

## Gate

- **Architecture impact:** three new `scripts/` files (`npc-ended-by.mjs`, `npc-ended-by-execute.mjs`, `ended-by-gm-card.mjs`, plus `ended-by-timers.mjs`) imported by `agent-candidates.mjs`, `flash-web.mjs`, `dungeon-combat.mjs` and `module.mjs`; Task 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 5 Step 3.
- **Owner-review points:** (1) the owner approves each row at plan time (umbrella #1613 rule): the 11 texts above (Stick a Fork has two); (2) the GM button for a player's Interacts is the spec's design; (3) Amber Strikes' option choice by the AI (Crystallize first, then Inject, then Splash) is this plan's call; (4) the Amber Strikes riders, burial and the Omox's plural grabbers are GM notes.
- **Ordering:** edits `flash-web.mjs`, `agent-candidates.mjs`, the `dungeon-combat.mjs` seams, the audit fixture and `tools/npc-self-audit.mjs`, shared with the other open plans: run one at a time. Smother (Task 1's grab-save row) depends on #2371, which is merged.
