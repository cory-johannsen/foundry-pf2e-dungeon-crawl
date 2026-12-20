# Scratch Scenes Never Award XP or Loot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A scene carrying `flags.pf2e-dungeon-crawl.noRewards: true` pays no XP, loot or level-up flag on a victory and posts one note with the would-be totals; `module.api.startCombat` can set the flag and refuses real-play scenes.

**Architecture:** A new module `scripts/scratch-rewards.mjs` holds the pure pieces: reading the flag, the would-be totals, the setter with its refusal rule and the chat note. The one victory block in `resolveCombatInner` (`scripts/dungeon-combat.mjs` ~2155-2220) gets a single guard that calls it (call site only, #2388). `startCombatEntry` (`scripts/start-combat-entry.mjs`) applies `opts.noRewards` before delegating.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-scratch-scene-no-rewards-design.md` (#3076; ops cleanup of the two incidents is #3080, not this plan)

## Global Constraints

- Flag: `scene.flags["pf2e-dungeon-crawl"].noRewards === true`, read from the combat's own scene (`combat.scene`) only. The module never sets it by itself; only `startCombat`'s `opts.noRewards` (GM call) or `scene.setFlag` by hand.
- When set, a victory skips `api.grantPartyXp` (XP write, `readyToLevelUp` flag, XP and level-up cards) and `moveLootToParty` (items, coins, loot card) and everything inside them, and posts exactly one chat note: `Rewards skipped (scratch scene "<scene name>"): <N> XP and <M> items would have been awarded.` N is the `totalCombatXp` result; M is the lootable item count the payout would have created (coins are not counted in M). The rest of the victory path (corpse conversion, cleanup, return from the encounter scene) runs unchanged. A flee or wipe is unchanged.
- The setter refuses a scene with a real-play marker: a scene flag `encounterScene`, or any dungeon-run scene flag (Task 1 Step 1 lists the exact keys the module sets on scenes; `dungeonSlot`, `dungeonRoomBuilt` are known). `markNoRewards` THROWS a clear Error and sets nothing, and `api.startCombat`/`startCombatEntry` with `opts.noRewards === true` on such a scene propagates the throw BEFORE any combat is created (no combat, nothing flagged). **Dispatcher decision (supersedes the earlier warn-and-start design):** a caller that asked for `noRewards` and silently gets a combat that pays out is exactly the incident. Dungeon runs are not a scene flag: they are the `dungeonRuns[sceneId]` world setting plus tiles `dungeonRoomBuilt` and tokens `dungeonSlot` (read from the code in Task 1 Step 1), so `isRealPlayScene` checks those.
- Without `opts.noRewards` `startCombat` behaves exactly as today (the #3040 tests pass unchanged).
- String in `lang/en.json` (`PF2EDC.Dungeon.RewardsSkipped`; the refusal is a thrown Error, no lang key). No `module.json` version edits; targeted tests only.

## Live data shape (per field)

| Field | Live shape | Plain-object shape | How checked |
|---|---|---|---|
| scene flags | `scene.flags["pf2e-dungeon-crawl"]` a plain object; `scene.getFlag(MODULE_ID, key)` returns `undefined` when unset | same | Task 1 Step 1 reads one scratch scene read-only (REST query) and pastes it on #3076 |
| combat scene | `combat.scene` a Scene document (null for a combat on no scene) | `{ id, name, flags, getFlag }` | `resolveCombatInner` line `const scene = combat.scene` |
| party members | `game.actors.party.members`, characters with `system.details.xp.value` | n/a | `grantPartyXp` (`scripts/foundry-api.mjs` 756) |
| defeated hostiles | `defeatedHostileCombatants` (combatants with `actor.toObject().items`, `actor.inventory.coins`) | n/a | `resolveCombatInner` ~2160 |

## Review Focus

- A flagged scene that is a duplicate of a real scene copies the flag: the note names the scene so the GM sees why nothing was paid. Task 2.
- An unflagged scene pays exactly as today, including #1562, #2208 and #1309 lists. Task 2.
- `opts.noRewards` on an `encounterScene` or dungeon-run scene throws before any combat is created. Task 3.
- A combat with no scene (`combat.scene` null) does not throw and pays as today. Task 2.
- The would-be totals equal what an unflagged run pays for the same fixture. Task 2.

---

### Task 1: The pure module

**Files:**
- Create: `scripts/scratch-rewards.mjs`
- Test: `tests/scratch-rewards.test.mjs` (create)

**Interfaces:**
- Produces: `NO_REWARDS_FLAG = "noRewards"`; `noRewardsScene(scene): boolean` (true only for `getFlag(MODULE_ID, "noRewards") === true` or `flags[MODULE_ID].noRewards === true`; never throws on null); `isRealPlayScene(scene): boolean` (true when any key in `REAL_PLAY_SCENE_FLAGS` is set); `async markNoRewards(scene): Promise<true>` (throws for a real-play scene, else `scene.setFlag(MODULE_ID, "noRewards", true)` and true); `wouldBePayout(defeatedHostiles, party, gmLoot): { items: number }` (the lootable item count from the same filters the payout uses: `LOOTABLE_ITEM_TYPES`, coin items excluded, plus `payoutFromLoot(gmLoot).itemDataList.length`); `rewardsSkippedNote({ sceneName, xp, items }): string` (the exact text above).

- [x] **Step 1 (read-only live gate):** run a read-only REST query for one scratch scene's `flags["pf2e-dungeon-crawl"]` and `grep -rn "scene.*setFlag(MODULE_ID" scripts` to list every key the module sets on scenes; `REAL_PLAY_SCENE_FLAGS` is that list restricted to encounter and dungeon-run markers (`encounterScene`, `dungeonSlot`, `dungeonRoomBuilt`, plus whatever the grep adds). Paste the shape and list on #3076. _Done from the code: scene flag `encounterScene` only; dungeon runs = `dungeonRuns` setting, tiles `dungeonRoomBuilt`, tokens `dungeonSlot`. No REST read (the live shape check is the ops-verifier's)._
- [x] **Step 2: Write the failing tests:** each function over plain objects and a scene-like with `getFlag`; `noRewardsScene` false for `"true"` string, 1 and unset; `markNoRewards` sets on a plain scene and throws (no `setFlag`) for each marker; `wouldBePayout` counts lootable items across two defeated actors, ignores coin items, adds the GM list's items; the note text is exact and names the scene.
- [x] **Step 3: Run to verify failure:** `npx vitest run tests/scratch-rewards.test.mjs`. **Step 4: Implement. Step 5: Run, PASS. Commit** `feat(#3076): scratch-scene reward gate helpers`.

### Task 2: The gate in the victory block

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (the `if (outcome === "victory")` block ~2155: wrap XP and loot in one guard)
- Modify: `lang/en.json`
- Test: `tests/scratch-rewards-victory.test.mjs` (create); regression: the existing payout tests (`grep -ln "LootToParty\|grantPartyXp" tests`), `tests/loot-to-stash.test.mjs`

**Interfaces:**
- Consumes: Task 1 functions. `api.postChatCard({ content })` posts the note (same call the loot card uses).

- [x] **Step 1: Write the failing tests** driving the real victory path (the style of the existing `LootToParty` tests) with a stub `api` (`grantPartyXp` spy, `postChatCard` spy), a stub party and `moveLootToParty` spy: flagged scene: `grantPartyXp` not called, `moveLootToParty` not called, no `readyToLevelUp` write, `postChatCard` called once with the note carrying the `totalCombatXp` value and item count an unflagged run of the same fixture pays; unflagged scene: both called as today; a flee and a wipe unchanged on a flagged scene; `combat.scene` null pays as today; the dungeon-run path (`isDungeonRunCombat`) on a flagged scene also pays nothing. Must fail before the change.
- [x] **Step 2: Run to verify failure. Step 3: Implement** one guard: compute `const scratch = noRewardsScene(combat.scene)`; when true post the note instead of the two payouts, else the existing code unchanged (diff limited to the guard and the import: as built, the guard is the victory condition itself, `if (outcome === "victory" && !(await skipScratchRewards(...)))`, so no block is re-indented; +2 lines, pinned by a test).
- [x] **Step 4: Run** the new file, the existing payout tests, `tests/combat-module-cycles.test.mjs tests/dungeon-combat-reexports.test.mjs`, PASS. **Commit** `feat(#3076): a noRewards scene pays no XP or loot`.

### Task 3: `startCombat` sets the flag

**Files:**
- Modify: `scripts/start-combat-entry.mjs`
- Test: `tests/start-combat-entry.test.mjs` (extend)

**Interfaces:**
- `startCombatEntry(scene, flagKey, flagValue, opts, deps)`: when `opts.noRewards === true`, awaits `markNoRewards(resolved)` before `startCombat` and strips `noRewards` from the options it forwards; a refused mark throws and no combat is started. Without the option the call is byte-for-byte today's.

- [x] **Step 1: Write the failing tests** (extend the file, keep the existing four): `noRewards: true` on a plain scene calls `setFlag` once before `startCombat` and forwards options without `noRewards`; on an `encounterScene` and on a dungeon-run scene the call rejects, no `setFlag`, `startCombat` NOT called; `noRewards: false` or absent sets nothing and forwards the options unchanged (`toHaveBeenCalledWith(scene, k, v, opts)` with the same object content).
- [x] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run** the file, PASS. **Commit** `feat(#3076): startCombat opts.noRewards flags a scratch scene`.

### Task 4: Gate and PR

- [ ] **Step 1:** Run the new and touched files plus the existing payout tests through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` with the ~31 whole-`scripts/` scan guards; green. No new import edge beyond `scratch-rewards.mjs`: run `update-architecture-docs` for the one new module.
- [ ] **Step 2:** PR `Refs #3076, stays open` (no closing keyword; #3080 is the separate ops cleanup), automerge with explicit `--subject/--body`; ticket to `in review`, then `verification`. Deployment impact: `scripts/` and `lang/`; a world reload after the update. The ops-verifier checks live in the zz scratch scope only: `module.api.startCombat` with `noRewards: true`, a victory, and the Party's XP and stash unchanged with one note posted; this is the check that must never run on an unflagged scene.

## Self-review

Spec design 1 Tasks 1, 3; 2 Tasks 1, 2; 3 Task 3; 4 not this plan (#3080); 5 left out. Testing paragraph: each listed case is in Task 2 or 3.

## Review notes

- Spec design 3 says the setter "refuses a scene": the dispatcher decided the refusal THROWS (no warn-and-start); `startCombat` propagates it before creating any combat.
- The flag is the whole safety (spec): a verifier who forgets `opts.noRewards` still pays the real Party. The stricter option (refuse any unflagged scene) is left for the owner.
- #2208's `payEncounterLoot` replaces the payout call inside the guarded branch; the gate sits above it, so the two plans do not conflict. `wouldBePayout` counts the encounter-wide list only until #2208 merges; if it has merged first, extend it to the per-force lists through that plan's `planLootPayouts`.
