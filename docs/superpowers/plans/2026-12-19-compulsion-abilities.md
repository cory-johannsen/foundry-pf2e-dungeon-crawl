# Compel Condemned, Luring Cry and False Foe Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI uses Compel Condemned (Catrina, Yianyin), Sound Mimicry feeding Luring Cry (Leucrotta; Graul's Sound Mimicry is a different text), and False Foe (Japalisura), each as a reviewed ability pinned by text.

**Architecture:** Compel Condemned is two entries in the existing group C ongoing table (`data/npc-ongoing-effects.json`, like Beckoning Call: compulsion `moveToward`, `extend` by 1 round). Sound Mimicry and Luring Cry are new: a deceived-record flag plus the event-log requirement, in a new `scripts/sound-mimicry.mjs` with a small reviewed table `data/npc-sound-mimicry.json`. False Foe is a reviewed entry in the same group C machinery with a new compulsion kind `attackTarget` (the seam gains an attack-this-creature variant), in a new `scripts/false-foe.mjs`. `dungeon-combat.mjs` gets deps-bag and call-through lines only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-compulsion-abilities-design.md`. Refs #2765, #2381, #1613, #1574.

## Global Constraints

- **Pack texts (8.7.2), quoted, with plain-text `descriptionHash` (printed by the planner; the worker re-prints in Task 1 Step 1):**
  - **Compel Condemned, Catrina** `120c8d48220a4d` (1 action, divine/incapacitation/mental; Will DC 22), **Yianyin** `1a31bf9ec8fc4d` (DC 25): "telepathically compels a creature within 30 feet to approach and allow the catrina to kiss them... Success: unaffected and temporarily immune to Compel Condemned for 24 hours. Failure: must spend each of its actions to move closer to the catrina as quickly as possible while avoiding obvious dangers. If adjacent, it stays still and doesn't act. If the creature takes any damage, the effect ends and the creature is temporarily immune to Compel Condemned for 24 hours. This effect lasts for 1 round, but if the catrina uses this ability again on subsequent rounds, it extend the duration by 1 round for all affected creatures. Critical Failure: As failure, but damage does not end the effect."
  - **Sound Mimicry, Leucrotta** `06cd0482cf442b` (1 action): "...attempts a Deception check against listeners' Will DC to fool them. The leucrotta gains a +4 bonus to this Deception check if it has listened to the creature it's imitating for at least 10 minutes at any point in the last 24 hours. The leucrotta can't duplicate voice-based abilities or spells... can't imitate speech in languages it doesn't know." **Graul** `0bcd110decda4a` (a different text, no +4: it "doesn't need to understand the language it's mimicking") is a separate row without the toggle and without Luring Cry.
  - **Luring Cry, Leucrotta** `0b28bb28b9348c` (2 actions, aura/incapacitation/linguistic/mental/primal; 60 ft): "Requirements The leucrotta's last action was Sound Mimicry. Each creature within the emanation that was deceived by Sound Mimicry must succeed at a Will save (DC 19) or become Fascinated and compelled to move toward the sound of the leucrotta's voice on their turn. Fascinated creatures are also Off-Guard. If the leucrotta attacks, the fascinated condition ends only for the creature that is attacked. If the leucrotta speaks a creature's name while using its Luring Cry, that creature takes a -2 circumstance penalty to their saving throw to resist the ability. On a successful save, a creature is temporarily immune to Luring Cry for 24 hours."
  - **False Foe, Japalisura** `1fe4c1b7c151ab` (1 action, divine/incapacitation/mental; frequency once per round): "...attempting a Deception check against the target's Perception DC. Critical Success: For 1 minute, the target believes that one creature of the japalisura's choice is its mortal foe, spending all its actions to reach and attack that creature. At the end of each of its turns, the target can attempt a Will save (DC 32) to end the effect early. Success: As critical success except the effect ends at the end of the creature's first turn, without the need for a Will save. Failure: The target sees through the japalisura's attempts at misdirection and is temporarily immune to False Foe for 1 day." **A critical failure has no listed effect: none is applied.**
- **Compel Condemned (spec 1, Task 1):** two entries `ongoing|compel-condemned|<slug>`, group C, cost 1, `shape { type: "single", rangeFeet: 30 }`, save will DC 22 / 25, `excludeTraits: []`; degrees: success and critical success `{ none: true, immuneSeconds: 86400 }`; failure and critical failure Fascinated-free compulsion: no condition granted (the text grants none), `recordSeconds: 6`, `compulsion { kind: "moveToward" }`, `extend { rounds: 1, resave: false }`; `attacked`: a failure ends on **any damage** and grants the 24-hour immunity, a critical failure keeps (`attacked { failure: "free", criticalFailure: "keep" }` plus a new `immuneOnFree: 86400` field the validator accepts only with `attacked.failure: "free"`); the extension applies to **all affected creatures** (the existing `extend` loop over the source's records, Task 1 Step 1 confirms it extends every record of that source, else extends all).
- **Sound Mimicry and Luring Cry (spec 2, 3, Task 2):** `data/npc-sound-mimicry.json`: `{ key, name, descriptionHash, cost: 1, listenerBonusToggle: true | false, followUp: "Luring Cry" | null }` (validator, loader and matcher like the other reviewed tables). Execution: a Deception check (the actor's Deception modifier) against **each listener's Will DC** (the creatures within hearing: foes with a token in the combat, within 60 feet and not deafened, the Luring Cry range; the worker reads a deafened-state helper in Step 1); a listener whose DC is beaten is deceived; the Leucrotta's +4 is a GM toggle on the card (default off). The result is stored as a combat-flag record `soundMimicry = { casterId, round, deceivedIds }` read only by Luring Cry and **ended by the caster's next action** (cleared when the caster performs any action that is not Luring Cry's offer, and at turn end). Luring Cry requires `lastActionWas` Sound Mimicry (the event log, `creature-events.mjs`, as the text says) **and** at least one deceived creature in the record; each deceived creature in a 60-foot emanation rolls Will DC 19 (-2 circumstance if the card's speak-name toggle is on, default off); failure applies Fascinated and Off-Guard and a compulsion toward the Leucrotta (the existing `moveToward` seam); a success grants 24-hour immunity; if the Leucrotta attacks, the Fascinated of **the attacked creature only** ends. Voice-based abilities and spells cannot be duplicated and the language limit are card notes.
- **False Foe (spec 4, Task 3):** an ongoing-style entry in a new small table or the group C table (the worker follows Task 3 Step 1): the Japalisura rolls Deception against an adjacent creature's Perception DC; critical success: a record for 1 minute (`recordSeconds: 60`) naming the **chosen creature** (the module picks the target's best enemy that is not the Japalisura, the nearest, tie by lowest HP) with the compulsion kind `attackTarget { targetId }`, and an end-of-turn Will DC 32 save (`repeat`) that ends it on a success; success: the same record ending at the end of the target's first turn without a save; failure: 24-hour... the text says "1 day": `immuneSeconds: 86400`; critical failure: nothing. The seam variant (`compelledCandidates`, `sustained-effects.mjs` ~348): for `attackTarget` the narrowed candidates are the Stride toward the chosen creature and the Strike against it (the target's best Strike, the first Strike candidate with `targetId` the chosen creature), or end the turn when no route; a player character's turn is a GM whisper (as #2381). Frequency once per round (the item's `frequency`).
- **AI (spec 5):** each entry is offered when its requirement holds, preferring a target not already compelled or immune; Luring Cry only straight after a Sound Mimicry that deceived at least one creature.
- **Display (spec 6):** cards name the save or check, the effect, the end time and the immunity.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2765, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability items | `type: "action"`, `actions.value` 1 or 2, `system.frequency` `{ max, per }` | same live; Task 1 Step 1 prints hashes on live Catrina, Leucrotta, Japalisura |
| ongoing record | n/a | `flags[MODULE_ID].ongoing` on a module effect, as Beckoning Call writes it; Task 1 Step 1 prints a live record |
| event log | n/a | `getCreatureLog(combat, combatant)` entries `lastActionWas`/`usedAbilityRecently` read (`combat-leaves-3.mjs` ~1014) |
| Will DC / Perception DC | `system.saves.will.dc.value`, `system.perception.dc.value` | read from live actors in Tasks 2-3 Step 1 |

Type branches: success versus failure versus critical failure; damage ending a failure but not a critical failure; deceived versus unbeaten listener; speak-name toggle; a chosen creature that is dead or unreachable.

## Review Focus

- A reuse extends every affected creature by one round; damage frees a failure (with immunity) but not a critical failure (Task 1).
- Luring Cry is offered only straight after a Sound Mimicry that deceived someone, and only deceived creatures roll (Task 2).
- A False Foe critical failure applies nothing; the chosen creature is never the Japalisura; the compelled creature attacks rather than only approaches (Task 3).
- A changed text disables its row only (Tasks 1-3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's test runs the real tables and executors on live-shaped actors with stubbed dice and saves, including the seam; it must fail while any row, validator field or deps line is absent.
- **Mutations (each turns the named test red, run once, noted on the ticket):** damage freeing a critical failure (Task 1); extending only one creature (Task 1); Luring Cry without a deceived record (Task 2); a False Foe critical failure applying an effect (Task 3); choosing the Japalisura as the foe (Task 3); changed hash (Tasks 1-3).

---

### Task 1: Compel Condemned

**Files:** Modify `data/npc-ongoing-effects.json` (two entries), `scripts/npc-ongoing-effects.mjs` (`immuneOnFree` field and its fence), `scripts/npc-ongoing-execute.mjs` (apply `immuneOnFree` when damage frees the record). Test: `tests/compel-condemned.test.mjs`; regression `tests/npc-ongoing*.test.mjs`.

- [ ] **Step 1 (live gate, read-only):** print both hashes (expect those above; a mismatch stops the task) and how a reuse extends Beckoning Call's records; paste on #2765.
- [ ] **Step 2: Write the failing tests:** Review Focus line one; the rest from the spec's testing section (an adjacent creature stays still; a success grants immunity). FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/compel-condemned.test.mjs tests/npc-ongoing*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2765: Compel Condemned`).

