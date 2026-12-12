# Rough Rampage: damage and Clumsy on a carry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sorvuth-ka's Rough Rampage Strides at full Speed carrying its grabbed or restrained creature, which then takes 11d6 bludgeoning (basic Fortitude DC 48) and, on a failure, Clumsy 2 (critical failure Clumsy 3) until it Escapes.

**Architecture:** One reviewed row in `data/npc-carry-abilities.json` with a new optional `dragRider` block validated by `validateCarryTable`. After the carried Stride resolves in `executeNpcMoveCandidate`, a new `applyCarryRider` rolls the damage once and the carried creature's basic save. The Clumsy it applied is recorded on the grab record's `carry` block and removed by `settleCarry`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-rough-rampage-carry-rider-design.md` (Refs #1862, stays open).

## Global Constraints

- pf2e 8.7.2 Sorvuth-ka Rough Rampage, 1 action: "Sorvuth-ka Strides, dragging any creatures it's grabbed or restrained along with it. Each grabbed or restrained creature takes 11d6 bludgeoning damage (basic Fortitude save, DC 48). On a failure, the creature is also Clumsy 2 (or Clumsy 3 on a critical failure) until it Escapes."
- The row: `kind: "action"`, `mode: "stride"`, `speedFraction: 1` (the validator requires a value in (0, 1]; full Speed is 1), no `maxSize`, `conditions: ["grabbed", "restrained"]`, `heldBy: ["Sorvuth-ka"]`, pinned by `descriptionHash` (compute with `descriptionHash` from `npc-prose-table.mjs` over the 8.7.2 item description).
- `dragRider` is exactly `{ dice: "11d6", type: "bludgeoning", save: "fortitude", dc: 48, onFailure: { slug: "clumsy", value: 2 }, onCriticalFailure: { slug: "clumsy", value: 3 } }`.
- Damage once per carried creature (not per square). A creature that Escaped or was released mid-move is not hit. Clumsy has no duration.
- Foundry 14 only. Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. The plan PR itself is docs-only and does not bump.
- "Refs #1862, stays open"; no closing keyword even negated. The ticket goes to `verification` after merge.

## Review Focus

- A failed save applies Clumsy 2, a critical failure Clumsy 3, a success or critical success applies none and a critical success takes no damage (basic save): Task 2.
- The captive Escapes or dies between the Stride and the rider: no damage, no Clumsy, no throw (Task 2).
- The carrier's Stride is disrupted (stopped by a reaction) before the carry finishes: the creature that was carried still takes the rider only if it actually moved with the carrier (Task 2).
- Clumsy comes off on Escape, `clearGrab` and `clearGrabsInvolving`, and only the Clumsy the module applied (a pre-existing Clumsy from another source stays) (Task 3).
- A re-Grab of the same creature keeps its `carry` block, and with it the recorded Clumsy (Task 3).
- A second Rough Rampage on an already-Clumsy captive: Clumsy never lowers and a higher value replaces a lower one (Task 3).
- Malformed `dragRider` (bad dice string, unknown save, missing dc, non-clumsy slug) is rejected at load with a problem, the rest of the table still loads (Task 1).

## Planner findings

- **One grab per carrier today.** The grab store is a map keyed by grabber id (`readGrabs(combat)[grabber.id]`, `storeGrab` at `dungeon-strike-riders.mjs:367`), and `storeGrab` settles and replaces the record when the same grabber grabs a different creature (#1907). So the module cannot hold two captives for one carrier. The spec's check is answered: the rider applies to the single recorded captive, and Rough Rampage's "any creatures" is modelled for one. Task 3 records the limit in the table note and the plan asks the reporter for a follow-up ticket for multi-grab (see notification).
- Carry actions run in `executeNpcMoveCandidate` (`dungeon-combat.mjs:18786`): `carryActionDescriptor` (`:17302`) builds the descriptor, `beginCarryOrRelease` writes the carry block, the walk runs and `finishCarry` (`:~18847`) lands the captive. The rider hook goes right after `finishCarry` and before the `pathDamage`/`postMoveSave` blocks, only when `carry.carrying` and the walk was not disrupted before the captive moved.
- Model the damage on `applyPathDamage` (`dungeon-combat.mjs:~18690`, "the damage is rolled ONCE and shared; every affected creature rolls its own basic save through `rollSaveWithReactions` and takes that degree's share") and the save helpers `rollNpcAbilitySave` (`:28774`) and `applyBasicSaveDamage` (`:21229`). Clumsy is applied with the existing condition block shape `{ slug, value, durationSeconds: null }` (as the Imprison Foe row uses) through `applyNpcAbilityDegree`.
- `settleCarry` (`dungeon-strike-riders.mjs:421`) is called from `clearGrab` and `clearGrabsInvolving`, which also run on Escape, so hanging the Clumsy removal on it satisfies "until it Escapes".
- The fixture `tests/fixtures/npc-carry-ability-slice.json` lists Rough Rampage under `excluded` ("damage and Clumsy (#1862)"); it moves to `entries` with `heldBy: ["Sorvuth-ka"]`.
- The table note text and `docs`'s carry-table wording say damage abilities are excluded; Task 3 updates the sentence.

---

### Task 1: The `dragRider` block, the table row and the fixture

**Files:**
- Modify: `scripts/npc-carry.mjs:22-47` (`entryProblems`)
- Modify: `data/npc-carry-abilities.json` (the new row, the `note` sentence)
- Modify: `tests/fixtures/npc-carry-ability-slice.json` (move Rough Rampage from `excluded` to `entries`)
- Test: `tests/npc-carry.test.mjs`

**Interfaces:**
- Produces: a validated carry entry may carry `dragRider: { dice, type, save, dc, onFailure, onCriticalFailure }` (shape in Global Constraints). `validateCarryTable` rejects the entry (with a problem naming `dragRider.<field>`) when `dice` is not `^\d+d\d+$`, `type` is empty, `save` is not one of `fortitude|reflex|will`, `dc` is not a positive integer, or a degree condition is not `{ slug: string, value: positive integer }`; `onFailure` and `onCriticalFailure` are both optional. `dragRider` is only valid with `kind: "action"` (a passive carry has no action to resolve it).

- [ ] **Step 1: Write the failing tests** in `tests/npc-carry.test.mjs`: the shipped table loads with no problems and has a `Rough Rampage` entry matching the constants above (`toMatchObject`); each malformed `dragRider` variant from the Review Focus fails with the matching field name and leaves the other entries loaded; `dragRider` on a `passive` entry fails; the slice fixture test (`tests/fixtures/npc-carry-ability-slice.json` against the table) now expects Rough Rampage in entries and `heldBy` matches the item text hash for Sorvuth-ka.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-carry.test.mjs` FAIL.
- [ ] **Step 3: Implement** the validation in `entryProblems`. Author the row in `data/npc-carry-abilities.json` from the real 8.7.2 item (`~/pf2e-data/packs/pf2e/*/sorvuth-ka.json`, the Rough Rampage item) and compute its `descriptionHash` with the repo's helper; copy the item text into the fixture.
- [ ] **Step 4: Run to verify they pass.** `npx vitest run tests/npc-carry.test.mjs tests/npc-carry-vocabulary.test.mjs tests/npc-carry-move.test.mjs` PASS.
- [ ] **Step 5: Commit** `feat(#1862): dragRider block and the Rough Rampage carry row` (Refs #1862, stays open).

---

### Task 2: Resolve the rider after the carried Stride

**Files:**
- Create: `scripts/npc-carry-rider.mjs` (pure helpers)
- Modify: `scripts/dungeon-combat.mjs` (`executeNpcMoveCandidate` after `finishCarry`, `:~18847`; a new `applyCarryRider` beside `applyPathDamage`)
- Test: `tests/npc-carry-rider.test.mjs`, `tests/npc-carry-move.test.mjs`

**Interfaces:**
- Consumes: Task 1's `dragRider`; `carryEntries(actor, table)` to find the entry the descriptor used; `setGrabCarry(combat, grabberId, carry)` (`dungeon-strike-riders.mjs:402`).
- Produces: pure `riderDegreeBlock(dragRider, outcome) -> { conditions: [{ slug, value, durationSeconds: null }] }` (empty `conditions` for success and critical success) and `riderDamageFormula(dragRider) -> string` (`"11d6"`); `applyCarryRider(combat, combatant, item, entry, carry) -> { results: [{ targetId, outcome, text }], lines: string[] }` in `dungeon-combat.mjs`, never throws. It returns `{ results: [], lines: [] }` when the grab record is gone or the captive is defeated or no longer the recorded target.

- [ ] **Step 1: Write the failing tests.** Pure: `riderDegreeBlock` gives Clumsy 2 for `failure`, Clumsy 3 for `criticalFailure`, none otherwise. Integration (the `npc-carry-move.test.mjs` harness): a Rough Rampage Stride with a grabbed captive moves both tokens at full Speed (no `speedFraction` cut), rolls 11d6 once, rolls the captive's Fortitude save at DC 48, applies basic-save damage (full on failure, double on critical failure, half on success, none on critical success) and the matching Clumsy; the result carries the rider text; a captive that Escaped before the rider (record cleared) takes nothing; a defeated captive takes nothing; a disrupted move still resolves the rider for a captive that moved and skips it for one that did not; a failed damage or save roll is caught and reported as a GM line, and the move stands.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-carry-rider.test.mjs tests/npc-carry-move.test.mjs` FAIL.
- [ ] **Step 3: Implement** the pure helpers and `applyCarryRider` (model: `applyPathDamage`; the damage is rolled once, the save by `rollNpcAbilitySave` with `{ save: "fortitude", dc: 48 }`, the damage by `applyBasicSaveDamage`, the Clumsy through `applyNpcAbilityDegree` with the `riderDegreeBlock`). After applying Clumsy, record `clumsyApplied: { slug: "clumsy", value }` with `setGrabCarry`. Hook it into the move branch after `finishCarry`, guarded by `carry.carrying && entry.dragRider`, adding its lines to `result.riders` and `result.gmNote` exactly like `postMoveSave` does.
- [ ] **Step 4: Run to verify they pass.** Same command PASS.
- [ ] **Step 5: Commit** `feat(#1862): Rough Rampage damage and Clumsy after the carried Stride`.

---

### Task 3: Remove the Clumsy with the grab; note and version

**Files:**
- Modify: `scripts/dungeon-strike-riders.mjs` (`settleCarry` `:421`, `setGrabCarry` doc)
- Modify: `data/npc-carry-abilities.json` (`note`), `module.json` (`version`, `download`)
- Test: `tests/dungeon-strike-riders-carry.test.mjs`

**Interfaces:**
- Consumes: Task 2's `carry.clumsyApplied = { slug: "clumsy", value }` on the grab record.
- Produces: `settleCarry` removes the module-applied Clumsy: it lowers the captive's Clumsy by `clumsyApplied.value` (`decreaseCondition("clumsy", { forceRemove: true })` when that leaves none, otherwise decrease by the applied amount), only when the captive actor still exists and has the condition; each step isolated and logged like the existing two.

- [ ] **Step 1: Write the failing tests** (`dungeon-strike-riders-carry.test.mjs` pattern): `clearGrab` after a rider-applied Clumsy 2 removes it; `clearGrabsInvolving` for the captive does not throw on a gone actor; a pre-existing Clumsy 1 from another source plus a module Clumsy 2 ends at Clumsy 1 (only the module's part is removed); a re-Grab of the same target keeps the block and its `clumsyApplied`; a grab of a different creature (replacing the record) settles the old Clumsy first (the #1907 path); a record with a carry block and no `clumsyApplied` behaves as before.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/dungeon-strike-riders-carry.test.mjs` FAIL.
- [ ] **Step 3: Implement** the `settleCarry` step. Update the table `note` sentence that says abilities that deal damage are excluded: damage riders on a carry are modelled by `dragRider`, and one captive per carrier is the module's limit.
- [ ] **Step 4: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 5: Run the neighbours.** `npx vitest run tests/dungeon-strike-riders-carry.test.mjs tests/npc-carry.test.mjs tests/npc-carry-move.test.mjs tests/npc-carry-vocabulary.test.mjs tests/npc-carry-rider.test.mjs tests/npc-carry-swim-placement.test.mjs` PASS (one full suite on the branch before the PR).
- [ ] **Step 6: Commit** `feat(#1862): Clumsy ends with the grab (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1862, stays open"), then comment and move the ticket to `verification`.

---

## Gate

- **Architecture impact:** one new `scripts/` file (`npc-carry-rider.mjs`) imported by `dungeon-combat.mjs`; run `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Sorvuth-ka with a grabbed PC uses Rough Rampage: both move at full Speed, the PC takes the 11d6 basic-save damage and the Clumsy by degree, and the Clumsy is gone after the PC Escapes.
- **Owner review points:** (1) only one captive per carrier (multi-grab is a follow-up); (2) #1863 and #1864 reuse `dragRider`, so its field names are the contract for them; (3) a disrupted Stride still hits a captive that moved.
