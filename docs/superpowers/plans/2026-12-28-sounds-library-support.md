# Sounds Library Support Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The optional sound library module `pf2e-dungeon-crawl-sounds` is an allowed sound source, a recommended module, and a shortlist of folders for the slots it fits. No slot default moves.

**Architecture:** Data only in `scripts/sound-slots.mjs` (one allowed prefix and a folder table appended to `SHORTLIST`) plus one `relationships.recommends` entry in `module.json`. Library paths are referenced in place by folder name, never copied, and a hit slot drops miss-family names through the existing `shortlistFileMatches` (#2456).

**Tech Stack:** Foundry VTT 14, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-28-sounds-library-support-design.md` (Refs #4165).

**Depends on:** none.

## Global Constraints

- **Names:** the module id is `pf2e-dungeon-crawl-sounds`; its audio is at `modules/pf2e-dungeon-crawl-sounds/assets/sounds/<group>/<folder>/<file>.wav`. This repository is public and the library's audio is third-party: code, tests, docs and commit messages name **folders only**, never a library file. Test fixtures use made-up `modules/fake-pack` paths.
- **Optional:** never a hard dependency. `module.json` `recommends` only; with the module absent `srcExists` is false and slots fall back exactly as today.
- **No default moves:** `SLOT_DEFAULTS`, `BUNDLED_FALLBACK`, `SLOT_FALLBACK` and `SHORTLIST_NAME_PATTERNS` are untouched (library folders are curated by purpose, so a file is listed unfiltered; the existing PSFX and bundle shortlist entries stay and the library's are appended after them).
- **Shortlist (the specifier's mapping, folders below `modules/pf2e-dungeon-crawl-sounds/assets/sounds/`):**

| Slot | Folders |
|---|---|
| strikeHitSlashing, strikeHitPiercing, strikeSneakAttack, reactionReactiveStrike, strikeMiss, strikeCriticalMiss, reactionUsed | `combat/melee` |
| strikeHitBludgeoning, strikeCriticalHit, strikeBlocked, reactionShieldBlock | `combat/impacts` |
| strikeHitBow, strikeHitCrossbow, strikeHitThrown | `combat/ranged` |
| doorOpen, doorLock, doorUnlock | `foley/doors` |
| creatureDeath | `creatures/monsters` |
| heal | `magic/healing` |
| spellHit, spellMiss (the generic slots) and spellHitForce, spellMissForce | `magic/arcane` |
| spellHit/spellMiss Fire, Cold, Electricity, Sonic, Poison | `magic/fire`, `magic/ice`, `magic/electricity`, `magic/sonic`, `magic/poison` |
| spellHit/spellMiss Void | `magic/void`, `magic/darkness` |
| spellHit/spellMiss Mental | `magic/debuffs` |
| spellHit/spellMiss Vitality | `magic/healing`, `magic/buffs` |

  Acid and the trap-trigger slot get no entry (no fitting folder).
- `scripts/dungeon-combat.mjs` is not touched. Agents never bump `module.json`'s `version` (the `recommends` entry is not a version). Architecture impact: none. Deployment impact: world reload (module scripts and `module.json`).

## Live data shape

| Field read | Live / on-disk shape | Compendium shape | How checked | Fixture |
|---|---|---|---|---|
| Library folder | a directory under `assets/sounds/<group>/<folder>`; audio is `.wav` | n/a (no compendium read; the Playlist compendium is not used) | read-only listing of the local clone (commit 451b7c3): all 16 folders of the table exist (`combat/melee`, `combat/impacts`, `combat/ranged`, `foley/doors`, `creatures/monsters`, `magic/healing`, `magic/arcane`, `magic/fire`, `magic/ice`, `magic/electricity`, `magic/sonic`, `magic/poison`, `magic/void`, `magic/darkness`, `magic/debuffs`, `magic/buffs`) | Task 1 audit; Task 2 uses `modules/fake-pack` |
| `AUDIO_EXT` | already includes `wav` | n/a | `scripts/sound-slots.mjs` | Task 2 path test |
| `code.relationships.recommends` | array of `{ id, type: "module" }` | n/a | `module.json`, `tests/module-manifests.test.mjs` | Task 2 |

## Review Focus

- A sibling prefix (`modules/pf2e-dungeon-crawl-sounds-extra/...`) or the own-asset prefix `modules/pf2e-dungeon-crawl/...` must not be taken for the library, and `..`, `//` and backslash paths stay rejected.
- The library absent from the world: a slot with a library folder in its shortlist and no installed library resolves exactly as before (the once-per-slot "no sound in the pool" log, no throw).
- A hit slot never lists a miss-family name from a library folder (`shortlistFileMatches`), while a miss slot keeps them.
- A slot with no library entry (acid, trap trigger, conditions) keeps its shortlist unchanged.
- A typo in a folder name: the audit and the table-versus-allowed test catch it before it ships.

## File Structure

- Modify `scripts/sound-slots.mjs`: `ALLOWED_PREFIXES` entry, `SOUNDS_LIB` constant, `LIBRARY_FOLDERS` table, appended to `SHORTLIST`.
- Modify `module.json`: one `recommends` entry (last).
- Tests: modify `tests/sound-slots.test.mjs`, `tests/module-manifests.test.mjs`, `tests/sound-shortlist-layout.test.mjs` (the skipped-if-absent audit), and add `tests/sound-library-prefix.test.mjs` only if `tests/sound-slots.test.mjs` cannot hold the new cases.

### Task 1: Confirm the library's folders and the consumers of the prefix list (read-only)

**Files:** none changed.

- [ ] **Step 1: List the installed library folders.** Run `ls -d /srv/foundry/data/Data/modules/pf2e-dungeon-crawl-sounds/assets/sounds/*/* ` (the `ROOT` of `tests/sound-shortlist-layout.test.mjs`). If that module is not installed there, list the local clone's `assets/sounds/*/*` instead (`~/src/foundry-pf2e-dungeon-crawl-sounds`) and say so in the PR. Expected: each of the 16 folders in the Global Constraints table is present and holds at least one `.wav` name. A missing or renamed folder is dropped from the table and reported on the ticket, never guessed.
- [ ] **Step 2: Confirm the consumers need no change** and record the answer in the PR body. `tools/sound-index.mjs` derives pack ids from `ALLOWED_PREFIXES` (`p.split("/")[1]`, minus the own module id), `scripts/ui/sound-preview-app.mjs` builds the library roots and the failed list from it, `scripts/sound-marks.mjs` treats only `modules/gAudioBundle-` as bundle-only (a library path is unfiltered, like PSFX). If any of the three needs a code change, say so on the ticket and stop; the spec expects none.
- [ ] **Step 3: Confirm the slot keys** the table names exist: `strikeMiss`, `strikeCriticalMiss`, `strikeCriticalHit`, `strikeBlocked`, `reactionUsed`, `reactionShieldBlock`, `reactionReactiveStrike`, `spellHit`, `spellMiss` (the generic slots from `spellSlotKey`) and `spellHit<Cap>`/`spellMiss<Cap>` for each type in `SPELL_DAMAGE_TYPES` (`scripts/sound-slots.mjs`). Expected: all present (the generic slots exist in `SLOT_FALLBACK`/`BUNDLED_FALLBACK`, not in `SHORTLIST` today, so Task 2 creates their shortlist entry).

### Task 2: Allow the prefix, recommend the module, shortlist the folders

**Files:**
- Modify: `scripts/sound-slots.mjs` (`ALLOWED_PREFIXES`, ~25; the shortlist block after ~281)
- Modify: `module.json` (`relationships.recommends`, ~57-78)
- Test: `tests/sound-slots.test.mjs`, `tests/module-manifests.test.mjs`, `tests/sound-shortlist-layout.test.mjs`

**Interfaces:**
- Produces: `ALLOWED_PREFIXES` gains `"modules/pf2e-dungeon-crawl-sounds/"`; `SHORTLIST[slot]` ends with the library folder paths of the table for each listed slot (full folder paths `modules/pf2e-dungeon-crawl-sounds/assets/sounds/<group>/<folder>`, no trailing slash).

- [ ] **Step 1: Write the failing tests.**
  - `sound-slots.test.mjs`: `isAllowedSoundPath("modules/pf2e-dungeon-crawl-sounds/assets/sounds/fake-group/fake-folder/fake-file.wav")` is true; the same under `modules/pf2e-dungeon-crawl-sounds-extra/` and under `modules/pf2e-dungeon-crawl-sounds/../x.wav` is false; `isAllowedSoundFolder("modules/pf2e-dungeon-crawl-sounds/assets/sounds/fake-group/fake-folder")` is true and the `..` form false; `isAllowedSoundPath("modules/pf2e-dungeon-crawl/assets/sounds/door-open.ogg")` is still true. The made-up file and folder names are the only names used.
  - Every library entry of every slot is an allowed folder (`isAllowedSoundFolder`), and each slot of the Global Constraints table ends with exactly its folders, in the table's order; `SHORTLIST.spellHitAcid`, `spellMissAcid` and `trapTrigger` equal what they were (assert they hold no library path).
  - The existing PSFX and bundle entries of a mixed slot (`strikeHitSlashing`, `strikeSneakAttack`) are still present and come before the library entry.
  - `SLOT_DEFAULTS` deep-equals a snapshot built from `BUNDLED_FALLBACK` (no default moved); no `SHORTLIST_NAME_PATTERNS` key contains a library path.
  - Hit/miss: `shortlistFileMatches("strikeHitSlashing", "modules/fake-pack/assets/sounds/fake-group/fake-folder/swoosh-01.wav")` is false and `shortlistFileMatches("strikeMiss", <same>)` is true (made-up path, so the check holds for any library name).
  - `module-manifests.test.mjs`: `PACKS` (line ~51) gains `"pf2e-dungeon-crawl-sounds"` last, so `recommends` equals the list in order, none is required, and every shortlist path's module id is in the allowed set.
  - `sound-shortlist-layout.test.mjs`: a new describe, `skipIf(!existsSync(\`${ROOT}/modules/pf2e-dungeon-crawl-sounds\`))`, whose `it.each` over the distinct library folders of `SHORTLIST` asserts each is a directory holding an audio file name (the existing `hasAudioName`); CI skips it.
- [ ] **Step 2: Run to verify it fails.** Run: `npx vitest run tests/sound-slots.test.mjs tests/module-manifests.test.mjs tests/sound-shortlist-layout.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement.**
  - `ALLOWED_PREFIXES`: add `"modules/pf2e-dungeon-crawl-sounds/"`.
  - After the crossbow line (~281), add `const SOUNDS_LIB = "modules/pf2e-dungeon-crawl-sounds/assets/sounds/"` and a frozen table `LIBRARY_FOLDERS: { [slot]: string[] }` built from the Global Constraints table (expand the spell types with a loop over `SPELL_DAMAGE_TYPES`, skipping acid; the generic `spellHit`/`spellMiss` and the force slots take `magic/arcane`). Append `SOUNDS_LIB + folder` to `SHORTLIST[slot] = [...(SHORTLIST[slot] ?? []), ...]`, as the bundle loop does. Comment: folder names only, third-party audio, #4165.
  - `module.json`: append `{ "id": "pf2e-dungeon-crawl-sounds", "type": "module" }` to `recommends`. Do not touch `version` or `download`.
- [ ] **Step 4: Run to verify it passes.** Same command. Expected: PASS.
- [ ] **Step 5: Run the sound suites and the guards.** Run `npx vitest run tests/sound-library.test.mjs tests/sound-names.test.mjs tests/sound-tags.test.mjs tests/sound-marks.test.mjs tests/sound-index-lib.test.mjs tests/sound-index-cli.test.mjs tests/sound-preview-app.test.mjs tests/dungeon-sound-slots.test.mjs tests/spell-sound-audit.test.mjs tests/condition-sounds.test.mjs`, then the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through `flock -w 3600 ~/.claude/locks/test-suite.lock`. Expected: PASS. A sound test that counted prefixes or shortlist entries is updated to the new count, not loosened.
- [ ] **Step 6: Commit** `feat(#4165): allow, recommend and shortlist the pf2e-dungeon-crawl-sounds library`.

## Gate

- The tests of Task 2 Steps 4 and 5 pass locally; `test` is green in CI.
- Architecture impact: none, so no `docs/architecture.md` task; the import graph is unchanged.
- **Live check (ops-verifier, zz scratch scope; never the worker):** with the library installed, the sound preview window lists the library folders under the slots of the table and the library view shows its files with readable names; a library sound picked as an override plays; with the module disabled the slot falls back as before. The owner auditions by ear.
- **Deployment impact:** world reload (module scripts and `module.json`).
- The PR says "Refs #4165, stays open"; the ticket moves to `verification` after the live check.

## Self-review

- **Spec coverage:** design 1 (prefix) and 3 (shortlist table) and 5 (no default moves) are Task 2; 2 (recommends) is Task 2 Step 3 and the manifest test; 4 (library view and index consumers) is Task 1 Step 2; the live folder listing the spec asks of Task 1 is Step 1; every test the spec lists has a step.
- **Plan decisions beyond the spec:** the library's entries are appended after the existing PSFX and bundle ones so nothing the owner has auditioned moves; the generic `spellHit`/`spellMiss` slots are named with their real keys; the local clone listing is the fallback when the live data directory lacks the module.
- **Type consistency:** one constant `SOUNDS_LIB` and one table `LIBRARY_FOLDERS`; the tests derive folders from `SHORTLIST`, not a second copy.
- **Proportion:** two tasks, data only; no code bodies.
