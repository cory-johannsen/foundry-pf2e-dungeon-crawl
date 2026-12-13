# Trap Trigger Sound Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A live trap that fires plays one `trapTrigger` sound, requested before the chat announcement and the damage, from both places a trap fires (a party member stepping on it and a critically failed disable attempt); a disabled trap stays silent.

**Architecture:** A new slot `trapTrigger` in `scripts/sound-slots.mjs` with a bundled fallback and a shortlist; `playTrapTriggerSound()` in `scripts/dungeon-sound.mjs`; one call in each of the two trigger branches of `scripts/trap-combat.mjs` through an injectable dep `playTrapSound`. One new import edge (`trap-combat.mjs` to `dungeon-sound.mjs`).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-trap-trigger-sound-design.md`; builds on #2120 (slots, shortlist), #2200 (shortlist layout), #755 and #839 (automatic traps).

## Global Constraints

- One slot `trapTrigger` with a bundled fallback and a GM override like every slot; shortlist folder names only, nothing copied into the repo (PSFX licence: no redistribution, no AI/ML use): `modules/gAudioBundle-3/src/Mechanism`, `modules/gAudioBundle-4/src/Ui Mechanical`, `modules/gAudioBundle-2/src/Electro Mechanics Toolkit`, `modules/gAudioBundle-2/src/Elements Gears`, `modules/gAudioBundle-1/src/Alarms` (PSFX has no trap folder).
- Played on the trigger, right after the `trapTriggered` flag is set and before the announcement and damage, for a live trap only (`trapDisabled` unset); a trap already triggered, a detection-only move and a disabled trap play nothing. A failing sound never stops the trap (`playSlot` swallows errors; the call is also wrapped so a throwing dep cannot escape).
- The call runs where the trigger code runs (the active GM client for walking onto a trap) and `playSound` broadcasts to all clients, so everyone hears it once.
- Correct the out-of-date header note in `dungeon-sound.mjs` ("Trap triggers have no sound...").
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live; this plan PR is docs-only. "Refs #2234, stays open".

## Live shape of the fields read

No actor, item or spell fields are read beyond what the trap code already reads. Checked in the source:

| Field | Shape |
|---|---|
| `trapDisabled`, `trapTriggered` | module flags on the hazard actor (`hazardActor.getFlag("pf2e-dungeon-crawl", ...)`), booleans; `trapTriggered` is set before the announcement in both branches |
| sound slots | `SHORTLIST` entries are folder strings; names with spaces (`Ui Mechanical`, `Electro Mechanics Toolkit`) are accepted by `isAllowedSoundFolder` (the Game Audio Bundle layout, #2326) |
| `playSlot(slotKey)` | resolves a pool, falls back to the bundled file, swallows errors; `playSound` broadcasts by default |

## Review Focus

- A critically failed disable attempt also fires the trap and must also sound (Task 2).
- A disabled trap and a trap already triggered stay silent (Task 2).
- The sound is requested before the announcement, not after the damage (Task 2).
- A throwing sound dep does not stop the trap resolving (Task 2).
- A folder with spaces in its name passes validation and no pack audio is copied (Task 1).

## Planner findings

- **`triggerTrap` has two callers, not one.** The spec says it has no other callers and that `handleTrapTokenMove` is the one place a trap fires. `attemptTrapDisableForScene` (`trap-combat.mjs` ~700) also sets `trapTriggered`, announces and calls `trigger` on a critically failed disable attempt. The plan puts the sound at both branches, right after each `setFlag(trapTriggered)`; placing it inside `triggerTrap` would play after the announcement, against the spec's ordering.
- **Disabled traps:** in the walking branch the existing `disabled` flag read is reused (`if (!disabled)`); the disable-attempt branch can only be reached for a live trap, so it always plays.
- **New import edge** `trap-combat.mjs` to `dungeon-sound.mjs` (spec: no architecture change expected), so Task 3 refreshes `docs/architecture.md`.
- **Bundled fallback** reuses the existing bundled `door-lock.ogg` (a mechanical click); no new binary asset. The slot-count test in `tests/sound-slots.test.mjs` (`14 + 2 + 20 + 1`) grows by one; #2233 also adds a slot, so compute the expected count from whatever the table holds when implementing, and serialize the two tickets (both edit `sound-slots.mjs` and that test).

---

### Task 1: The slot, its shortlist and the play function

**Files:**
- Modify: `scripts/sound-slots.mjs` (`BUNDLED_FILES`, `SHORTLIST`), `scripts/dungeon-sound.mjs` (`playTrapTriggerSound`, header note)
- Test: `tests/sound-slots.test.mjs`, `tests/sound-shortlist-layout.test.mjs`, `tests/dungeon-sound.test.mjs` (or `tests/dungeon-sound-slots.test.mjs`)

**Interfaces:**
- Produces: slot key `trapTrigger` (default pool `[<bundled door-lock.ogg path>]`, same fallback); `playTrapTriggerSound(): void` calling `playSlot("trapTrigger")`; the corrected header comment.

- [x] **Step 1: Write the failing tests:** the slot table has `trapTrigger` and `BUNDLED_FALLBACK`/`SLOT_DEFAULTS` agree (count assertion updated to the table's real size); the shortlist for `trapTrigger` is exactly the five folders above, each passing `isAllowedSoundFolder` (spaces included), none under PSFX's `creature/`; an override validates and plays; an absent pack falls back to the bundled path; `playTrapTriggerSound()` plays the slot once through the injected sound hook the other play wrappers use (see `setSoundTestHooks`).
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/sound-slots.test.mjs tests/sound-shortlist-layout.test.mjs tests/dungeon-sound-slots.test.mjs` FAIL.
- [x] **Step 3: Implement,** including replacing the "Trap triggers have no sound" bullet in the header with a note that traps are automatic since #755/#839 and the sound lives in `trap-combat.mjs`. Check the sound preview app lists the slot (`tests/sound-preview-app.test.mjs`).
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2234): trap trigger sound slot`.

---

### Task 2: Play it at both trigger branches

**Files:**
- Modify: `scripts/trap-combat.mjs` (`handleTrapTokenMove` trigger branch ~609; `attemptTrapDisableForScene` critical-failure branch ~707; import)
- Test: `tests/trap-combat-trigger-sound.test.mjs` (new; model on `tests/trap-combat-basic-save-trigger.test.mjs`)

**Interfaces:**
- Consumes: Task 1.
- Produces: `deps.playTrapSound` (default `playTrapTriggerSound`) called in `handleTrapTokenMove` right after `setFlag(trapTriggered)` when `!disabled`, before `announce`; and in `attemptTrapDisableForScene`'s critical-failure branch right after `setFlag(trapTriggered)`, before `markTrapSpent` and `announce`. Each call is wrapped in a try so a throwing dep is logged and ignored.

- [x] **Step 1: Write the failing tests:** a live trap stepped on: `playTrapSound` called once, and its call order is before `announce` and `trigger` (record the order in a shared array); `trapDisabled` set: not called, and the trap is still marked triggered and spent as today; `trapTriggered` already set: not called; a move that is only detection: not called; a flying token over a pressure plate: not called; a critically failed disable attempt: called once, before `announce`; a plain failure or success of a disable attempt: not called; a throwing `playTrapSound` does not prevent `announce`, `trigger` or `markTrapSpent` and logs once.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass,** plus the neighbours: `npx vitest run tests/trap-combat-trigger-sound.test.mjs tests/trap-combat-basic-save-trigger.test.mjs tests/trap-combat-save-cover.test.mjs`. PASS.
- [x] **Step 5: Commit** `feat(#2234): play the trap trigger sound`.

---

### Task 3: Architecture docs and the version bump

**Files:**
- Modify: `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [x] **Step 1: Run `update-architecture-docs`** (new import edge `trap-combat.mjs` to `dungeon-sound.mjs`) and commit the refreshed `docs/architecture.md`.
- [x] (skipped: version bump not done, dispatcher instruction; targeted tests run) **Step 2: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; `npx vitest run tests/module-manifests.test.mjs tests/sound-slots.test.mjs tests/sound-shortlist-layout.test.mjs tests/dungeon-sound-slots.test.mjs tests/trap-combat-trigger-sound.test.mjs` PASS; one full suite on the branch before the PR.
- [x] **Step 3: Commit** `feat(#2234): trap trigger sound (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2234, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** one new import edge (`trap-combat.mjs` to `dungeon-sound.mjs`), so Task 3 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket. The packs must be present on the live Foundry for the pack sounds to play.
- **Verification (live, ticket to `verification`):** the owner picks the sound by ear in the sound preview; a live party member stepping on a trap plays it before the announcement; a critically failed disable attempt plays it; a disabled trap stays silent.
- **Owner-review points:** (1) the sound also plays when a critically failed disable attempt fires the trap (the spec covered only walking onto it); (2) the bundled fallback reuses `door-lock.ogg` rather than a new asset.
