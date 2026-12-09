# Carrying a Grabbed Creature Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let NPCs whose reviewed ability allows it keep a grab through their own move and carry the grabbed creature along (Predatory Grab, the fly-carry and stride-carry abilities, about 28).

**Architecture:** A new pure `scripts/npc-carry.mjs` (entry match, `carryAllowance`, the Speed cap, the Fly restriction and the adjacent-square search) backed by the reviewed table `data/npc-carry-abilities.json`. The grab record in `scripts/dungeon-strike-riders.mjs` gains an optional `carry` block. The three NPC move executors in `scripts/dungeon-combat.mjs` that call `releaseGrab` before moving call one new helper instead, which keeps the grab when `carryAllowance` permits and moves the carried token after the walk.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-npc-carry-grabbed-design.md` (#1385; builds on #933, #1038)

## Global Constraints

- Table entries are keyed by item name and pinned to the compendium text by `descriptionHash` (from `scripts/npc-prose-table.mjs`); a changed text disables the entry.
- Entry fields: `name`, `descriptionHash`, `mode` (`fly` | `stride`), `kind` (`passive` | `action`), `speedFraction` (1 = full), optional `maxSize`, optional `encumberedAtSize`, `flyOnlyIfCarriedCanFly`, `conditions` (`["grabbed"]` or `["grabbed","restrained"]`).
- A creature over `maxSize`, an unreadable size, a missing grab record, drifted text, or a condition the entry does not list: no carry, the grab releases exactly as today.
- At the end of a carry move the carried token is placed on an open square adjacent to the carrier with `{ teleport: true }` (#141); none open, or a failed placement: the grab is released and the failure logged.
- A carry ends by the existing rules (escape, expiry, condition removal, defeat); a defeated or releasing carrier leaves the creature where it stands.
- Encumbered is applied to the carrier only where the entry has `encumberedAtSize`, and removed when the carry ends; only if the module applied it.
- Existing grab-release tests for non-carriers stay green unchanged.
- Out of scope: drag damage (#1862), Impaling Charge carry variants (#1863), Punishing Momentum and Arboreal Copse (#1864), the ant army's Haul Away (#1865), player carriers, fall damage on release.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/npc-carry.mjs` and `data/npc-carry-abilities.json`, so Task 5 runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions (the spec left these to the builder)

- **Two entry kinds.** `passive` entries (Predatory Grab and any text that only changes what the grab does) permit carrying through every move the carrier makes with that mode, with the entry's limits. `action` entries (Haul Away on the ants, and any fly-carry item that is itself an action containing the move) are also offered as their own "carry" move candidate. The worker classifies each swept entry with this rule: the item description says the creature itself Strides or Flies as part of the action means `action`; otherwise `passive`.
- **Compendium sweep.** Build the table from the pf2e packs (`PF2E_SYSTEM_PACKS_DIR`, or `foundry-rest` against the live world): every NPC action whose text contains a carry (carries, drags, flies with, hauls) of a Grabbed or Restrained creature. Commit the real items as `tests/fixtures/npc-carry-ability-slice.json` and compute each hash from them. Entries named in the spec: Predatory Grab, Roc Carry, Snatch, Clutches, Writhing Clutches, the dragonflies' ability, the giant eagle's, Haul Away, Grasping Tail. Abilities that also deal damage or impale are the ticketed follow-ups and are excluded, not half-modeled.
- **Adjacent-square search order:** the carrier's footprint ring, nearest the carrier's own pre-move cell first, then by `gy`, then `gx`; a cell qualifies if walkable, unoccupied and the carried creature's footprint fits (reuse the occupancy and walkable helpers the Scuttle Away and `planPostureWalk` code uses).
- **Elevation:** a carried token takes the carrier's elevation while carried; the grab record stores the elevation to restore, and `releaseGrab` restores it. No fall damage.
- **Encumbered:** the native PF2e `encumbered` condition via `increaseCondition`, recorded in the carry block as `encumberedApplied: true` so removal is exact.
- **Speed cap seam:** applied at move planning (so the model-facing vocabulary shows the real distance) through the existing `maxSquares` / move-budget inputs, and re-applied at execution.
- **Predatory Grab recognition:** it is an attack effect on the drake's Strike. If the real Strike's attack-effects list does not already trigger `resolveGrabRider` (`GRAB_RIDER_SLUGS`), add its slug there in Task 3 and test it.

