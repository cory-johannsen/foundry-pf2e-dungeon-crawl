# Swarming Bites, Blood Drain and Suck Blood Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Mandragora Swarm and the Flea Swarm use Swarming Bites against every enemy in their own space, and the follow-ups that wait on it fire: the Mandragora Swarm's Blood Drain, the Flea Swarm's Suck Blood (the Task 2 that #1587's plan deferred here).

**Architecture:** A new reviewed table `data/npc-swarming-bites.json` and module `scripts/swarming-bites.mjs`, shaped like the Mandible Frenzy cost-scaled area save (`scripts/mandible-frenzy.mjs`: offer builder, executor, deps through the same four candidate-family places in `dungeon-combat.mjs`) but with an own-footprint area: the enemies whose token squares overlap the swarm's token. Rows carry the Bites' damage, save and rider (`exposure` to an affliction on a failure, or on a failed save for the Mandragora). The executor writes the damaged creatures to the creature event log (`executionResult.damagedIds`, `creature-events.mjs` ~97). Two new affliction entries (`data/npc-afflictions.json`). Blood Drain (Mandragora) is a new `mandragoraDrain` variant in `scripts/npc-drain-variants*.mjs` beside `middenwormDrain` (#2370), fired by the executor once per damaged enemy. Suck Blood is the deferred event-history entry with that plan's two schema extensions. `dungeon-combat.mjs` gets call-through and deps-bag lines only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-swarming-bites-design.md`. Refs #2799, #2370, #1587, #1574; the deferred design is `docs/superpowers/plans/2026-12-12-suck-blood-and-feed.md` Task 2. Other swarms are #2993.

## Global Constraints

- **Pack texts (8.7.2), quoted, with plain-text `descriptionHash` (printed by the planner; the worker re-prints in Task 1 Step 1):**
  - **Swarming Bites, Mandragora Swarm** `160ab60252af83` (1 action): "Each enemy in the swarm's space takes 7d8 piercing damage (basic Reflex save, DC 40, area-effect) and is exposed to mandragora swarm venom. A successful save negates the poison exposure."
  - **Swarming Bites, Flea Swarm** `131c347161efa6` (1 action): "Each enemy in the swarm's space takes (2d4+7) piercing damage and must attempt a basic Reflex save (DC 22, area-effect). A creature that fails its save is exposed to flea fever."
  - **Blood Drain, Mandragora Swarm** `0bdff90c779d95` (free action, trigger): "Trigger An enemy takes damage from the mandragora swarm's Swarming Bites action. The mandragora swarm drains blood from the creature, dealing 9d6 untyped damage. If the creature is a demon, fey, or sorcerer, the mandragora gains temporary Hit Points equal to the damage dealt. A creature that has its blood drained by a mandragora is Drained 2 until it receives healing of any kind or amount."
  - **Suck Blood, Flea Swarm** `1b25ea24adb6a4` (1 action): "Requirements The flea swarm's last action was Swarming Bites, and it dealt damage to at least one enemy. Effect The flea swarm drinks the creatures' blood. Each victim becomes Drained 1 and the swarm regains 3 HP for each victim drained."
  - The text of the other swarms' Swarming Bites (about thirty, each a different hash and rider) is **not** here (#2993).
- **Area (spec 1, owner-review point):** "the swarm's space" = the squares the swarm's token covers; an enemy whose token overlaps those squares (any shared square) is in it. New pure `enemiesInOwnSpace(combat, combatant, deps)` in `scripts/swarming-bites.mjs`: opponents with an actor and a token, not defeated, whose rectangle overlaps the swarm's token rectangle (`combat.scene.grid.size`, token `x/y/width/height` in grid units; Task 1 Step 1 prints a live swarm and an enemy sharing its square, which is legal for a swarm), with no line-of-sight requirement (the creature is in the swarm's own space). Allies and defeated creatures never count. Not offered with no enemy in the space.
- **Execution (spec 1):** the damage is rolled once; each enemy rolls its own Reflex save (`rollSave: rollNpcAbilitySave`, `applyBasicSaveDamage`, the Mandible Frenzy deps): critical success none, success half, failure full, critical failure double. **Exposure:** Mandragora: a failure or critical failure exposes to `mandragora swarm venom`, a success or critical success negates it (the text's "A successful save negates the poison exposure"); Flea: a failure or critical failure exposes to `flea fever`, a success none; the exposure uses `applyExposure` (`afflictions.mjs` ~348) as `giant-ant-army.mjs` ~324 does. The damaged creatures (outcome other than critical success **and** damage dealt greater than 0 read from the application) are returned in `damagedIds` so the event log records them. A failing step for one enemy never stops the others.
- **Afflictions (Task 1):** two entries in `data/npc-afflictions.json` shaped like Jungle Drake Venom, `reviewed.textHash` pinned to each pack affliction text (the worker reads them in Step 1): `mandragora-swarm-venom` (Fortitude DC 40, maximum 6 rounds): stage 1 4d6 poison and Stupefied 1 (1 round); stage 2 4d6 poison, Confused and Stupefied 1 (1 round); stage 3 6d6 poison, Confused and Stupefied 1 (1 round). `flea-fever` (Fortitude DC 19): stage 1 Drained 1 for 1d4 hours; stage 2 Drained 1 and Sickened 1 for 1 day; stage 3 Drained 2 and Sickened 1 for 1 day; stage 4 Drained 3 and Sickened 1 for 1 day; stage 5 dead. That the Drained can't be reduced or recovered naturally until cured is a card note. The durations in hours and days need the affliction schema's duration vocabulary: Task 1 Step 1 checks (`afflictions.mjs` `stage.duration` seconds) and the 1d4 hours is rolled at stage entry (the worker reads how a dice duration is handled; else a stage `durationFormula`, a small validator field).
- **Blood Drain, Mandragora (spec 3, Task 2):** a free-action trigger fired by the executor itself, once for **each damaged enemy** (never an undamaged one, never a critical success): 9d6 untyped damage, no save (`applyDamage`, untyped); **if the victim is a demon, fey or sorcerer** (traits `demon`, `fey`; a PC `actor.class?.slug === "sorcerer"`, #2367's reading) the swarm gains temporary HP equal to the damage dealt (the larger-of rule); the victim becomes **Drained 2 until it receives healing of any kind or amount** (the #2367 flagged `untilHealed` effect, `untilHealedEffect`, value 2; an existing Drained is raised to 2 only if lower, as `drainStep`). Implemented as `mandragoraDrain` in `npc-drain-variants.mjs` `VARIANT_ABILITIES` (requires: none, save: false, damage: true, living: false) with its apply function beside `middenworm`, pinned by hash `0bdff90c779d95`, **fired by the Swarming Bites executor** for each id in `damagedIds` (the entry's `followUp: "mandragoraDrain"`), not through the grab-save table (the swarm holds nobody).
- **Suck Blood, Flea Swarm (spec 4, Task 3):** the deferred entry: `event-history|suck-blood-flea-swarm`, requirements `[{ type: "lastActionWas", name: "Swarming Bites", damaged: true }]`, `heal: { perDamaged: 3 }`, `rider: { kind: "condition", slug: "drained", value: 1, targets: "damaged" }`, `fixture { name: "Suck Blood", cost: 1, descriptionHash: "1b25ea24adb6a4" }`, **with that plan's two schema extensions**: (1) `heal.perDamaged` valid without `excessAsTempHp` and `tempHpMinutes` when neither is given (still invalid with only one); (2) `rider.targets: "damaged"` (the only allowed value) with `eventHistoryCandidate` returning `{ entry, targetId, damagedIds, victimIds }` (the `damagedIds` still standing and not immune; none: null) and `applyEventHistory` raising the condition on each victim, reporting their names. Each damaged victim becomes Drained 1 and the swarm regains 3 HP per victim, capped at max HP; not offered when no enemy was damaged; a victim already Drained 1 still counts as drained (recorded in `reviewer`, as that plan chose). Remove `Suck Blood` from `DEFERRED` in `npc-event-history.mjs` and its fixture's `deferred` block.
- **AI / Display:** the swarm's Swarming Bites is offered when an enemy is in its space, preferring more enemies; Suck Blood and Blood Drain follow it. The cards name the creatures in the space, the saves, the exposure and the drain.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2799, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| swarm token | n/a | `token.document` `x`, `y`, `width`, `height` (grid units) on the scene; Task 1 Step 1 prints a live swarm and an enemy overlapping it |
| ability items | `type: "action"`, `actions.value` 1 or null | same live; Task 1 Step 1 prints the four hashes on a live Mandragora and Flea Swarm |
| traits | `system.traits.value` Array | `actor.traits` a Set on prepared actors; class via `actor.class?.slug` (#2367) |
| event log | n/a | the event `executionResult.damagedIds` / `event.damagedIds` (`creature-events.mjs` ~97), read by `lastActionWas { damaged: true }` (~170) |
| affliction marker | n/a | `flags[MODULE_ID].affliction` (`buildMarkerRecord`) as #1103 writes it |
| Drained | n/a | `conditionValue(actor, "drained")`; the until-healed effect flag `untilHealed` |

Type branches: enemy inside versus outside the footprint; each save degree; exposure on a failure versus a success; demon/fey/sorcerer versus other; Drained 0, 1, 2, 4; zero, one and several damaged enemies; an ally in the space.

## Review Focus

- An enemy sharing the swarm's square is hit; one outside is not; an ally never is (Task 1).
- The Mandragora's exposure is negated by a success; the Flea's follows a failure only (Task 1).
- Blood Drain fires once per damaged enemy, never for a critical success or an unharmed creature; temporary HP only against a demon, fey or sorcerer; Drained 2 until healed (Task 2).
- Suck Blood is offered only straight after a Swarming Bites that damaged someone; every damaged victim becomes Drained 1 and the swarm heals 3 per victim (Task 3).
- A changed text disables its own row (Tasks 1-3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's test runs the real tables, executor and follow-ups on live-shaped swarms and enemies (stubbed dice and saves); it must **fail** while any row, schema extension or deps line is absent.
- **Mutations (each turns the named test red, run once, noted on the ticket):** counting an ally in the space (Task 1); exposing on a success (Task 1); draining an undamaged enemy (Task 2); temp HP for a non-demon (Task 2); healing without a damaged victim (Task 3); changed hash (Tasks 1-3).

---

### Task 1: Swarming Bites and the afflictions

**Files:** Create `scripts/swarming-bites.mjs` (`validateSwarmingBitesTable`, `loadSwarmingBitesTable`, `getSwarmingBitesTable`, `setSwarmingBitesTable`, `enemiesInOwnSpace`, `swarmingBitesEntries`, `executeSwarmingBites`), `data/npc-swarming-bites.json` (two rows); modify `data/npc-afflictions.json` (two entries), `scripts/afflictions.mjs` (a stage `durationFormula` only if Step 1 requires it), `scripts/dungeon-combat.mjs` (the four candidate-family places and deps, call-through only). Test: `tests/swarming-bites.test.mjs`, `tests/swarming-bites-table.test.mjs`; regression `tests/afflictions*.test.mjs`, `tests/mandible-frenzy*.test.mjs`.

**Interfaces:** `swarmingBitesEntries(combat, combatant, item, actionsRemaining, deps) -> Promise<entry[] | null>` (null: not a reviewed row; `[]`: not offered now); `executeSwarmingBites(combat, combatant, candidate, item, deps) -> Promise<{ performed, attacks: 0, text, tone, results, damagedIds, gmNote? }>`; never throw.

- [ ] **Step 1 (live gate, read-only):** print the four hashes (expect those above; a mismatch stops the task), a live swarm's token geometry with an overlapping enemy, the two pack affliction texts (hashes and durations) and how the affliction schema carries an hours/days duration; paste on #2799.
- [ ] **Step 2: Write the failing tests:** Review Focus lines 1, 2 and 5 plus the spec's testing section (damage per degree, one outside not rolled, ally not hit, `damagedIds` returned and logged, both afflictions follow their stage tables, a changed text drops its row). FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/swarming-bites.test.mjs tests/swarming-bites-table.test.mjs tests/afflictions*.test.mjs tests/mandible-frenzy*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2799: Swarming Bites in the swarm's own space`).

### Task 2: Mandragora Blood Drain

**Files:** Modify `scripts/npc-drain-variants.mjs` (`mandragoraDrain`), `scripts/npc-drain-variants-apply.mjs` (the apply function and case), `data/npc-swarming-bites.json` (`followUp`), `scripts/swarming-bites.mjs` (fire per damaged enemy), `scripts/dungeon-combat.mjs` (deps lines only). Test: `tests/mandragora-blood-drain.test.mjs`; regression `tests/npc-drain-variants*.test.mjs`.

- [ ] **Step 1: Write the failing tests:** Review Focus line 3 and the spec's testing section (9d6 untyped, no save; temp HP equal to the damage only for demon, fey or sorcerer in live Set and compendium Array trait shapes; Drained 2 until healed via the until-healed effect and a heal removes it; an existing Drained 2 or higher is not lowered). FAIL.
- [ ] **Step 2: Implement.** **Step 3: Run:** `npx vitest run tests/mandragora-blood-drain.test.mjs tests/npc-drain-variants*.test.mjs tests/until-healed.test.mjs`. PASS.
- [ ] **Step 4: Commit** (`#2799: Mandragora Swarm Blood Drain`).

### Task 3: Flea Swarm's Suck Blood

**Files:** Modify `scripts/npc-event-history.mjs` (`healProblems`, `riderProblems`, `DEFERRED`), `scripts/npc-event-history-apply.mjs` (the `condition` rider branch), `scripts/combat-leaves-4.mjs` (`eventHistoryCandidate` ~2510: `victimIds`), `scripts/dungeon-combat.mjs` (the victim list in `applyNpcEventHistory`, deps only), `data/npc-event-history-abilities.json`, `data/schema/npc-event-history-abilities.schema.json`, `tests/fixtures/npc-event-history-slice.json`. Test: `tests/npc-event-history-table.test.mjs`, `tests/dungeon-combat-npc-event-history-vocabulary.test.mjs`, `tests/dungeon-combat-npc-event-history-execution.test.mjs`, the existing apply test (`ls tests | grep event-history-apply`).

- [ ] **Step 1: Write the failing tests** per the deferred Task 2 Step 2 of the suck-blood plan (validator: `perDamaged` without the temp-HP fields validates, with only one does not, `targets: "damaged"` validates and `"all"` does not; vocabulary: offered after a Swarming Bites that damaged one or two, not after one that damaged none or any other action, not when every damaged victim died or is immune; execution: two victims both Drained 1 and the swarm heals 6, capped at max HP, an undamaged target in `targetIds` untouched) and Review Focus line 4. FAIL.
- [ ] **Step 2: Implement** per that plan's Interfaces block. **Step 3: Run:** the four files above plus `tests/npc-self-parse-coverage.test.mjs`. PASS.
- [ ] **Step 4: Commit** (`#2799: Flea Swarm's Suck Blood drains every damaged victim`).

### Task 4: Wiring, architecture and live check

**Files:** Modify `docs/architecture.md` (via `update-architecture-docs`); Test `tests/swarming-bites-wiring.test.mjs`.

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 2:** fix gaps.
- [ ] **Step 3: Run:** the wiring test, Tasks 1-3 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [ ] **Step 4: Mutations** (above), run once, noted on the ticket. **Step 5: Architecture:** `update-architecture-docs` (one new `scripts/` file, a table, the own-footprint area; imports); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification):** a Mandragora Swarm and a Flea Swarm placed over PCs: Swarming Bites hits each enemy in the space (saves, exposure), Blood Drain fires per damaged enemy, Suck Blood drains each damaged victim and heals the swarm. Note results on the ticket. **Step 7: Commit** (`#2799: wire swarming bites`).

---

## Gate

- **Architecture impact:** one new `scripts/` file, a table and an own-footprint area; Task 4 Step 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 6.
- **Design points (review notes):** (1) "the swarm's space" is the squares under its token, any shared square hits; (2) Blood Drain fires once per damaged enemy, with no frequency limit (the text has none); (3) a victim already Drained still counts for Suck Blood's healing; (4) other swarms (#2993) are separate rows later.
- **Ordering:** 1, then 2 and 3 (independent), 4 last. `npc-drain-variants*.mjs`, `npc-event-history*.mjs` and `dungeon-combat.mjs` seams overlap #2746, #2764 and others: run one at a time.
