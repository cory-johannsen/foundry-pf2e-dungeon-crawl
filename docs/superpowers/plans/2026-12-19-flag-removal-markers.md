# Removing Flag Keys That Foundry's Merge Would Keep Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two real bugs from #2137 are fixed (a husked corpse stays marked `inhabitedBy`; an affliction marker keeps a stale `onsetUntil`, `onsetStage` and `lockedCondition` after a stage change), with the `-=key` removal logic shared, a Foundry-faithful merging flag fake in the tests, and a scan for any other site of the same shape.

**Architecture:** A new neutral module `scripts/flag-write.mjs` exports `withRemovalMarkers(prev, next)` (the logic of `forcesWriteValue`, `force-hostility.mjs` ~198, moved verbatim: for every plain-object key present in `prev` and absent from `next` it adds `"-=<key>": null`, recursing into nested plain objects; arrays are replaced wholesale and need no marker). `forcesWriteValue` becomes a one-line call to it, so forces behave as before. The husk write (`inhabit-body.mjs` ~237) and `writeMarker` (`afflictions.mjs` ~177) pass their previous and next values through it. A new test helper `tests/helpers/merging-flag-store.mjs` implements `setFlag`, `unsetFlag` and `update` with dotted keys the way Foundry does (recursive object merge, arrays replaced, `-=key` deletion), so a test fails when a dropped key would survive in the live world. Tests come first for every site.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-flag-removal-markers-design.md`. Refs #2137, #1672, #1574, #1663, #1666, #1674.

## Global Constraints

- **Foundry rule (the ticket's premise, #1672):** `setFlag` and a flag `update` **merge** objects, so a key dropped from the sent object stays stored; a removal needs a `-=key` marker. Task 1 Step 1 re-reads Foundry's behaviour in the installed bundle (`mergeObject` with `performDeletions` for `update`, `-=` handling) so the merging fake copies the real rules, not an assumption; paste the cited lines on #2137.
- **Sites (spec findings), each with its test written first (Tasks 2, 3, 5):**
  1. `clearGrab` (`dungeon-strike-riders.mjs`): **safe** (`writeGrabs` goes through `forcesWriteValue(readGrabs(combat), next)` which emits `-=grabberId`). No change; a **passing** test pins its behaviour on the merging fake.
  2. `huskRecord` (`inhabit-body.mjs` ~129-132, written at ~237 through `token.setFlag(MODULE_ID, "corpse", huskRecord(record))`): **real bug**: the husk still carries `inhabitedBy` after the write and so stays marked inhabited. Fix at the write site (`withRemovalMarkers(record, huskRecord(record))`); `huskRecord` itself stays pure (its existing test, `tests/inhabit-body.test.mjs` ~95, is unchanged).
  3. The affliction marker (`afflictions.mjs`): **real bug the ticket did not list**: `enterStage` (~224-267) does `delete record.onsetUntil`, `delete record.onsetStage`, and `delete record.lockedCondition` (when the stage locks none), then `writeMarker` calls `marker.update({ "flags.<module>.affliction": record })`, which merges; a stale `onsetUntil` stays and the turn loop (`record.onsetUntil != null && now >= record.onsetUntil`, ~410) would re-enter `onsetStage` on later turns, and a stale `lockedCondition` keeps #1663's lock after the stage moves on. Fix in `writeMarker`: the update value is `withRemovalMarkers(recordOf(marker), record)`, so every caller (`enterStage`, `createMarker`-adjacent writes ~334, the `nextSaveBonus` writes ~422 and ~490) is covered by one change.
  4. Safe, re-checked by the scan (Task 5): the applied-conditions write in `combat-leaves.mjs` (through `forcesWriteValue`), the swallow record (`{ unset: true }`), the `dungeonRuns` world setting (`dungeon-runner.mjs`: a setting replaces its value), `form-strikes.mjs` (reads only), and the force-table edits in `force-hostility.mjs`.
- **Scan (spec 4, Task 5):** the planner's grep, run by the worker over `scripts/` and `tools/agent-service/`: `delete <x>[.<k>]` on a record later written, object-rest key drops (`const { k, ...rest } = x`), and spread-minus; each hit's write path is checked (a merging `setFlag`/`update`, versus a replacing `setSetting`/`unsetFlag`/`{ unset: true }`) and the result goes in the PR description. Anything else real is fixed the same way with a test first; anything bigger is ticketed through the reporter (the plan never runs `gh issue create`).
- **Compatibility:** `forcesWriteValue`'s results are byte-identical before and after (a test pins a set of inputs: nested removal, array replacement, a key already starting `-=`, a non-table `next`).
- **Live check (spec 5, ops-verifier):** an existing affliction marker on the live world is read to see whether it carries a stale `onsetUntil`; the ops-verifier asks the owner for that read-only query. No live write is part of this plan; an existing stale marker is not repaired by this change (the next `enterStage` write removes the stale keys through the new markers).
- Runtime change (`scripts/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2137, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| token `corpse` flag | n/a | `token.flags[MODULE_ID].corpse` plain object `{ ..., inhabitedBy?, husk? }`; Task 2 Step 1 prints a live corpse token's flag (read-only) |
| effect `affliction` flag | n/a | `effect.flags[MODULE_ID].affliction` plain object `{ stage, stageStartedAt, lastSaveAt, afflictedAt, appliedConditions, lockedCondition?, onsetUntil?, onsetStage?, nextSaveBonus, ... }`; read via `recordOf(effect)`; Task 3 Step 1 prints a live marker |
| flag write semantics | n/a | Foundry `mergeObject` (objects merge recursively, arrays replace, `-=key` deletes); Task 1 Step 1 cites the bundle lines |
| `forcesWriteValue` output | n/a | `{ ...next, "-=gone": null }` shape, pinned by the compatibility test |

