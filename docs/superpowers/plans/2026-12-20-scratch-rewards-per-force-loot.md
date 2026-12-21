# Scratch Rewards Preview Honours Per-Force Loot Lists Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (#3275) The scratch-scene "Rewards skipped" note reports the same item count the real payout would pay when per-force loot lists exist, by sharing one pure planner between `payEncounterLoot` and the preview.

**Architecture:** `scripts/force-loot.mjs` gains a pure `lootPlanFor(combat, defeated)` (reads the `loot` flag, `readForces(combat)` and `combat.combatants`, calls the existing `planLootPayouts`); `payEncounterLoot` and `skipScratchRewards` both call it, so they cannot drift. `wouldBePayout` counts per payout in the plan using `moveLootToParty`'s filters.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, `lang/en.json`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-scratch-rewards-per-force-loot-design.md` (Refs #3275 and #2208, both stay open as trackers; builds on #3076 and `docs/superpowers/specs/2026-12-19-per-force-loot-design.md`).

## Global Constraints

- Refs #3275, #2208, stay open: no closing keyword anywhere.
- The real payout is unchanged in behaviour: `payEncounterLoot` only swaps its inline plan construction for `lootPlanFor` (`tests/force-loot*.test.mjs` stay green without edits).
- Counting rule per payout in the plan: `(includeNpcGear ? lootable gear items of p.gear : 0) + (p.loot ? payoutFromLoot(p.loot).itemDataList.length : 0)`; the gear filters are `moveLootToParty`'s: skip `system.stackGroup === "coins"` and `system.category === "coin"`, count only types in `LOOTABLE_ITEM_TYPES`. Coins are never counted as items.
- XP is unaffected by lists: `totalCombatXp` of all defeated hostiles against the party level, as today. A fight with no lists and no NPC gear reports the XP and 0 items; a force whose list does not pay (a survivor, or allied) contributes 0, as it would in play.
- Dungeon-room combat: the preview mirrors `lootPaysOnVictory(combat)`: when it is false (a combat flagged `dungeonSlot` on a non-encounter scene) the lists pay nothing and the preview reports 0 items.
- `skipScratchRewards` stays inside its try/catch: a failure still pays nothing and logs.
- Wording (the specifier's flagged call): the note keeps "{xp} XP and {items} items" and, only when the coin total is non-empty, adds it ("... {items} items and {coins}"), because the real chat card reports coins. A small `lang/en.json` change: add a second key `PF2EDC.Dungeon.RewardsSkippedCoins` with the coin text rather than editing the existing string, so the no-coin note is byte-identical to today.
- Not changed: per-NPC lists, flee or wipe payouts, anything that actually pays on a scratch scene.
- `scripts/dungeon-combat.mjs` is frozen (#2388) and is not touched (the preview's caller there already passes `combat`, `defeatedHostiles` and `api`).
- Agents never bump `module.json`.
- Architecture impact: none (edits within `scratch-rewards.mjs` and `force-loot.mjs`; check that `scratch-rewards.mjs` importing `force-loot.mjs` adds no cycle, and refresh `docs/architecture.md` only if an import edge changes).
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Force list | `forces.<id>.loot`, normalized `{ items: [{ source, quantity }], coins, includeNpcGear }` in the Combat's `forces` flag | n/a | `forceLootOf` / `readForces` in `force-loot.mjs` |
| Combatant force | `forceIdOf(combatant)` | n/a | `force-loot.mjs` |
| Defeated list | an Array of combatants (`defeatedHostileCombatants`) | n/a | the victory branch |
| NPC gear | `c.actor.toObject().items` (item data, `type`, `system.stackGroup`, `system.category`) | same | existing `wouldBePayout` |
| Encounter-scene check | `combat.scene.getFlag(MODULE_ID, "encounterScene")`, `combat.getFlag(MODULE_ID, "dungeonSlot")` | n/a | `lootPaysOnVictory` |

Fixtures give a combat flag in the live shape, real combatants for the plan (a defeated force, one with a survivor, an allied force), a `dungeonSlot` combat, and the existing `tests/scratch-rewards.test.mjs` cases so the no-list result is unchanged.

## Review Focus

- A force whose members are not all defeated, and an allied force, contribute 0 items to the preview (as in play).
- A force that owns a list does not also count its members' gear unless its own `includeNpcGear` is on; the encounter-wide list's gear excludes those owned members.
- A dungeon-room (`dungeonSlot`) combat reports 0 items even with lists set.
- With no lists and no NPC gear the result is exactly today's (the existing tests pass unmodified apart from the signature).
- A malformed or missing `forces` flag does not throw (the plan falls back to the encounter-wide path) and a failure inside still pays nothing.

---

### Task 1: One shared planner

**Files:**
- Modify: `scripts/force-loot.mjs` (add `lootPlanFor`; `payEncounterLoot` ~67-69 calls it)
- Test: `tests/force-loot.test.mjs`, `tests/force-loot-victory.test.mjs`, `tests/force-loot-model.test.mjs` (unchanged expectations)

**Interfaces:**
- Consumes: `planLootPayouts`, `readForces`, `normalizeLoot`.
- Produces: `lootPlanFor(combat, defeated) -> [{ loot, gear, includeNpcGear }]` (pure over the combat's flags and combatants; the same value `payEncounterLoot` used to build inline; a missing combat gives the no-list plan for `defeated`).

- [ ] **Step 1: Write the failing tests:** `lootPlanFor` equals `planLootPayouts` of the same inputs for a no-list combat, an encounter-wide-list combat, and a combat with a defeated force, a force with a survivor and an allied force; a combat with no `getFlag` function does not throw; `payEncounterLoot` still makes the same `move` calls (existing tests).
- [ ] **Step 2: Run** `npx vitest run tests/force-loot.test.mjs tests/force-loot-victory.test.mjs tests/force-loot-model.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement** `lootPlanFor` and have `payEncounterLoot` call it (a pure refactor).
- [ ] **Step 4: Run** the three files and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 5: Commit** `refactor(#3275): lootPlanFor, one planner for the payout and the preview` (Refs #3275, stays open).

### Task 2: The preview counts per payout

**Files:**
- Modify: `scripts/scratch-rewards.mjs` (`wouldBePayout(plan) -> { items, coinText }`, `rewardsSkippedNote`, `skipScratchRewards`), `lang/en.json` (the new coins key)
- Test: `tests/scratch-rewards.test.mjs`, `tests/scratch-rewards-victory.test.mjs`, `tests/scratch-rewards-per-force.test.mjs` (create)

**Interfaces:**
- Consumes: Task 1's `lootPlanFor`, `lootPaysOnVictory` and `payoutFromLoot` (read its return shape first to derive the coin total).
- Produces: `wouldBePayout(plan) -> { items: number, coinText: string }` (the old two-argument `(defeatedHostiles, gmLoot)` form is replaced; update every caller and test); `rewardsSkippedNote({ sceneName, xp, items, coinText = "" })` using the existing key when `coinText` is empty and `PF2EDC.Dungeon.RewardsSkippedCoins` otherwise.

- [ ] **Step 1: Live check, read-only (ops-verifier, zz scratch scope).** Read a zz combat's `forces` flag and report the stored shape of one list, and confirm `forceIdOf` on a zz hostile combatant. Record in the test header.
- [ ] **Step 2: Write the failing tests:** a defeated force's list items plus its gear (when its `includeNpcGear` is on) are counted; a force with a survivor and an allied force add 0; an encounter-wide list plus a defeated listless hostile counts both; coin and non-lootable items are skipped; a `dungeonSlot` combat on a non-encounter scene reports 0 items; the note with coins reads "... {items} items and {coins}" and without coins is byte-identical to today's; `skipScratchRewards` builds the plan from the combat, still posts one note and still pays nothing, and a throwing planner is caught and logged; the existing no-list tests pass with the new signature.
- [ ] **Step 3: Run** the three files. Expected: FAIL.
- [ ] **Step 4: Implement** the new `wouldBePayout`, the note, the `skipScratchRewards` call (one `lootPlanFor` plus the `lootPaysOnVictory` gate), and the new lang key.
- [ ] **Step 5: Run** the three files, `tests/force-loot.test.mjs`, the cycle and export-pin guards and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `fix(#3275): scratch rewards preview honours per-force loot lists` (Refs #3275, stays open).

### Gate

World reload needed (Deployment impact). After merge the ops-verifier, in the zz scratch scope with `noRewards` set, ends a zz fight with one force whose list pays, one with a survivor and one allied force, and confirms the posted note's item count equals what the same fight would pay on a real scene (read from the combat flags, no payout is made), plus the coin text when coins are listed. The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3275, #2208, stay open".

## Self-review

- Spec coverage: the shared planner (Task 1), per-payout counting with `moveLootToParty`'s filters, XP unchanged, the `lootPaysOnVictory` mirror, the note wording and the try/catch (Task 2).
- The wording change is additive (a new lang key) so the no-coin note is unchanged.
- Types: `lootPlanFor`, `wouldBePayout(plan)` and `rewardsSkippedNote` are each defined in the task that changes them; the old `wouldBePayout` signature is replaced everywhere in Task 2.