## Review Focus

- Carrier moves with a creature over the size limit: grab releases as today.
- A carry move where no adjacent square is open at the end: grab released, creature left in place, a GM-visible note.
- A carrier killed or defeated mid-move: record cleared, carried creature stays put and its elevation is restored.
- Restrained on an entry that lists only Grabbed: not carried.
- The carried creature escapes or the condition is deleted mid-carry: the record clears through the existing hook, Encumbered is removed.
- A jungle drake with a flying captive vs a non-flying captive: Fly moves allowed only for the former, Stride unaffected.
- Two grabbers: only the carrier's own record moves.
- Encumbered already present before the carry: left in place afterwards.

---

### Task 1: Reviewed table, fixture and pure rules

**Files:**
- Create: `scripts/npc-carry.mjs`
- Create: `data/npc-carry-abilities.json`
- Create: `tests/fixtures/npc-carry-ability-slice.json`
- Test: `tests/npc-carry.test.mjs`

**Interfaces:**
- Consumes: `descriptionHash` from `scripts/npc-prose-table.mjs`.
- Produces:
  - `carryEntries(actor, table): Entry[]`: the table entries whose item the actor holds with a matching `descriptionHash`.
  - `carryAllowance({ actor, grabRecord, targetActor, mode, table }): { carry: boolean, entry?, speedFraction?, encumbered?: boolean, reason?: string }`: false with a `reason` for no entry for `mode`, a condition the entry does not list, size over `maxSize`, unreadable size, a `fly` move with `flyOnlyIfCarriedCanFly` and a target without a fly speed, or no grab record.
  - `carryDestination({ carrierCell, carrierFootprint, carriedFootprint, isFree }): { gx, gy } | null` (order per "Planner decisions"; `isFree(cell, footprint)` injected).
  - `loadCarryTable()` (cached, never rejects; empty table disables carrying).

- [ ] **Step 1: Write the failing tests:** every fixture ability matches its entry (name and hash) and a one-word text change, a renamed item and an absent item each match none; `carryAllowance` per case in the list above (size gate with `maxSize` and each of tiny to gargantuan, Restrained handling, `flyOnlyIfCarriedCanFly` for a fly and a non-fly captive, stride-mode entry ignored for a `fly` move, missing record); `speedFraction` is passed through; `carryDestination` picks the documented first cell, returns null when all are blocked, respects a 2x2 carried footprint, and is deterministic across input order.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-carry.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the module and the table. Entries come from the sweep described in "Planner decisions"; the fixture holds the exact real items.
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/npc-carry.mjs data/npc-carry-abilities.json tests/fixtures/npc-carry-ability-slice.json tests/npc-carry.test.mjs
git commit -m "feat: reviewed carry table and carryAllowance (Refs #1385)"
```

### Task 2: Carry block on the grab record

**Files:**
- Modify: `scripts/dungeon-strike-riders.mjs` (`storeGrab`, `releaseGrab`; new `setGrabCarry(combat, grabberId, carry)`)
- Test: `tests/dungeon-strike-riders-carry.test.mjs`

**Interfaces:**
- Produces: `setGrabCarry(combat, grabberId, { mode, restoreElevation, encumberedApplied }): Promise<void>` merges a `carry` block into the grabber's record; `releaseGrab` additionally restores the carried token's elevation from `record.carry.restoreElevation` and removes Encumbered from the grabber's actor when `encumberedApplied` (each step isolated, never throwing, same return value as today).

- [ ] **Step 1: Write the failing tests:** `setGrabCarry` stores the block and leaves the other fields alone; `releaseGrab` on a record with a carry block restores the elevation and removes Encumbered; on a record without one it behaves exactly as the existing tests expect; a missing target token or actor does not throw; `clearGrabsInvolving` is unchanged.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-strike-riders-carry.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** both changes.
- [ ] **Step 4: Run to verify pass:** `npx vitest run tests/dungeon-strike-riders-carry.test.mjs tests/dungeon-strike-riders.test.mjs` Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/dungeon-strike-riders.mjs tests/dungeon-strike-riders-carry.test.mjs
git commit -m "feat: carry block on the grab record (Refs #1385)"
```

