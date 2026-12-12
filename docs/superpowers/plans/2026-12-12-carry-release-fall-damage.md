# Fall damage when a carried creature is released in the air Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a carried creature is released while its token is more than 5 ft above the elevation it gets back, it takes half the distance in bludgeoning damage and lands Prone, through the existing #1104 fall helpers.

**Architecture:** `settleCarry` (`dungeon-strike-riders.mjs:421`) reads the carried token's current elevation before restoring `restoreElevation`, and after the restore calls an injected fall applier. `dungeon-strike-riders.mjs` cannot import `dungeon-combat.mjs` (circular), so the applier is registered from `dungeon-combat.mjs` through a small registry, the same pattern as `onGrabRecorded` (`:354`). A pure `carryFall(currentElevation, restoreElevation)` decides the distance, and `fallDamage` from `area-move.mjs` decides the damage.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-carry-release-fall-damage-design.md` (Refs #1868, stays open).

## Global Constraints

- pf2e 8.7.2 Falling: "When you fall more than 5 feet, take bludgeoning damage equal to half the distance you fell. If you take any damage, you land Prone." Exactly `fallDamage(feet)` (`area-move.mjs:431`: `Math.floor(feet / 2)` when `feet > 5`, `prone: damage > 0`). No save for the faller.
- The fall is `currentElevation - restoreElevation` of the carried token (the elevation it has when `settleCarry` runs, against the stored `carry.restoreElevation`). Only a positive fall over 5 ft does anything.
- Order: restore the elevation first, then apply the fall, so the token is on the ground when hurt and Prone. Each step isolated: a failure is logged, the GM gets a "resolve by hand" note, and the release is never undone.
- A captive that left the fight (`restoreCaptive: false`) takes nothing.
- Landing on a creature (DC 15 Reflex) and soft landings are #2220: not modelled; the code comment says so.
- Foundry 14 only. Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. The plan PR itself is docs-only and does not bump.
- "Refs #1868, stays open"; no closing keyword even negated. The ticket goes to `verification` after merge.

## Review Focus

