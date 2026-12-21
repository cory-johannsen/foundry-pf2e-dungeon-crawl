# Scratch rewards preview honours per-force loot lists (#3275)

Refs #3275 and #2208, which stay open as trackers. Builds on #3076 (scratch rewards) and `docs/superpowers/specs/2026-12-19-per-force-loot-design.md`. On the #1574 list.

## Defect

`wouldBePayout(defeatedHostiles, gmLoot)` (`scripts/scratch-rewards.mjs`) reads only the encounter-wide
`loot` flag. The real payout, `payEncounterLoot` (`scripts/force-loot.mjs`), plans one payout per paying
list through `planLootPayouts`: the encounter-wide list pays on any victory; a force's own list pays only
when every hostile member of that force is defeated (an allied force pays nothing); and a force that
owns a list pays its members' gear only through its own checkbox. The preview ignores that, so a scratch
fight with per-force lists reports the wrong item count.

## Design

1. **One planner for both.** `force-loot.mjs` gains a pure `lootPlanFor(combat, defeated)`, called by
   `payEncounterLoot` and by the preview, so the two cannot drift. `wouldBePayout` takes the plan and
   counts, per payout, the gear items when `includeNpcGear` plus `payoutFromLoot(loot).itemDataList.length`,
   with the same filters as `moveLootToParty` (coins and non-lootable items skipped).
2. **`skipScratchRewards`** builds the plan from the live combat (`combat.getFlag("loot")`,
   `readForces`, `combat.combatants`) and passes it in; it stays inside its try/catch, so a failure still
   pays nothing.
3. **XP and loot.** XP is unaffected by lists: `totalCombatXp` of all defeated hostiles against the party
   level, as today. A fight with no lists and no NPC gear reports the XP and 0 items; a force whose list
   does not pay (a survivor, or allied) contributes 0, as it would in play.
4. **Dungeon-room combat.** The real code skips the lists for a dungeon-room fight (`lootPaysOnVictory`:
   defeated hostiles become lootable corpses). A scratch scene cannot be a dungeon run, but a combat
   flagged `dungeonSlot` could be started on one, so the preview mirrors the gate and reports 0 items.
5. **Wording.** The note keeps "{xp} XP and {items} items" and, when there is a coin total, adds it
   ("... {items} items and {coins}"), because the real chat card reports coins; a small `lang/en.json`
   change flagged as the specifier's call. Leaving the wording alone leaves only the items count changed.
6. **Not changed.** Per-NPC lists, flee or wipe payouts, and anything that actually pays on a scratch scene.

## Approaches

1. Re-implement the force rules inside the preview. Rejected: it drifts from the payout.
2. Run the real payout against a dry-run party. Rejected: `moveLootToParty` writes.
3. Share the planner. **Chosen.**

## Live data shape

A force's list is `forces.<id>.loot`, a normalized `{ items: [{source, quantity}], coins, includeNpcGear }`
object in the Combat's `forces` flag; a combatant's force comes from `forceIdOf`. Tests give a combat
flag in that shape, real combatants for the plan (a defeated force, one with a survivor, an allied
force), a `dungeonSlot` combat, and the existing `tests/scratch-rewards.test.mjs` cases so the no-list
result is unchanged.

## Left to the builder

The coin text's formatting helper; where `lootPlanFor` reads the `forces` table from.

## Architecture impact

None (edits within `scratch-rewards.mjs` and `force-loot.mjs`).

## Deployment impact

World reload; no containers or hosts.
