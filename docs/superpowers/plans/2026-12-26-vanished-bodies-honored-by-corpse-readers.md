# Corpse Readers Honor a Vanished Body Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A creature that dies under a Crimson Shroud (token flag `vanished`, set by `vanishOnDefeat`, #1747) leaves only its gear: no ability can use the body, and the token is removed once the gear is taken.

**Architecture:** `scripts/corpses.mjs` gains `isVanished(token)`; `corpsesNear` skips a vanished token (one line beside the `destroyed` and `husk` lines, ~line 163); `corpse-cleanup.mjs` `isCorpseUsable` returns false for one; the GM whisper in `vanishOnDefeat` (`combat-leaves-3.mjs:2668`) says what the module does. No new imports.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-vanished-bodies-honored-by-corpse-readers-design.md` (Refs #1938, #1747, #982, #1685).

**Depends on:** nothing unmerged.

## Global Constraints

- **`isVanished(token): boolean`** in `corpses.mjs`: a pure read of the token flag `vanished` (`token?.getFlag?.(MODULE_ID, "vanished") === true`); never throws.
- **`corpsesNear`:** `if (isVanished(token)) continue;` next to the `destroyed` / `husk` skips, so Consume Flesh, Feed, Font of Death and Inhabit Body stop seeing the body with no per-ability edit.
- **`isCorpseUsable`:** false for a vanished token. **`isRemovableCorpse`:** its rule is already "recorded, non-party, loot empty, not usable", so a vanished token with empty loot becomes removable through the `isCorpseUsable` change alone; the plan adds a test and no separate branch (the spec's item 4 is met by item 3). The gear stays as a loot pile until taken.
- **Whisper (the specifier's call, flagged for the owner in the PR body):** drops "remove the corpse by hand"; says the body vanishes, the gear stays as a loot pile and the token is removed once the gear is taken. The loot conversion (#172) is kept; no new marker or rename. `writeCorpseRecord` is untouched (the record stays; `vanished` beside it is the shape `destroyed` has).
- **Other readers:** default is to leave a reader alone unless it picks a body to use (Task 1 decides each).
- **Left out:** other abilities that make a body vanish (they set the same flag). `dungeon-combat.mjs` gets no edit unless Task 1 finds a reader there that picks a body (then a one-line change; run the source-pin tests). Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| vanished | token flag `pf2e-dungeon-crawl.vanished` = true (`token.getFlag(MODULE_ID, "vanished")`) | combat-leaves-3.mjs:2672 |
| corpse record | token flag `corpse`, read by `readCorpseRecord(token)` (`{ name, traits, size, diedAtWorldTime, destroyed?, husk?, pc?, ... }`) | corpses.mjs:121 |
| loot | `isLootEmpty(token.actor)` | corpse-cleanup.mjs |

## Review Focus

- `corpsesNear` returns the unvanished corpse and not the vanished one, for each picker.
- A vanished token with gear is not removed; with empty loot it is.
- `destroyed` and `husk` records behave as before; a token with no `vanished` flag is unchanged.
- The whisper no longer asks for manual removal.

## File Structure

- Modify `scripts/corpses.mjs`, `scripts/corpse-cleanup.mjs`, `scripts/combat-leaves-3.mjs` (whisper text only); tests `tests/corpses*.test.mjs`, `tests/corpse-cleanup*.test.mjs`, the vanishOnDefeat test.

---

### Task 1: Audit the other `readCorpseRecord` readers

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** For each reader decide honor-or-leave and write it down: `combat-leaves-3.mjs:1504` (kind label) and `:2037` (scene-token skip); `corpse-cleanup.mjs:99` (`livingSceneTokens`); `loot-to-stash.mjs:28`; `inhabit-body.mjs:236`; `pc-corpses.mjs:84`; `dungeon-combat.mjs:12643`, `:12693`, `:12695`, `:12775` (names and Feed reads). Rule: honor only where the reader picks a body to use; names, labels and loot readers stay. Also confirm a `vanished` token carries a corpse record at all (it is flagged in `vanishOnDefeat` after the defeat, which writes the record) and which runs first.

### Task 2: The predicate, the two readers and the whisper

**Files:** Modify `scripts/corpses.mjs`, `scripts/corpse-cleanup.mjs`, `scripts/combat-leaves-3.mjs`, plus any reader Task 1 chose; Test the corpses, corpse-cleanup and vanish tests.

**Interfaces:**
- Produces: `isVanished(token): boolean` (exported from `corpses.mjs`).

- [ ] **Step 1: Write the failing tests** (a defeated NPC token with a corpse record and the `vanished` flag, next to one without; live-shaped flags): `corpsesNear` returns only the second; `isCorpseUsable` false for the vanished one; `isRemovableCorpse` true for it once its loot is empty and false while it holds gear; a `destroyed` and a `husk` record behave as before; the whisper text no longer contains "by hand" and names the gear staying as a loot pile.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/corpses*.test.mjs tests/corpse-cleanup*.test.mjs` plus the file holding the `vanishOnDefeat` test (`grep -ln vanishOnDefeat tests/*.test.mjs`) Expected: FAIL.
- [ ] **Step 3: Implement** `isVanished`, the `corpsesNear` and `isCorpseUsable` lines, the whisper text and any Task 1 reader.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/inhabit-body*.test.mjs`, the Consume Flesh/Feed tests (`grep -ln corpsesNear tests/*.test.mjs`), the source-pin tests if `dungeon-combat.mjs` was touched, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch creature with its Crimson Shroud active is killed: a scratch Consume-Flesh creature does not offer to eat it, the whisper reads as the new text, and the token goes once its gear is taken.
- [ ] **Step 6: Commit** `git commit -m "fix(#1938): corpse readers honor a vanished body"`.

## Gate

- Targeted tests, the whole-`scripts/` scan guards (and the source-pin tests if touched) pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture impact: none (no new imports).
- Live check (Step 5); the ticket goes to `verification`.

## Self-review

- Spec coverage: the predicate, `corpsesNear`, `isCorpseUsable`, `isRemovableCorpse` (Task 2), the whisper (Task 2), the audit (Task 1), the spec tests (Task 2).
- Found beyond the spec: `isRemovableCorpse` already ends on `!isCorpseUsable`, so the spec's item 4 needs no separate branch; `livingSceneTokens` (`corpse-cleanup.mjs:99`) is another reader for Task 1 to rule on.
- Left to code reads at implementation: Task 1's per-reader decisions and the order of the flag versus the record.
- Types: `isVanished` is named the same in every task.