- A carry at ground level, or released at 5 ft or less above the restore elevation: no damage, no Prone, no note (Task 1).
- The captive at a LOWER elevation than `restoreElevation` (a negative fall): nothing, never "healing" or an error (Task 1).
- A non-finite or missing elevation on the token or the record: nothing, no throw (Task 1).
- The captive reduced to 0 HP by the fall is defeated through the module's normal defeat step, and `settleCarry` still finishes its Encumbered step for the carrier (Task 2).
- Two captives released in one call (#1865's list): each fall applies once, to the right creature (Task 2).
- A failing applier or a missing registration (the registry not set, as in unit tests): the release completes and a GM note says to resolve by hand (Task 1).
- The re-grab path (`storeGrab` settling the old record when a different creature is grabbed, #1907) also applies the fall (Task 2).

## Planner findings

- **Where the code can live.** `dungeon-strike-riders.mjs` is imported by `dungeon-combat.mjs` (`:263-266`), so it cannot import the combat code that applies damage (`applyDamage` + `applyDefeatIfReducedToZero` + the prone condition with reactions). The existing applier is a closure inside the area-move deps (`dungeon-combat.mjs:9829`, `applyFall: async (target, fall) => { ... }`), not an export. Task 2 extracts it as an exported `applyFallToCombatant(combat, target, fall)` and registers it with the riders module at load time; the area-move deps then call the same function (one implementation).
- **Release paths.** Every path that ends a carried grab goes through `clearGrab` or `clearGrabsInvolving` and then `settleCarry` (`dungeon-strike-riders.mjs:443-465`, and `storeGrab`'s #1907 branch `:380`). `releaseGrab` calls `clearGrab`. So hooking `settleCarry` covers Escape, the carrier's defeat, condition removal, the re-grab, #1864's Punishing Momentum drop (`dropAtEnd` ends by `releaseGrab`) and #1865's Haul Away (per list entry).
- **Elevation while carried.** `finishCarry` (`dungeon-combat.mjs:~17441`) places the captive and `beginCarryOrRelease` records `restoreElevation` from the captive's elevation before the move; a Fly carry raises the carrier (`setMoverElevation`) and the captive follows. Confirm in Task 1's test fixture that the captive's token elevation at release is what the fall reads; if the captive is not raised with the carrier in the current code, the fall would read the restore elevation and do nothing, and Task 2 Step 1 (a gate) records that and stops: the spec assumes the carried token is aloft.
- #1865 changes `settleCarry`'s signature to work per list entry, and #1864/#1865 call it; this plan keeps `settleCarry(combat, grabberId, record, { restoreCaptive })` and makes the fall a step inside it, so it applies per entry whichever way #1865 iterates. Serialize with #1862, #1863, #1864, #1865 (same file).

---

### Task 1: The pure fall rule and the `settleCarry` step

**Files:**
- Modify: `scripts/dungeon-strike-riders.mjs` (`settleCarry` `:421`, a `setCarryFallApplier` registry beside `onGrabRecorded`)
- Test: `tests/dungeon-strike-riders-carry-fall.test.mjs` (new), `tests/dungeon-strike-riders-carry.test.mjs`

**Interfaces:**
- Produces: `carryFall(currentElevation, restoreElevation) -> number` (pure): the positive difference when both are finite and the difference is more than 5, else 0. `setCarryFallApplier(fn | null) -> void` registers `fn(combat, captiveCombatant, fall, { feet }) -> Promise<void>` where `fall` is `fallDamage(feet)`. In `settleCarry`, after the existing elevation restore and only when `restoreCaptive` is true: read the captive token's elevation BEFORE the restore update, compute `feet = carryFall(before, carry.restoreElevation)`, and when `feet > 0` call the applier with `fallDamage(feet)`; on a throw or no registered applier, log and whisper the GM `"<name> falls <feet> ft (<damage> bludgeoning damage and Prone) -- resolve by hand."` (use the GM-note helper the file already uses for carry notes).

- [x] **Step 1: Write the failing tests.** `carryFall`: `(30, 0) -> 30`, `(5, 0) -> 0`, `(6, 0) -> 6`, `(0, 30) -> 0`, `(NaN, 0)`, `(undefined, 0)`, `(30, undefined)` all 0. `settleCarry` (fake combat with combatants and token docs): elevation 30 and restore 0 calls the applier once with `{ damage: 15, damageType: "bludgeoning", prone: true }` and `{ feet: 30 }`, AFTER the token's elevation update (assert call order); elevation 5 or ground level calls nothing; `restoreCaptive: false` calls nothing and does not read the elevation; the applier throws: the release still completes (Encumbered still removed) and the GM note text is whispered; no applier registered: the same note; a captive that is gone (no token): nothing; the existing carry tests are unchanged.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/dungeon-strike-riders-carry-fall.test.mjs` FAIL.
- [x] **Step 3: Implement** `carryFall`, the registry and the `settleCarry` step; import `fallDamage` from `area-move.mjs` if that creates no import cycle (it does not import the riders module; verify with the architecture check) otherwise inline the same pure rule and test them equal.
- [x] **Step 4: Run to verify they pass.** `npx vitest run tests/dungeon-strike-riders-carry-fall.test.mjs tests/dungeon-strike-riders-carry.test.mjs tests/dungeon-strike-riders-flag-merge.test.mjs` PASS.
- [x] **Step 5: Commit** `feat(#1868): settleCarry applies the base fall for a captive released aloft` (Refs #1868, stays open).

---

### Task 2: The applier, the release paths and the version bump

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (extract `applyFallToCombatant` from the area-move deps `:9829`; register it at module load)
- Modify: `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-carry-fall.test.mjs` (new), `tests/npc-carry-move.test.mjs`, the #1104 area-move tests

**Interfaces:**
- Consumes: Task 1's `setCarryFallApplier` and `fallDamage`.
- Produces: exported `applyFallToCombatant(combat, target, fall) -> Promise<void>`: the existing body (a `DamageRoll` of `${fall.damage}[bludgeoning]`, `actor.applyDamage`, `applyDefeatIfReducedToZero`, and Prone through `applyConditionWithReactions` when `fall.prone`). The area-move deps `applyFall` becomes `(target, fall) => applyFallToCombatant(combat, target, fall)`. The registration is `setCarryFallApplier((combat, captive, fall) => applyFallToCombatant(combat, captive, fall))`, done where the module registers its other riders hooks.

- [ ] **Step 1 (gate): confirm the captive is aloft.** In a test using the carry fixtures, run a Fly carry (`npc-carry-move.test.mjs` harness) and read the captive token's elevation at release time. If it equals the carrier's flight elevation, continue. If it stays at ground level, stop and message the planner: the carry would need to raise the captive.
- [ ] **Step 2: Write the failing tests.** Through the real release paths with the applier registered to `applyFallToCombatant` and a fake actor that records damage and conditions: a creature carried at 30 ft that Escapes (the grab-condition-removed hook) takes 15 and gains Prone; the carrier's defeat (`clearGrabsInvolving`) applies it; releasing by a non-carry move (`releaseGrab`) at ground level does not; a re-grab of a different creature (`recordGrab` with the old carried creature aloft) applies the fall to the old one; a fall that reduces the captive to 0 HP defeats it; the area-move forced-move fall (#1104) still applies exactly as before through the shared function (the existing tests stay green); a carry released with no registered applier (fresh module state in a unit test) only writes the note.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/dungeon-combat-carry-fall.test.mjs` FAIL.
- [ ] **Step 4: Implement** the extraction and the registration; delete nothing else.
- [ ] **Step 5: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 6: Run the neighbours.** `npx vitest run tests/dungeon-combat-carry-fall.test.mjs tests/dungeon-strike-riders-carry-fall.test.mjs tests/dungeon-strike-riders-carry.test.mjs tests/npc-carry-move.test.mjs tests/npc-carry-multi.test.mjs` (if #1865 has landed) and the #1104 tests (`grep -ln "resolveForcedMoveHazards\|applyFall" tests/`) PASS; one full suite on the branch before the PR.
- [ ] **Step 7: Commit** `feat(#1868): carry release applies fall damage and Prone (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1868, stays open"), then comment and move the ticket to `verification`.

---

## Gate

- **Architecture impact:** none expected; if the `area-move.mjs` import into the riders module adds a file-level edge, run `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a flyer carrying a PC at altitude, then the PC Escapes: the PC lands, takes half the height in bludgeoning damage and is Prone.
- **Owner review points:** (1) the fall applier is registered into the riders module through a registry to avoid the circular import; (2) landing on a creature and soft landings stay in #2220.