### Task 3: Keep the grab through a move and place the carried token

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (new `beginCarryOrRelease(combat, combatant, mode, plan)` and `finishCarry(combat, combatant, walkResult)`; replace the move-time `releaseGrab` calls at the NPC posture walk (`strideByPosture`), the trample move and the NPC move-ability executor; the cap wiring in move planning)
- Modify: `scripts/dungeon-strike-riders.mjs` (`GRAB_RIDER_SLUGS` only if Predatory Grab's Strike does not already trigger it)
- Test: `tests/npc-carry-move.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: `beginCarryOrRelease` returns `{ carrying: boolean, maxSquares: number|null }`: when `carryAllowance` permits it keeps the record (writing the carry block, applying Encumbered when the entry says so) and returns the capped `maxSquares` (`floor(speedSquares x speedFraction)`); otherwise it calls `releaseGrab` and returns `{ carrying: false }`. `finishCarry` moves the carried token to `carryDestination` with `{ teleport: true }` at the carrier's elevation, or releases the grab when no square is open or the update throws; it never throws.

- [ ] **Step 1: Write the failing tests:** a carrier with a matching entry strides: the record survives, the carried token ends adjacent to the carrier at the carrier's elevation; a non-carrier's move still releases (the existing behaviour); an oversize captive releases; a fly move for a `flyOnlyIfCarriedCanFly` entry with a non-flying captive is not planned (and a stride is), with a flying captive it is; the cap is applied to the planned and the executed distance; no open square releases and notes it; a defeated carrier mid-move leaves the record cleared and the captive in place; Encumbered applied once and left alone when already present.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-carry-move.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the two helpers and swap them in at the three call sites; each site passes its own `mode` and calls `finishCarry` after its walk completes or is disrupted.
- [ ] **Step 4: Run to verify pass:** `npx vitest run tests/npc-carry-move.test.mjs tests/npc-carry.test.mjs` plus the existing grab and movement suites (`npx vitest run tests/npc-move-*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs scripts/dungeon-strike-riders.mjs tests/npc-carry-move.test.mjs
git commit -m "feat: grabs survive a carrier's move and the creature comes along (Refs #1385)"
```

### Task 4: Action entries (Haul Away) and model-facing vocabulary

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (candidate builder for NPC move abilities; summary text)
- Modify: `scripts/npc-move-parse.mjs` and `tests/npc-move-parse.test.mjs` (the Predatory Grab "never offered by this parser" test stays true and gains a positive carry test elsewhere)
- Test: `tests/npc-carry-vocabulary.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 and 3.
- Produces: for each `kind: "action"` entry the actor holds, one candidate per legal carry move offered only while `currentGrabTarget(combat, combatant)` is live, with a summary starting "carrying <name>" (for Haul Away, "Stride carrying <name>"); any ordinary move candidate of a carrier with a live grab is labelled "carrying <name>".

- [ ] **Step 1: Write the failing tests:** a carrier with a live grab sees a "carrying X" label on its move candidates; a Haul Away entry appears only with a live grab; none without; Predatory Grab offers no new action (the existing `parseMovementAbility` null test still passes) while a drake's grab survives a stride (Task 3's test reused as the positive case).
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-carry-vocabulary.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** `npx vitest run tests/npc-carry-vocabulary.test.mjs tests/npc-move-parse.test.mjs` Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: carry candidates and 'carrying X' labels (Refs #1385)"
```

### Task 5: Audit rows, architecture docs, full suite, version bump

**Files:**
- Modify: `tests/fixtures/npc-prose-audit.json` and `tests/fixtures/npc-prose-long-tail-audit.json` rows for abilities that are now modeled (adjust only those rows); `docs/architecture.md`; `module.json`

- [ ] **Step 1:** Update the audit rows for the table's abilities and run the affected audit tests.
- [ ] **Step 2:** Run the `update-architecture-docs` skill (new `npc-carry` imported by `dungeon-combat`) and commit the doc.
- [ ] **Step 3: Full suite:** `npx vitest run` Expected: PASS.
- [ ] **Step 4:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 5: PR.** Body says "Refs #1385" (no closing keyword). It needs a live playtest (a roc carrying a character, a jungle drake's grab surviving a move, Haul Away placement), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, and keeps the issue open. #1862 to #1865 build on this: whoever merges checks their `blocked` labels.

```bash
git add tests docs module.json
git commit -m "chore: audit rows, architecture docs and version bump for #1385"
```
