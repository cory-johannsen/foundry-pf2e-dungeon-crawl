# Standalone Encounter Loot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A victory on any non-dungeon-run combat pays the defeated hostiles' gear and coins to the party actor and posts the existing chat card.

**Architecture:** One gate in `resolveCombatInner` (`scripts/dungeon-combat.mjs`) widens from `encScene` to `encScene || !isDungeonRunCombat`. The existing `moveLootToParty` call, `PF2EDC.Encounter.LootToParty` card, `PF2EDC.Encounter.LootFailed` warning and cleanup branch are reused unchanged.

**Tech Stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-03-standalone-encounter-loot-design.md`

## Global Constraints

- Victory only; defeat and flee pay nothing.
- Only defeated hostiles (`defeatedHostileCombatants`) are paid; real spawn-time gear moves, no treasure re-roll.
- Dungeon-run combats (`combat.getFlag(MODULE_ID, "dungeonSlot") != null`) keep corpse-token behavior and do NOT pay the stash.
- No GM opt-out; no corpse tokens for standalone fights; the cleanup branch (`!isDungeonRunCombat || !hasLoot || encScene`) is unchanged, so NPCs are still deleted.
- A transfer failure warns and never breaks combat resolution.
- Patch bump `module.json` `version` above the highest on `origin/main` (never reuse). Architecture and deployment impact: none.

## Review Focus

- Dungeon-run victory with a flagged battle-map scene still pays once (not twice): `encScene || !isDungeonRunCombat` evaluated once (Task 1 test).
- Standalone victory where the NPCs carry nothing: no card, no warning (Task 1 test; `moved.items || moved.coins` guard already covers it).
- Standalone combat with no `game.actors.party`: `moveLootToParty` returns zero counts, no throw (existing `skips safely` test covers the helper; Task 1 asserts no warning).

---

### Task 1: Pay standalone-fight loot to the party stash

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (payout gate at the `// #1296: scene encounters pay their loot straight to the party.` block, ~line 1385; comment at the `isDungeonRunCombat` declaration, ~line 1332-1337)
- Test: `tests/dungeon-combat-encounter-scene.test.mjs`

**Interfaces:**
- Consumes: `moveLootToParty(defeatedCombatants, party)` (existing, unchanged); `resolveSlotCombat` test harness `setup(flagged)` / `run(outcome)` in the test file.
- Produces: nothing new; behavior change only.

- [x] **Step 1: Write failing tests.** In `tests/dungeon-combat-encounter-scene.test.mjs` add `describe("resolveCombat on a standalone encounter (#1309)")`. The harness's `combat.getFlag` always reports `dungeonSlot = 1`; for these tests call `setup(false)` then override `combat.getFlag = () => undefined` (not a dungeon run, unflagged scene). Tests:
  - `victory pays the party stash and posts the card`: after `run("victory")`, `party.createEmbeddedDocuments` called, `party.inventory.addCoins` called, `api.postChatCard` called with `{ content: "PF2EDC.Encounter.LootToParty|1|3 gp" }`, `Actor.createDocuments` not called (no corpse), `returnFromEncounterScene` not called.
  - `defeat pays nothing`: `run("defeat")` → `party.createEmbeddedDocuments` and `api.postChatCard` not called.
  - `a transfer failure warns and combat still resolves`: `party.createEmbeddedDocuments` throws → `ui.notifications.warn` called with `"PF2EDC.Encounter.LootFailed"`, and `combat.delete` still ran (`order` contains `"delete"`).
  - `a dungeon-run fight still makes corpses and does not pay the stash`: existing `setup(false)` default (dungeonSlot 1): `Actor.createDocuments` called, `party.createEmbeddedDocuments` not called (the existing "non-scene combat never touches…" test already asserts this; keep it unchanged and green).
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-encounter-scene.test.mjs` — Expected: the new victory and failure tests FAIL (no payout yet); defeat and dungeon-run tests pass.
- [x] **Step 3: Implement.** In `resolveCombatInner` change `if (encScene) {` at the #1296 payout block to `if (encScene || !isDungeonRunCombat) {`; update the `// #1296` comment to "scene encounters and standalone fights pay their loot straight to the party (#1309)"; update the #15 comment at the `isDungeonRunCombat` declaration to say standalone fights pay the stash instead of converting to corpses. Before editing, confirm `isDungeonRunCombat` is declared above this block (it is, ~line 1337).
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat-encounter-scene.test.mjs tests/dungeon-combat-npc-corpse.test.mjs` — Expected: all PASS. Then `npm test` — Expected: PASS.
- [ ] **Step 5: Bump** `module.json` version (patch; re-fetch `origin/main` first).
- [ ] **Step 6: Commit** `git add scripts/dungeon-combat.mjs tests/dungeon-combat-encounter-scene.test.mjs module.json && git commit -m "#1309: standalone encounter loot goes to the party stash"`, open the PR, automerge. Because the fix needs a live playtest of a Generate Encounter fight, merge with explicit `--subject/--body` (no closing keyword) and move #1309 to `verification`; comment on #1562 that its blocker merged.

## Self-review notes

Spec coverage: gate change, card/warning reuse, comment update, all four spec tests (victory, defeat/flee, dungeon-run, failure) plus existing #1296 tests kept. Flee is the `defeat`-style non-victory outcome path; the `outcome === "victory"` guard covers it.
