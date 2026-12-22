# Hazard Capability E: Room State Across Rounds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Drowning Pit, Lava Flume Tube and Quicksand run their routines: a hazard keeps a room depth across rounds, raises it on each action, and drowns, burns or sinks the creatures in it.

**Architecture:** A `hazardRoomState` flag on the hazard actor, a leaf `scripts/hazard-room-state.mjs` holding the depth arithmetic and the per-creature effects, three new routine step kinds (`raise`, `sink`, plus a `hazardFootprint` target) in `hazard-turn.mjs`, the existing Remaining Air seam for drowning, and three reviewed rows. Perilous Flash Flood stays a GM card.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-hazard-room-state-design.md` (Refs #3448, #3251, #3028, #1201, #1095, #3451, #3562).

**Depends on:** nothing unmerged. #3447 (capability D) also adds a step kind to `hazard-turn.mjs`'s `rowProblems` and `runRoutine`; whichever merges second rebases.

## Global Constraints

- **Drowning Pit** (level 3): 4 actions, minus 1 per disabled spout; each action raises the water 5 ft; start 5 ft, maximum 30 ft; once full the trap stops and creatures in the pit start Remaining Air (aquatic and non-breathing creatures exempt, as in `submerged-regions.mjs` `breathesAir`). Below full, how deep a creature is submerged stays the GM's call; the card shows the depth.
- **Lava Flume Tube** (level 10): 4 actions, minus 1 per disabled channel; each action raises lava 1 ft (maximum 15 ft room). Last round's lava is added to `hardenedFeet` at the **start** of the hazard's turn. A creature that **starts its turn in lava** takes 8d6 fire and is Immobilized until it Escapes (DC 27). The 4d6 fire channel burst (Reflex DC 27 basic, within 10 ft of the channel) runs only when the GM has set four channel points on the hazard (flag `channels`); otherwise the row stays a GM card.
- **Quicksand** (level 3): the hazard's own footprint (15 ft patch); on its initiative each creature in it sinks one step (1 waist, 2 neck, 3 under); step 3 starts Remaining Air. The Swim rise (Athletics DC 20), Aid and the critical-failure step stay the GM's call (the card lists them).
- Perilous Flash Flood stays a GM card (five flood kinds need a GM choice, forced movement, filth fever is #3562). Reactions (Pitfall, Flume Activation, Submerge, Burst Free) stay with the GM except where existing hazard-reaction triggers cover them; the reviewer notes say so.
- A `disabledParts` count is GM-set on the hazard (flag); the action count is `max(0, actions - disabledParts)`.
- Hazard code stays out of `dungeon-combat.mjs` (#2388). Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| hazard actor | `type: "hazard"`, `system.details.isComplex`, `routine` HTML; flags under `pf2e-dungeon-crawl` read with `getFlag` (v14 `unsetFlag` is a ForcedDeletion object in diffs, so never read an update diff) | pack `hazards/drowning-pit.json`, `lava-flume-tube.json`, `quicksand.json` | the pack; reference_v14_unsetflag |
| room state flag | `{ kind: "water"\|"lava", depthFeet, maxFeet, hardenedFeet }` (module-owned, numbers) | n/a | spec design 1 |
| creature in the room | `hazardAreaFor(scene, token, { combatants })` (the module room tile) or, for Quicksand, the hazard token's own footprint | n/a | hazard-area.mjs:31 |
| breathing | `breathesAir(actor)` (`submerged-regions.mjs:49`); Remaining Air via `createRemainingAir(actor, { submerged })` (`save-outcome-effects.mjs:265`) | n/a | #1095, #1201 |

## Review Focus

- Drowning Pit raises 5 ft per action, the action count falls with `disabledParts` and never goes below 0, and at 30 ft the routine stops (no further raises).
- At full, every creature in the pit starts Remaining Air once; an aquatic or non-breathing creature does not; a second turn does not stack another counter.
- Lava hardens at the start of the **next** hazard turn (the depth the creature stands in is the hardened floor plus the live lava).
- A creature starting its turn in lava takes 8d6 and is Immobilized; one standing on hardened floor does not.
- Quicksand pulls each creature down exactly one step per turn and stops at step 3; a creature outside the footprint is untouched.
- A Lava row with no `channels` flag stays a GM card; a changed text disables each row.

## File Structure

- Create `scripts/hazard-room-state.mjs`, `tests/hazard-room-state.test.mjs`, `tests/hazard-turn-room-state.test.mjs`.
- Modify `scripts/hazard-turn.mjs` (step kinds, target, validation), `data/hazard-routines.json`, `tests/fixtures/hazard-routine-audit.json`, `docs/architecture.md`, GROUPS.

---

### Task 1: The room-state leaf

**Files:** Create `scripts/hazard-room-state.mjs`, `tests/hazard-room-state.test.mjs`.

**Interfaces:**
- Produces: `readRoomState(actor): { kind, depthFeet, maxFeet, hardenedFeet } | null`; `initialRoomState(row): object` (water 5/30/0, lava 0/15/0 from the row's `room` block); `raiseRoom(state, feet): { state, full: boolean }` (clamped at `maxFeet`); `hardenLava(state): object` (adds the live lava above `hardenedFeet` into `hardenedFeet`); `actionsFor(actions, disabledParts): number`; `inLava(state, creatureElevationFeet = 0): boolean`; `nextSinkStep(step): 1|2|3` (capped at 3); `writeRoomState(actor, state): Promise<void>` (one `setFlag`). Pure except `readRoomState`/`writeRoomState` (flag `hazardRoomState`).

- [x] **Step 1: Write the failing tests** (live-shaped hazard actor with a `getFlag`/`setFlag` pair; a Set-free numeric state): `raiseRoom({water,5,30},5)` gives 10 and `full: false`, 25+5 gives 30 and `full: true`, 30+5 stays 30 and `full: true`; `actionsFor(4, 1)` is 3 and `actionsFor(4, 9)` is 0; `hardenLava` moves the live lava into `hardenedFeet`; `inLava` is true only above the hardened floor; `nextSinkStep` goes 1, 2, 3, 3; `readRoomState` returns null with no flag and `initialRoomState` matches the two starting depths.
- [x] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-room-state.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement** the exports; imports nothing from the combat core (a leaf).
- [x] **Step 4: Run to verify pass:** the same file. Expected: PASS.
- [x] **Step 5: Commit** `git commit -m "feat(#3448): the hazard room-state helpers"`.

### Task 2: The step kinds, the rows and the audit

**Files:** Modify `scripts/hazard-turn.mjs`, `data/hazard-routines.json`, `tests/fixtures/hazard-routine-audit.json`; Test `tests/hazard-turn-room-state.test.mjs`.

**Interfaces:**
- Consumes: Task 1's exports, `hazardAreaFor`, `breathesAir`, `createRemainingAir`, `runSaveStep`.
- Produces: row fields `room: { kind, startFeet, maxFeet }` and `actions: n`; step `{ action: "raise", feet }` (raise, then at full end the routine and start Remaining Air for the `hazardArea` creatures once), step `{ action: "startOfTurn" }` (harden lava, then 8d6 fire and Immobilized for each creature that starts **its** turn in lava is a creature-turn hook, see Step 3), step `{ action: "sink" }` over the new target `hazardFootprint` (add `"hazardFootprint"` to `ROUTINE_TARGETS`; creatures inside the hazard token's own footprint); a row's `needsChannels: true` field makes `hazardTurn` fall back to the GM card when the `channels` flag has fewer than 4 points.

- [x] **Step 1: Write the failing tests** (live-shaped: a hazard actor `type: "hazard"`, `isComplex`, flags, tokens in a module room tile; the real routine rows): the validator accepts the three new step kinds and the new target and rejects a `raise` with no `feet` and a `room.maxFeet` below `startFeet`; a Drowning Pit turn with `disabledParts: 1` runs three raises (+15), a turn that reaches 30 ft starts Remaining Air once per breathing creature and none for an aquatic one, the next turn raises nothing; a Lava turn hardens last round's lava first; a creature that starts its turn in lava takes 8d6 fire and gets Immobilized, one on hardened floor does not; a Quicksand turn pulls each footprint creature down one step (1, 2, 3) and starts Remaining Air at 3 only; the Lava row with no `channels` flag stays a GM card; a changed text matches no row.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/hazard-turn-room-state.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the validation (`validateRoomStep` beside `validateSaveStep`'s use in `rowProblems`), the `runRoutine` branches using the Task 1 helpers, and the footprint target in `routineTargets`. The creature-turn-start effect (8d6 and Immobilized) needs a hook where a creature's turn begins: read how `dungeon-combat.mjs` calls the turn-start effects for auras (`applyErosionAuraTurnStart`, dungeon-combat.mjs:6789 is the precedent) and add **one call line** there to a new export `applyHazardLavaTurnStart(combat, combatant)` in `hazard-room-state.mjs` (Immobilized comes from the existing condition applier and ends on a successful Escape; the Escape stays the creature's own action). The three rows go in `data/hazard-routines.json`, hashes computed from the pack text (never typed from memory): Drowning Pit = four `raise` of 5 ft, `actions: 4`; Lava Flume Tube = `startOfTurn`, four `raise` of 1 ft, `needsChannels`, plus the channel burst `save` step (Reflex DC 27 basic, 4d6 fire, targets the creatures within 10 ft of each channel point); Quicksand = `sink` at `hazardFootprint`. The reviewer notes name what stays with the GM. Flip the four audit rows (Perilous Flash Flood stays `gmCard` with its reason rewritten to name the flood kinds and #3562).
- [x] **Step 4: Run to verify pass:** the new tests, the existing hazard-turn and hazard-routine tests, the source-pin tests that read `dungeon-combat.mjs`, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [x] **Step 5: Architecture docs** via `update-architecture-docs`: `hazard-room-state.mjs` is imported by `hazard-turn.mjs` and `dungeon-combat.mjs`; GROUPS and prose; no Mermaid edit.
- [x] **Step 6 (not run by the worker: the ops-verifier runs it after merge): Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Drowning Pit with one breathing and one aquatic creature: raises to 30 ft over turns, Remaining Air only on the breather; a scratch Quicksand pulls a creature down one step per turn.
- [x] **Step 7: Commit** `git commit -m "feat(#3448): hazard room state: Drowning Pit, Lava Flume Tube and Quicksand"`.

## Gate

- Targeted tests, the `dungeon-combat.mjs` source-pin tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the `hazardRoomState` flag, `raise` step and action count (Tasks 1-2); Drowning Pit with Remaining Air at full (Task 2); Lava with hardening, the turn-start 8d6/Immobilized and the channels-flag gate (Task 2); Quicksand with the footprint target and steps (Tasks 1-2); Flash Flood stays a GM card; rows and audit (Task 2); the seven tests the spec lists (Tasks 1-2).
- Left to code reads at implementation: the exact turn-start call site for the lava effect and the Immobilized applier (Task 2 Step 3), `createRemainingAir`'s argument for a submerged creature, and how the GM sets `disabledParts` and `channels` (a GM flag; the card tells the GM how).
- Types: `readRoomState`, `raiseRoom`, `hardenLava`, `actionsFor`, `inLava`, `nextSinkStep`, `writeRoomState`, `applyHazardLavaTurnStart` and the step kinds are named the same in every task.
