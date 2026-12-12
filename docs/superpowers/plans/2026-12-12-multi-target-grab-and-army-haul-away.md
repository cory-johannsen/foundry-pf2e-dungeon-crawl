# A grab store with several targets per grabber, and the army's Haul Away Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A grabber can hold several creatures at once. The giant ant army's Haul Away (Stride up to its Speed carrying every Restrained creature, Encumbered if a carried creature is Gargantuan) becomes one reviewed carry row. Every existing single-grab ability behaves exactly as today.

**Architecture:** The stored grab record becomes `{ targets: [entry] }` (entry = `{ targetId, targetActorUuid, limb, round, escapeDc, expiresOnGrabberTurn, carry }`); an old flat record reads as a list of one and converts on the first write. Existing single-target readers keep their signatures through compatibility accessors that return the first entry; new list-aware accessors serve the carry. `storeGrab` gains `single` (default true: replace, today's behaviour) and multi-grab callers pass `single: false`. `finishCarry` runs `carryDestination` once per carried creature.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-multi-target-grab-and-army-haul-away-design.md` (Refs #1865, stays open).

## Global Constraints

- pf2e 8.7.2 Giant Ant Army (Gargantuan troop), Haul Away: "Requirements The giant ant army has at least one creature Restrained. Effect The army Strides up to its Speed, carrying any restrained creatures with it. If the creature is Gargantuan, the giant ant army is Encumbered." One reviewed row pinned by `descriptionHash`: `mode: "stride"`, `speedFraction: 1`, `conditions: ["restrained"]`, `kind: "action"`, `encumberedAtSize: "gargantuan"`, `heldBy: ["Giant Ant Army"]`. It leaves the carry fixture's excluded list.
- A live combat that stored an old flat record keeps working with no migration step: reading never writes; the first write converts (legacy keys go out as `-=key` markers per the module's `forcesWriteValue` convention, `dungeon-strike-riders.mjs:~316`).
- `single: true` (the default) keeps today's replace rule, including settling the old record's carry block before the new target replaces it (#1907). A re-grab of a creature already in the list refreshes its entry and keeps its carry block and its `expiresOnGrabberTurn` rule (#1038).
- Carry: each carried creature lands on a different open square adjacent to the carrier, in list order; a creature with no free square is released with a GM note (as today for one creature). Encumbered is applied when any carried creature is at or over the row's `encumberedAtSize`, uses the existing module-applied marker, and comes off when the last such creature is released.
- Foundry 14 only. Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. The plan PR itself is docs-only and does not bump.
- "Refs #1865, stays open"; no closing keyword even negated. The ticket goes to `verification` after merge.

## Review Focus

- A combat saved with the old flat record loads, reads as one target, and a first write converts it without leaving stale flat keys (Task 1).
- Every existing single-grab ability (Grab, Improved Grab, Grapple, Impaling Charge's timed grab, Constrict, swallow) still replaces on a different target (Task 1: `single` default).
- Escaping or defeating one of several captives leaves the others held and carried (Task 1, 2).
- The carrier is defeated: the whole list clears and every captive's elevation is restored (Task 1).
- Two captives and only one free adjacent square: one lands, the other is released with a note, neither stacks on the carrier's or another token's square (Task 2).
- A Gargantuan captive Encumbers the army once, not once per move; releasing the last Gargantuan captive removes the module-applied Encumbered only, never a pre-existing one (Task 2).
- A non-restrained (merely Grabbed) creature held by the army is not carried by Haul Away (the row's `conditions` is `restrained`) and is not released by it either (Task 3).
- Haul Away with no restrained creature is not offered (Task 3).

## Planner findings

- **Reader inventory** (every place that reads grab records; a test per line group). `scripts/dungeon-strike-riders.mjs`: `readGrabs` `:323`, `writeGrabs` `:318`, `storeGrab` `:367`, `setGrabCarry` `:402`, `settleCarry` `:421`, `clearGrab` `:443`, `clearGrabsInvolving` `:453`, `grabRecordOf` `:467`, `currentGrabTarget` `:477`, `releaseGrab` `:495`, `handleGrabConditionRemoved` `:~520`. `scripts/npc-move-trailing.mjs`: `applyGrabOnHit` `:35` (writer via `recordGrab`) and `releaseExpiredGrab` `:54` (reads `record.expiresOnGrabberTurn`/`round`). `scripts/dungeon-combat.mjs` (about 46 references, the raw ones first): `grabHolding` `:6102` reads the flag directly (`grabs[grabberId]`, `targetId === ally.id`); `:6358` reads `grabs[grabber.id].limb` directly; `heldCreaturesOf`-style reader `:8405` (`currentGrabTarget` for the event-history held list: must return every target); `:16015-16019` `swallowCandidate` (single grab, uses the first live); `:17021` swallow release; `:17271-17308` `ensureCarryTable`, `carryPlanFor`, `carryActionDescriptor`; `:17457` `finishCarry`; `:18824`/`:18315` `beginCarryOrRelease` callers; `:19095` `releaseExpiredGrab` caller; `:19562`/`:19578` strike-against-grabbed requirement and equipment strike (first live target); `:25664` `grabbedLivingTarget`. `scripts/npc-move-parse.mjs:945` and `scripts/npc-reaction-triggers.mjs:116` only describe grabs, no store reads. Tests that touch the flag directly: `tests/dungeon-combat-creature-events.test.mjs`, `dungeon-combat-fast-swallow.test.mjs`, `dungeon-combat-npc-grab-reactions.test.mjs`, `dungeon-combat-npc-move-riders.test.mjs`, `dungeon-combat-swallow-exit.test.mjs`, `dungeon-strike-riders-flag-merge.test.mjs`, `npc-move-parse.test.mjs`, `npc-move-trailing.test.mjs`, `npc-reaction-triggers.test.mjs`; the ones that write the old flat shape stay valid on purpose (they test the legacy read).
- **Compatibility strategy** (keeps the diff reviewable): `grabRecordOf(combat, grabberId)` keeps returning one flat-shaped record, now the FIRST list entry plus `grabberId`, so every single-grab caller is untouched; `currentGrabTarget` is unchanged on top of it. The new list API is added beside them: `grabEntriesOf(combat, grabberId) -> entry[]`, `currentGrabTargets(combat, grabber) -> [{ record, target }]` (live, filtered like `currentGrabTarget`), and `releaseGrab(combat, grabber, { targetId })` to release one. Only the readers that must see all targets move: `grabHolding`, `:6358`, the held-creatures reader at `:8405`, `handleGrabConditionRemoved`, `clearGrabsInvolving`, `settleCarry`, `finishCarry`, `beginCarryOrRelease`/`carryPlanFor`.
- **Dependent plans.** #1862 (Rough Rampage, plan PR #2215) is written against one captive and calls `setGrabCarry(combat, grabberId, carry)` and `grabRecordOf`; #1863 (Impaling Charge, PR #2221) stores `impaled`/`escapeDc` on the record; #1864 reads `currentGrabTarget`. After this lands they apply to the list entry: `setGrabCarry` gains a `targetId` option (default: the first entry) and `impaled` lives on the entry. **Serialize these tickets; land this one first if possible.** If it lands after them, this plan's worker rebases and moves their entry fields into the list entry in the same PR.
- **The army's other abilities, checked against open tickets** (as the spec asks): Grasping Mandibles (a multi-creature Grapple gated on the last action being a Mandible Frenzy), Overwhelm (Restrains a Large or larger creature it has Grabbed until its next turn), Mandible Frenzy (a once-per-round area attack, 5-foot emanation) and the troop segments (Troop Defenses/Troop Movement, HP thresholds) have no open AI NPC ticket: `gh issue list` for "army", "Mandible" and "troop" returns only #1865 itself and #1893 (an unrelated reactions ticket). The planner reports them to the specifier to ticket; this plan does not model them.
- A grab whose target is Restrained by a different source stays out: `conditions: ["restrained"]` only gates carrying, the entries are the module's own records.

---

### Task 1: The list store with legacy reads, and the list-aware readers

**Files:**
- Modify: `scripts/dungeon-strike-riders.mjs` (the store and readers listed in the inventory)
- Modify: `scripts/dungeon-combat.mjs` (`grabHolding` `:6102`, `:6358`, `:8405`)
- Test: `tests/dungeon-strike-riders-grab-list.test.mjs` (new), the existing grab tests listed above

**Interfaces:**
- Produces:
  - `normalizeGrabRecord(stored) -> { targets: entry[] }` (pure): `undefined` and malformed values give `{ targets: [] }`; a flat legacy record (has `targetId`) gives a list of one carrying the same fields (`escapeDc`, `expiresOnGrabberTurn`, `carry`, `limb`, `round`, `targetActorUuid`); a list-shaped record is returned as is (entries without a `targetId` dropped).
  - `grabEntriesOf(combat, grabberId) -> entry[]`.
  - `storeGrab(combat, grabber, target, { limb, expiresOnGrabberTurn, escapeDc, single = true })` and `recordGrab(..., { ..., single })`: `single` replaces (settling the old entry's carry block when the target differs); `single: false` adds an entry or refreshes the matching one, keeping its carry block and expiry rule.
  - `grabRecordOf(combat, grabberId)` returns the first entry with `grabberId` (or null); `currentGrabTargets(combat, grabber) -> [{ record, target }]`; `releaseGrab(combat, grabber, { targetId } = {})` releases that entry only (all entries when omitted, which is today's meaning for single-grab abilities); `clearGrab(combat, grabberId, { targetId } = {})` likewise; `setGrabCarry(combat, grabberId, carry, { targetId } = {})` writes the entry's `carry`.
  - `clearGrabsInvolving(combat, combatantId)`: the carrier's whole list when the carrier is defeated; the one entry when a target is defeated; `settleCarry` per removed entry.

- [ ] **Step 1: Write the failing tests** in `tests/dungeon-strike-riders-grab-list.test.mjs` with a fake combat flag store (the pattern in `dungeon-strike-riders-flag-merge.test.mjs`): `normalizeGrabRecord` for each input class above; reading a legacy flat record writes nothing; the first write converts and the stored flag has `targets` and `-=` markers for the legacy keys (no stale `targetId`); `single: true` on a different target replaces and settles the old carry block (#1907 behaviour, asserted through the elevation restore); `single: false` adds and a second `single: false` on the same target refreshes and keeps `carry`; a #1038 `expiresOnGrabberTurn` entry keeps its expiry on re-grab; `grabRecordOf` returns the first entry; `clearGrab` with `targetId` removes one and leaves the others, without it removes all; `clearGrabsInvolving` for a defeated carrier clears the list and settles each entry (restore elevation per entry), for a defeated target removes only that entry; `handleGrabConditionRemoved` clears only the entry whose actor lost the condition; `currentGrabTargets` skips defeated or no-longer-grabbed targets; `grabHolding` finds an ally in the second entry; the `:6358` limb read uses the entry for that target.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/dungeon-strike-riders-grab-list.test.mjs` FAIL.
- [ ] **Step 3: Implement** the store and accessors in `dungeon-strike-riders.mjs` and move `grabHolding`, `:6358` and `:8405` (all targets as `grabbed`) to the list API. Do not change any single-grab caller's call (the default `single: true` keeps them identical). Add a one-line comment at each moved reader citing #1865.
- [ ] **Step 4: Run to verify they pass, then every grab test.** `npx vitest run tests/dungeon-strike-riders-grab-list.test.mjs tests/dungeon-strike-riders-carry.test.mjs tests/dungeon-strike-riders-flag-merge.test.mjs tests/npc-move-trailing.test.mjs tests/dungeon-combat-npc-grab-reactions.test.mjs tests/dungeon-combat-npc-move-riders.test.mjs tests/dungeon-combat-fast-swallow.test.mjs tests/dungeon-combat-swallow-exit.test.mjs tests/dungeon-combat-creature-events.test.mjs` PASS (the existing flat-record tests must pass unchanged).
- [ ] **Step 5: Commit** `refactor(#1865): grab store holds a list of targets; old records read as one` (Refs #1865, stays open).

---

### Task 2: Multi-creature carry

**Files:**
- Modify: `scripts/npc-carry.mjs` (`entryProblems`, `carryAllowance`/`judge`: `encumberedAtSize` already exists and is reused)
- Modify: `scripts/dungeon-combat.mjs` (`carryPlanFor` `:17276`, `beginCarryOrRelease` `:17396`, `finishCarry` `:17441`, `carriedNameFor` `:17294`)
- Modify: `scripts/dungeon-strike-riders.mjs` (`settleCarry` Encumbered removal)
- Test: `tests/npc-carry-move.test.mjs`, `tests/dungeon-strike-riders-carry.test.mjs`, a new `tests/npc-carry-multi.test.mjs`

**Interfaces:**
- Consumes: Task 1's `currentGrabTargets`, `setGrabCarry(..., { targetId })`, `releaseGrab(..., { targetId })`.
- Produces: `carryPlanFor` returns `{ grabs: [{ grab, allowance }], key, blocked }` where `grab` is one `currentGrabTargets` item, with the old single-target field names kept on the first item so single-grab callers do not change; `beginCarryOrRelease` writes a carry block on every carried entry whose allowance permits and releases only the entries that do not (a permit differs per captive condition and size), applies Encumbered once when any carried creature is at or over the entry's `encumberedAtSize`; `finishCarry` places each carried creature with `carryDestination`, in list order, treating the squares already given to earlier creatures as occupied; a creature with no free square is released through `releaseGrab(..., { targetId })` with a GM note naming it.

- [ ] **Step 1: Write the failing tests:** the army carries two restrained creatures into two different squares adjacent to the carrier; with one free square the second is released with a note naming it, and the first stays carried; a creature already placed is never chosen as another's square; speed is the lowest permitted `speedFraction` among carried entries; Encumbered applies once for a Gargantuan captive, not for Large ones, and not twice across two moves (`encumberedApplied` per carrier, as today); releasing the last Gargantuan captive removes the module-applied Encumbered and a pre-existing Encumbered stays; a single captive behaves exactly as before (the existing `npc-carry-move.test.mjs` cases are unchanged); a captive defeated mid-move is released without blocking the others; elevation is restored per entry on release.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-carry-multi.test.mjs` FAIL.
- [ ] **Step 3: Implement** `carryPlanFor`, `beginCarryOrRelease` and `finishCarry` over the entries (factor the free-square/wall/forbidden-cell checks `finishCarry` builds so each creature reuses them), and the per-entry `settleCarry` Encumbered rule (remove only when no other entry still needs it).
- [ ] **Step 4: Run to verify they pass.** `npx vitest run tests/npc-carry-multi.test.mjs tests/npc-carry-move.test.mjs tests/dungeon-strike-riders-carry.test.mjs tests/npc-carry.test.mjs tests/npc-carry-vocabulary.test.mjs tests/npc-carry-swim-placement.test.mjs` PASS.
- [ ] **Step 5: Commit** `feat(#1865): carry every held creature, each into its own square`.

---

### Task 3: The army's Haul Away row, multi-grab callers and the version bump

**Files:**
- Modify: `data/npc-carry-abilities.json` (the row, the `note`)
- Modify: `tests/fixtures/npc-carry-ability-slice.json` (move the army's Haul Away from `excluded` to `entries`)
- Modify: `module.json` (`version`, `download`)
- Test: `tests/npc-carry.test.mjs`, `tests/npc-carry-multi.test.mjs`

**Interfaces:**
- Consumes: Task 1 and 2. No existing ability is switched to `single: false` here: the army's Grasping Mandibles and Overwhelm are not modelled (see findings), so multi-grab has no producer yet except test fixtures; the list store is ready for them.

- [ ] **Step 1: Write the failing tests:** the shipped table loads with no problems and has the army's Haul Away row exactly as in Global Constraints (`toMatchObject`); the slice fixture test sees the row in `entries`; with a hash-drifted item the row is ignored; the action is offered only with at least one restrained entry live (a grabbed-only entry does not offer it, and one restrained plus one grabbed carries only the restrained one, leaving the grabbed entry in place and its record intact); a Haul Away Stride at full Speed carries two restrained creatures with the Task 2 placement; the army with no grab record is not offered the action; the descriptor's cost is the item's.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-carry.test.mjs tests/npc-carry-multi.test.mjs` FAIL.
- [ ] **Step 3: Implement.** Author the row from the real item (`~/pf2e-data/packs/pf2e/*/giant-ant-army.json`, Haul Away; compute `descriptionHash` with the repo helper); update the table `note` ("the army's Haul Away is modelled; several held creatures are supported"); `carryActionDescriptor` (`dungeon-combat.mjs:17302`) already gates on a live grab, extend it to `currentGrabTargets(...).length` and to "at least one entry whose condition the row permits".
- [ ] **Step 4: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 5: Run the neighbours.** The Task 1 and Task 2 commands plus `tests/npc-carry.test.mjs`; one full suite on the branch before the PR.
- [ ] **Step 6: Commit** `feat(#1865): the giant ant army's Haul Away (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1865, stays open"), then comment and move the ticket to `verification`.

---

## Gate

- **Architecture impact:** none expected (edits to existing files; no new import edge). If one appears, run `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Giant Ant Army with two restrained PCs and one Haul Away: both move with the army into different adjacent squares, Encumbered only if one is Gargantuan, and one Escape leaves the other held.
- **Owner review points:** (1) the compatibility accessors keep the first-entry meaning for single-grab abilities; (2) Grasping Mandibles, Overwhelm, Mandible Frenzy and the troop segments are unmodelled and unowned by any open ticket (reported to the specifier); (3) #1862 and #1863 should land after this ticket or be rebased onto the list entry.
