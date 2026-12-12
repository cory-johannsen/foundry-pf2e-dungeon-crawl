# Crossbow and Thrown Sound Shortlists Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give `strikeHitCrossbow` and `strikeHitThrown` shortlist folders so the sound preview has something to audition for them.

**Architecture:** Two entries added to `SHORTLIST` in `scripts/sound-slots.mjs`; tests in `tests/sound-slots.test.mjs` and `tests/sound-shortlist-layout.test.mjs`. No slot, hook, setting or asset change.

**Tech Stack:** Foundry VTT 14, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-crossbow-thrown-sound-shortlists-design.md`; builds on #2120 (shortlist), #2200 and #2326 (layout tests).

## Global Constraints

- Folder names only, nothing copied into the repo (PSFX licence: no redistribution, no AI/ML use); each entry passes `isAllowedSoundFolder`.
- `strikeHitCrossbow`: `modules/gAudioBundle-3/src/Nocked`, `modules/psfx/library/ranged-weapons/longbow`.
- `strikeHitThrown`: `modules/psfx/library/weapon-swooshes/light`, `modules/psfx/library/weapon-swooshes/heavy`, `modules/gAudioBundle-4/src/Whooshes`, `modules/gAudioBundle-1/src/Airy Whooshes`.
- `modules/gAudioBundle-1/src/Amc Javelin 1968` (a car recording) must never appear in any shortlist; a test asserts it.
- The bundled thrown and crossbow sounds stay the defaults. "Refs #2237, stays open".
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live; this plan PR is docs-only.

## Live shape of the fields read

No actor, item or spell fields are read. Checked read-only on this host (2026-12-12) against the installed packs: `gAudioBundle-3/src/Nocked` (4 files, 2 with "crossbow" in the name), `gAudioBundle-4/src/Whooshes` (21), `gAudioBundle-1/src/Airy Whooshes` (3), `psfx/library/weapon-swooshes/light` and `heavy` (1 each), `psfx/library/ranged-weapons/longbow` (1), and the excluded `gAudioBundle-1/src/Amc Javelin 1968` (3, a car recording). `SHORTLIST` is a plain object of slot key to string arrays.

## Review Focus

- The car folder stays out of every slot, not just these two (Task 1).
- The layout audit's PSFX folder count changes with these entries and with #2233, #2234 and #2236, so it must be computed, not hard-coded (Task 1).
- A machine without the packs skips the layout checks instead of failing (Task 1).

## Planner findings

- **`tests/sound-shortlist-layout.test.mjs` pins "covers the 29 distinct PSFX folders".** The new entries add `weapon-swooshes/light` and `weapon-swooshes/heavy` (`ranged-weapons/longbow` is already in `strikeHitBow`), so the number moves; #2233 and #2236 also add `weapon-swooshes/light`, and #2233, #2234 and #2236 add other folders. Replace the literal with the real distinct count at implementation time after rebasing (or assert it equals the computed set size), so the order the tickets land in does not matter.
- **The four listed bundle and PSFX folders all exist** on this host and the thrown folders are single-file or small; the owner still auditions by ear.
- **Serialize with #2233, #2234 and #2236** (same `SHORTLIST` object and the same two test files).

---

### Task 1: The shortlists and their tests

**Files:**
- Modify: `scripts/sound-slots.mjs` (`SHORTLIST`), `tests/sound-slots.test.mjs`, `tests/sound-shortlist-layout.test.mjs`, `module.json` (`version`, `download`)
- Test: `tests/sound-slots.test.mjs`, `tests/sound-shortlist-layout.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `SHORTLIST.strikeHitCrossbow` and `SHORTLIST.strikeHitThrown` exactly as in Global Constraints.

- [ ] **Step 1: Write the failing tests:** both slots have non-empty shortlists equal to the lists above; every entry passes `isAllowedSoundFolder` (spaces included) and sits under PSFX `library/` or a bundle `src/`; no entry in any slot contains `Amc Javelin`; the layout test's "distinct PSFX folders" assertion compares against the number computed from `SHORTLIST` (not a literal) and the new folders are directories holding an audio file name on a machine with the packs (skipped otherwise, as today).
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/sound-slots.test.mjs tests/sound-shortlist-layout.test.mjs` FAIL.
- [ ] **Step 3: Add the two `SHORTLIST` entries** (`psfx(...)` helper for the PSFX names, literal strings for the bundle folders, as `creatureDeath` does).
- [ ] **Step 4: Run to verify they pass.** PASS (the layout audit also passes on a host with the packs).
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; `npx vitest run tests/module-manifests.test.mjs tests/sound-slots.test.mjs tests/sound-shortlist-layout.test.mjs tests/sound-preview-app.test.mjs` PASS.
- [ ] **Step 6: Commit** `feat(#2237): crossbow and thrown shortlists (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2237, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the owner auditions the folders in the sound preview and assigns the ones they like.
- **Owner-review points:** none beyond the spec's by-ear audition; if nothing fits, the bundled sounds stay.