Type branches: key dropped from a top-level versus nested object; arrays; a key already starting `-=`; `prev` missing or not a table; `next` not a table; a record with and without the stale keys.

## Review Focus

- The husk write removes `inhabitedBy`; a husk is no longer marked inhabited (Task 2).
- A stage change removes `onsetUntil`, `onsetStage` and a stale `lockedCondition`; the turn loop no longer re-enters `onsetStage` (Task 3).
- `forcesWriteValue` results are unchanged and `clearGrab` still removes the grabber's key (Tasks 1, 4).
- The merging fake itself matches known Foundry cases (nested removal, array replacement, `-=` on a missing key) (Task 1).

## Wiring-red and mutation requirement

- **Wiring red:** Tasks 2 and 3's tests drive the real `huskRecord` write path and the real `enterStage`/`writeMarker` against the merging fake; each must **fail** on `main` (that is the bug) and pass after the fix. Task 4 pins that the grab and force writes still pass through the shared helper.
- **Mutations (each turns the named test red, run once, noted on the ticket):** `withRemovalMarkers` not recursing into nested objects (Task 1); `writeMarker` bypassing the helper (Task 3); the husk write bypassing it (Task 2); the helper marking array keys (Task 1).

---

### Task 1: The helper and the merging fake

**Files:** Create `scripts/flag-write.mjs` (`withRemovalMarkers`), `tests/helpers/merging-flag-store.mjs` (`mergingFlagStore(initial) -> { flags, getFlag, setFlag, unsetFlag, update }`), modify `scripts/force-hostility.mjs` (`forcesWriteValue` calls `withRemovalMarkers`; `isTable` stays local). Test: `tests/flag-write.test.mjs`, `tests/merging-flag-store.test.mjs`; regression `tests/force-hostility*.test.mjs`.

**Interfaces:** `withRemovalMarkers(prev, next) -> next'` (pure; returns `next` unchanged when it is not a plain object); `mergingFlagStore` follows Foundry: `setFlag(scope, key, value)` and `update({ "flags.<scope>.<key>": value })` merge recursively with deletion of `-=` keys, arrays replaced.

- [ ] **Step 1 (live gate, read-only):** cite the Foundry bundle's merge and deletion rules (`mergeObject`/`performDeletions`, `setFlag`) and read one live corpse flag and one live affliction marker flag; paste on #2137.
- [ ] **Step 2: Write the failing tests:** `withRemovalMarkers` (top-level and nested removal, array replacement, a key already starting `-=`, missing `prev`, non-table `next`); the fake against the known Foundry cases (nested removal, array replacement, `-=` on a missing key, dotted-key update); `forcesWriteValue` results unchanged over the pinned inputs. FAIL.
- [ ] **Step 3: Implement** (move the logic verbatim; the fake is test-only). **Step 4: Run:** `npx vitest run tests/flag-write.test.mjs tests/merging-flag-store.test.mjs tests/force-hostility*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2137: a shared flag-removal helper and a merging flag fake`).

### Task 2: The husk write

**Files:** Modify `scripts/inhabit-body.mjs` (~237: `token.setFlag(MODULE_ID, "corpse", withRemovalMarkers(record, huskRecord(record)))`; import from `flag-write.mjs`). Test: `tests/inhabit-body-husk-flag.test.mjs` (the real write path on the merging fake with the live corpse-flag shape); move the inhabit tests that write flags onto the fake.