### Task 2: Sound Mimicry and Luring Cry

**Files:** Create `scripts/sound-mimicry.mjs` (`validateSoundMimicryTable`, `loadSoundMimicryTable`, `getSoundMimicryTable`, `setSoundMimicryTable`, `soundMimicryEntries`, `executeSoundMimicry`, `luringCryEntries`, `executeLuringCry`), `data/npc-sound-mimicry.json` (Leucrotta, Graul, Luring Cry rows), `scripts/dungeon-combat.mjs` (deps/call-through lines, the four candidate-family places). Test: `tests/sound-mimicry.test.mjs`.

**Interfaces:** `executeSoundMimicry(combat, combatant, candidate, deps) -> Promise<{ performed, text, tone, gmNote? }>`; `luringCryEntries(combat, combatant, item, deps) -> entry[] | null` (null: not a reviewed Luring Cry; `[]`: not offered now); never throw.

- [ ] **Step 1 (live gate, read-only):** print the hashes (expect `06cd0482cf442b`, `0bcd110decda4a`, `0b28bb28b9348c`), a live creature's Will DC path and a deafened-state reader, and how the event log answers `lastActionWas`; paste on #2765.
- [ ] **Step 2: Write the failing tests:** deceived listeners recorded, an unbeaten DC not; the +4 toggle; Luring Cry offered only straight after a deceiving Sound Mimicry (the record ends with the caster's next action); only deceived creatures roll; the -2 toggle; failure applies Fascinated, Off-Guard and the compulsion; success grants 24-hour immunity; an attack ends the Fascinated of the attacked creature only; Graul has no Luring Cry; changed text drops its row. FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/sound-mimicry.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2765: Sound Mimicry and Luring Cry`).

### Task 3: False Foe

**Files:** Create `scripts/false-foe.mjs` (`falseFoeEntry`, `chooseFoe`, `executeFalseFoe`); modify `scripts/sustained-effects.mjs` (`compelledCandidates`: the `attackTarget` kind), `data/npc-ongoing-effects.json` or a small own table per Step 1, `scripts/dungeon-combat.mjs` (deps lines). Test: `tests/false-foe.test.mjs`; regression `tests/sustained-effects*.test.mjs`.

**Interfaces:** `chooseFoe(combat, target, japalisura) -> combatantId | null` (the target's nearest enemy that is not the Japalisura, tie by lowest HP); `executeFalseFoe(...)` as above.

- [ ] **Step 1 (live gate, read-only):** print the hash (expect `1fe4c1b7c151ab`), whether a repeat end-of-turn save and a first-turn end are already expressible in the ongoing record (`repeat`, `recordSeconds`), and how a Strike candidate carries its `targetId`; paste on #2765.
- [ ] **Step 2: Write the failing tests:** critical success: 1-minute record naming the chosen creature, end-of-turn Will DC 32 save ends on a success; success: ends at the end of the first turn; failure: 1-day immunity; critical failure: nothing; once-per-round frequency; the seam moves toward and attacks the chosen creature, ends the turn with no route; a player's turn is a GM whisper; changed text drops the entry. FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/false-foe.test.mjs tests/sustained-effects*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2765: False Foe`).

### Task 4: Wiring, architecture and live check

**Files:** Modify `docs/architecture.md` (via `update-architecture-docs`); Test `tests/compulsion-wiring.test.mjs`.

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 2:** fix gaps.
- [ ] **Step 3: Run:** the wiring test, Tasks 1-3 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [ ] **Step 4: Mutations** (above), run once, noted on the ticket. **Step 5: Architecture:** `update-architecture-docs` (two new `scripts/` files, a table, imports); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification):** a Catrina compels a PC (movement, extension on reuse, damage frees it with immunity); a Leucrotta Sound Mimicry then Luring Cry on deceived PCs; a Japalisura False Foe sends a creature at another. Note results on the ticket. **Step 7: Commit** (`#2765: wire the compulsion abilities`).

---

## Gate

- **Architecture impact:** two new `scripts/` files and a table; Task 4 Step 5 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/` and `data/`: world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 6.
- **Design points (review notes):** (1) the module picks False Foe's chosen creature and the speak-name toggle; (2) the Leucrotta's 10-minute listening bonus is a GM toggle; (3) a False Foe critical failure applies nothing because the text lists none; (4) the Graul's Sound Mimicry is a different text and carries no Luring Cry; (5) Compel Condemned's "all affected creatures" extension follows the existing group C loop.
- **Ordering:** 1, 2 and 3 are independent; 4 last. Tasks 1 and 3 touch `npc-ongoing-*.mjs` and `sustained-effects.mjs`, shared with other plans (#2764): run one at a time.
