# Restored Paused Effects Keep Their Paused Remaining Time Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An effect restored by `pausedSource` (#1932: Death Gasp's suspended effects coming back) keeps exactly the remaining time it had when paused, instead of getting its full duration back from pf2e's `_preCreate` overwrite.

**Architecture:** Three small edits in two existing files plus a real-shape test helper. `pausedSource` (`npc-suspended-effects.mjs` ~83-93) adds the restore marker `flags.pf2e-dungeon-crawl.startStamp = true` to the creation data it builds. The #1762 stamp (`effect-start-stamp.mjs`) accepts a marked owned effect (null initiative allowed), stamps `start.value` from the data (the paused value, which `wantedStart` already prefers when finite and above zero) and keeps the initiative as the snapshot had it; its `createItem` fallback compares the stored `value` as well as the initiative; and after the stamp the marker is removed with `item.unsetFlag` (not a dotted key, #1817). Tests run a helper that reproduces pf2e's `_preCreate` overwrite exactly, in both hook orders. No new file in `scripts/`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-restored-effect-start-design.md`. Refs #2671, #1762, #1932, #1817, #1574.

## Global Constraints

- **Cause (spec, confirmed in pf2e 8.7.2 `EffectPF2e._preCreate`, quoted):** for every owned effect it overwrites `_source.system.start` with `{ value: game.time.worldTime, initiative: origin.combatant?.initiative ?? game.combat?.combatant?.initiative ?? null }`. `pausedSource` sets `system.start.value = now - (total - left)` so exactly the paused remaining time is left, and creation overwrites it. The #1762 stamp acts only on an effect whose data carries the module flag **and** a finite `start.initiative`, so a restored snapshot with no module flag or a null initiative is never stamped, and its `createItem` fallback returns early when only the initiative matches (a wrong `value` is never corrected). Task 1 Step 1 re-reads the pf2e bundle's `_preCreate` (`/srv/foundry/data/Data/systems/pf2e/pf2e.mjs`) and pastes the lines on #2671.
- **Marker (spec 1, Task 2):** `pausedSource` adds `source.flags["pf2e-dungeon-crawl"].startStamp = true` (creating `flags[MODULE_ID]` if absent, preserving an existing flags object), next to the `start.value` it already sets; it returns the source unchanged (no marker) on the early-return path where nothing is paused, as today. It never mutates the snapshot (existing behaviour, tested).
- **Accepting it (spec 2, Task 2):** `isStampableEffect` also returns true for an owned effect whose data carries `flags[MODULE_ID].startStamp === true`, with a **null initiative allowed**; the existing module-effect-with-finite-initiative rule is unchanged. `wantedStart` already returns the data's own finite, positive `start.value` and `initiative: intendedInitiative(data)` (null stays null), so the paused value is stamped and the initiative stays as the snapshot had it.
- **Fallback compares both (spec 3, Task 2):** `restampCreatedEffect` returns early only when the stored `start.initiative` **and** `start.value` both equal the entry's; otherwise it updates `system.start` to `{ value, initiative }`. This corrects a wrong value whichever order Foundry runs the system's `_preCreate` and the hook in (the file's own header says the order is unverified live).
- **Marker removal (spec 4, Task 2):** after the stamp, on the creating client only, the created item's marker is removed with `item.unsetFlag(MODULE_ID, "startStamp")` (a later copy of the effect must not be stamped again); a failure is warned, never thrown. It runs in `restampCreatedEffect` whether or not a re-stamp was needed.
- **Nothing else changes (spec 5):** module effects with a finite initiative are stamped as today; native effects without the marker are untouched (a test pins both).
- **Tests run the real shape (spec 6, Task 1):** `tests/helpers/effect-precreate.mjs` reproduces the system's `_preCreate` overwrite exactly as quoted above (parameters: world time, origin combatant initiative, viewed combat's combatant initiative), plus a `runCreation(order, ...)` that runs the two paths in both possible orders: (A) system `_preCreate` then the `preCreateItem` hook then `createItem`; (B) the hook then the system `_preCreate` (overwriting the hook's update) then `createItem`. The restore tests, and the existing #1762 tests that skip the overwrite, go through it.
- **Live reproduction (spec 7):** a scratch actor gets an effect suspended and restored and its `start.value` read; that is a scratch write, so the ops-verifier asks the owner for the OK. Without it the source quote plus the real-shape test is the evidence.
- Runtime change (`scripts/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2671, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| effect start | `system.start: { value, initiative }` | the same on the live effect `_source`; `value` is world seconds, `initiative` a number or null; Task 1 Step 1 prints one live restored effect's `_source.system.start` and the live `game.combat?.combatant?.initiative` |
| flags | `flags` object | `item.flags[MODULE_ID]` plain object; the marker is `startStamp: true`; removed with `unsetFlag` |
| snapshot | `{ source, remainingSeconds }` | the #1932 record from `suspendedEffects` flag; fixtures carry the source with and without `flags`, with `system.start` present, absent and `{ initiative: null }` |
| hook args | n/a | `preCreateItem(document, data)` where `data` is the creation data and `document._source.system.start` has already been overwritten by the system in order A; `createItem(item, options, userId)` |

Type branches: native effect without the module flag versus module-made; null versus finite initiative; hook order A versus B; marker present versus absent; value correct versus overwritten; duration unit/value missing (early return, no marker).

## Review Focus

- A restored effect keeps `start.value = now - (total - left)` with the snapshot's initiative, for a native effect without the module flag and one with a null initiative (Task 2).
- The result is the same in both hook orders (Task 2).
- The marker is cleared afterwards and a later copy is not stamped again (Task 2).
- An unmarked native effect is untouched and an ordinary module effect is stamped as before (Task 2).

## Wiring-red and mutation requirement

- **Wiring red:** Task 3's test drives the real `pausedSource` output through the real helper and both registered hooks (`registerEffectStartStamp` over a fake `Hooks`); it must **fail** on `main` (the restored effect gets its full duration) and pass after the fix.
- **Mutations (each turns the named test red, run once, noted on the ticket):** `pausedSource` not adding the marker (Task 2); the fallback comparing only the initiative (Task 2, order B); not removing the marker (Task 2); stamping an unmarked native effect (Task 2).

---

### Task 1: The real-shape helper (tests first)

**Files:** Create `tests/helpers/effect-precreate.mjs` (`systemPreCreate(source, { worldTime, originInitiative, viewedInitiative })`, `runCreation({ order, data, parent, hooks, system })`); modify `tests/effect-start-stamp.test.mjs` and `tests/npc-suspended-effects-restore.test.mjs` to create effects through it; add a test of the helper itself against the quoted overwrite. Test: `tests/effect-precreate-helper.test.mjs`.

- [ ] **Step 1 (live gate, read-only):** paste the pf2e `_preCreate` start overwrite lines from the installed bundle and print one live effect's `_source.system.start` and the live combat's `combatant.initiative`; paste on #2671.
- [ ] **Step 2: Write the failing tests:** the helper reproduces `{ value: worldTime, initiative: origin ?? viewed ?? null }` (origin wins, then the viewed combat, then null); both orders run; the restore test through the helper **fails on `main`** (the paused remaining time is lost): this is the red the fix turns green. FAIL.
- [ ] **Step 3: Implement the helper only.** **Step 4: Run:** `npx vitest run tests/effect-precreate-helper.test.mjs tests/effect-start-stamp.test.mjs tests/npc-suspended-effects-restore.test.mjs` (the helper test passes; the restore tests stay red until Task 2; the existing stamp tests that now go through the helper still pass).
- [ ] **Step 5: Commit** (`#2671: tests run pf2e's real effect start overwrite`).

### Task 2: The marker, the stamp and the fallback

**Files:** Modify `scripts/npc-suspended-effects.mjs` (`pausedSource` adds the marker), `scripts/effect-start-stamp.mjs` (`isStampableEffect`, `restampCreatedEffect` compare both, marker removal). Test: `tests/restored-effect-start.test.mjs`; regression `tests/effect-start-stamp.test.mjs`, `tests/npc-suspended-effects*.test.mjs`.

**Interfaces:** unchanged exports (`pausedSource`, `isStampableEffect`, `stampEffectStart`, `restampCreatedEffect`, `registerEffectStartStamp`); the marker constant `START_STAMP_FLAG = "startStamp"` is exported from `effect-start-stamp.mjs` and imported by `npc-suspended-effects.mjs` only if that creates no cycle (else a local literal and a test pinning the two strings equal).

- [ ] **Step 1: Write the failing tests** (live-shaped `start` and flags beside the compendium shape): Review Focus lines 1-4 through the Task 1 helper in both orders. FAIL.
- [ ] **Step 2: Implement.** **Step 3: Run:** `npx vitest run tests/restored-effect-start.test.mjs tests/effect-start-stamp.test.mjs tests/npc-suspended-effects*.test.mjs`. PASS.
- [ ] **Step 4: Commit** (`#2671: a restored effect keeps its paused remaining time`).

### Task 3: Wiring and live check

**Files:** Test `tests/restored-effect-start-wiring.test.mjs`; `docs/architecture.md` is untouched (no import change; run `update-architecture-docs` to confirm).

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL on `main`. **Step 2:** fix gaps.
- [ ] **Step 3: Run:** the wiring test, Tasks 1-2 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [ ] **Step 4: Mutations** (above), run once, noted on the ticket. **Step 5: Architecture:** run `update-architecture-docs`; no new file or import expected.
- [ ] **Step 6 (live, verification, ops-verifier):** on a scratch actor, suspend an effect with a known remaining time and restore it (Death Gasp end), then read `system.start.value` and the remaining duration; the ops-verifier asks the owner for the scratch-write OK; without it the source quote plus the real-shape test is the evidence. Note results on the ticket. **Step 7: Commit** (`#2671: wire the restored effect start`).

---

## Gate

- **Architecture impact:** none (no new file, no import change); Task 3 Step 5 confirms.
- **Deployment impact:** `scripts/`: a world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 3 Step 6 through the ops-verifier, or the source quote plus the real-shape test if the owner declines the scratch write.
- **Owner-review points:** none (spec).
- **Design points (review notes):** the marker is removed in `restampCreatedEffect` on the creating client so a copy of the effect is never re-stamped; the hook order is still unverified live, which is why both orders are tested.
- **Ordering:** Tasks 1, 2, 3 in order (Task 1's helper makes Task 2's tests honest). `effect-start-stamp.mjs` seams overlap no other open plan I know of.
