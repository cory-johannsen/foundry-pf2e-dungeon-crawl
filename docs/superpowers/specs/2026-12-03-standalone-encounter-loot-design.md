# Standalone Encounter Loot Goes to the Party Stash

**Issue:** #1309 — no loot awarded after the Toll Gang fight; put it in the party stash.

**Builds on:** #1296 (`moveLootToParty`, which pays defeated hostiles' gear and coins to the party actor for flagged battle-map scenes), #172 and #15 (corpse conversion is for real dungeon runs only).

**Status:** Approved by the owner on 2026-12-03 (design reviewed in the foreground session; short design, small change).

## Summary

A fight on a hand-made scene (a standalone Generate Encounter) ends in a plain delete of the defeated NPCs, so their spawn-time gear and coins are lost. The 2026-12-01 Toll Gang loss was fixed by hand; the code gap remains. This change pays the loot to the party stash for every combat that is not a dungeon run.

## Intent and why

The party wins a fight and should get what the defeated NPCs carried. The owner wants it automatic.

## Goals, non-goals, anti-goals

- **Goal:** every victory on a non-dungeon-run combat pays defeated hostiles' gear and coins to the party actor and posts the existing chat card.
- **Non-goals:** GM-specified drops (filed as #1562, blocked on this); corpse tokens for standalone fights.
- **Anti-goals:** re-rolling treasure (the NPCs' real spawn-time gear is what moves); paying on a flee or a wipe; any change to dungeon-run corpse behavior.

## Findings

`resolveCombatInner` in `scripts/dungeon-combat.mjs` has three paths: a dungeon run converts defeated hostiles to lootable corpse tokens; a flagged battle-map scene (`encScene`) calls `moveLootToParty` (#1296); anything else falls into the cleanup branch (`!isDungeonRunCombat || !hasLoot || encScene`) and is deleted. #15 deliberately gave standalone fights no corpses because nothing sweeps them up.

## Approaches

- **Extend the #1296 payout to every non-dungeon-run combat (chosen).** One condition changes; reuses the card, the warning and the tests.
- **Make corpse tokens for standalone fights.** Ruled out by #15: no cleanup trigger exists, so corpses would accumulate.
- **New mechanism.** Unneeded; `moveLootToParty` already does the work.

## Design

- The payout block inside `if (outcome === "victory")` runs when `encScene || !isDungeonRunCombat` instead of `encScene` alone. The existing cleanup branch is unchanged, so the NPCs are still deleted afterwards.
- Only defeated hostiles are paid (`defeatedHostileCombatants`), and only on a victory, as today.
- The existing chat card (`PF2EDC.Encounter.LootToParty`) and failure warning (`PF2EDC.Encounter.LootFailed`) are reused. A failed transfer warns and does not break combat resolution.
- The comment at the `isDungeonRunCombat` declaration is updated to say standalone fights pay the stash.
- No GM opt-out; the payout is always automatic (owner's decision).

## Testing

- Victory on a non-dungeon, non-battle-map scene credits the party actor with the defeated NPCs' items and coins and posts the card.
- A defeat or flee on that scene pays nothing.
- A dungeon-run fight still makes corpse tokens and does not pay the stash.
- A transfer failure warns and combat still resolves.
- The existing #1296 battle-map tests still pass.

## Architecture impact

None.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

Exact test placement and whether the payout condition is factored into a small helper.