- [ ] **Step 1: Write the failing test:** after the husk write the stored `corpse` flag has `husk: true` and **no** `inhabitedBy`, and `isInhabiting`/the corpse reader report it uninhabited. FAIL on `main`.
- [ ] **Step 2: Implement.** **Step 3: Run:** `npx vitest run tests/inhabit-body-husk-flag.test.mjs tests/inhabit-body.test.mjs`. PASS.
- [ ] **Step 4: Commit** (`#2137: a husked corpse is no longer marked inhabited`).

### Task 3: The affliction marker write

**Files:** Modify `scripts/afflictions.mjs` (`writeMarker` ~177: the record value is `withRemovalMarkers(recordOf(marker), record)`; import). Test: `tests/affliction-marker-flag.test.mjs` (real `enterStage` and the onset path on the merging fake with the live marker shape); move the affliction tests that write the marker onto the fake.

- [ ] **Step 1 (live gate, read-only):** print a live marker's `affliction` flag for a stale `onsetUntil`/`onsetStage`; paste on #2137 (the ops-verifier asks the owner for this read, as the spec says).
- [ ] **Step 2: Write the failing tests:** Review Focus line 2: an exposed marker with `onsetUntil` and `onsetStage` entering its stage ends with neither key stored; a stage that locks no condition ends with no `lockedCondition` while one that locks keeps it; the turn loop does not re-enter `onsetStage` on a later turn; the `nextSaveBonus` writes keep every other key. FAIL on `main`.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/affliction-marker-flag.test.mjs tests/afflictions*.test.mjs tests/unveil-secret*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2137: an affliction stage change drops its stale keys`).

### Task 4: Pin the safe sites

**Files:** Test `tests/flag-removal-safe-sites.test.mjs`; modify `tests/grab*.test.mjs`, `tests/force-hostility*.test.mjs` fixtures to the merging fake where they write flags.

- [ ] **Step 1: Write the passing tests** pinning current behaviour on the merging fake: `clearGrab` removes the grabber's key (including a nested captive list shrinking); the applied-conditions write and a force-table edit remove dropped keys. These pass without source changes; a failure means a site is not as safe as the spec found: stop and add it to Task 5.
- [ ] **Step 2: Run:** `npx vitest run tests/flag-removal-safe-sites.test.mjs tests/grab*.test.mjs tests/force-hostility*.test.mjs`. PASS.
- [ ] **Step 3: Commit** (`#2137: pin the flag sites that were already safe`).

### Task 5: The scan, wiring and architecture

**Files:** Modify `docs/architecture.md` (via `update-architecture-docs`); Test `tests/flag-write-wiring.test.mjs` (the husk write, `writeMarker` and `forcesWriteValue` import `flag-write.mjs`).

- [ ] **Step 1: Run the scan** (Global Constraints) over `scripts/` and `tools/agent-service/`; record each hit and its verdict (merging write, replacing write, read-only) in the PR description; fix any other real hit like Tasks 2 and 3 (test first, own commit), or message the planner/specifier for a reporter ticket if it is bigger.
- [ ] **Step 2: Write the wiring test** (see Wiring-red); it fails if a site bypasses the helper. **Step 3:** fix gaps.
- [ ] **Step 4: Run:** the wiring test, Tasks 1-4 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [ ] **Step 5: Mutations** (above), run once, noted on the ticket. **Step 6: Architecture:** `update-architecture-docs` (one new neutral `scripts/` file, three importers); `docs/architecture.md` changes in this PR.
- [ ] **Step 7 (live, verification, ops-verifier):** a husked corpse reads uninhabited and a live affliction marker advanced one stage carries no stale `onsetUntil`; the ops-verifier asks the owner for any live write. Note results on the ticket. **Step 8: Commit** (`#2137: wire the shared flag helper`).

---

## Gate

- **Architecture impact:** a new neutral `scripts/flag-write.mjs` with three importers (`force-hostility.mjs`, `inhabit-body.mjs`, `afflictions.mjs`); Task 5 Step 6 refreshes `docs/architecture.md`, and the cycle test keeps the module a leaf.
- **Deployment impact:** `scripts/`: a world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 5 Step 7 (through the ops-verifier; read-only unless the owner approves a write).
- **Owner-review points (spec):** the affliction finding widens the ticket beyond the two sites it named, in the same shape.
- **Design points (review notes):** `huskRecord` stays pure and the marker is added at the write site; an already-stored stale marker is repaired by the next stage write, not by a migration.
- **Ordering:** Tasks 1-5 in order (Task 1 first: it supplies the helper and the fake). `afflictions.mjs` and `inhabit-body.mjs` seams overlap other open plans: run one at a time.
