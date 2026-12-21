# One combatant per troop (#3495)

Refs #3495, #3479, #3445, #2530. Date 2026-12-21.

## Problem

`createCombat` (`scripts/combat-leaves-2.mjs:113`) creates one Combatant per scene token from `combatantTokens` (`scripts/combat-leaves.mjs:172`), with no troop handling. pf2e's `EncounterPF2e.createCombatants` (pf2e.mjs ~28907) filters troop tokens out of the normal create, groups them by `flags.pf2e.troop.id` and creates ONE Combatant with `flags.pf2e.troop = id`. The module bypasses it, so a 4-segment troop gets four combatants: four initiatives and four turns per round. Confirmed live (ops-verifier, v0.134.460, Oprak Firestorm Battalion: initiatives 23, 25, 19, 17, four turns per round; the tokens carry `flags.pf2e.troop`, the combatants do not).

RAW (Troop Defenses and Troop Movement, NPC Core pg 231; pf2e `TroopDefenses` text): a troop is one creature, with one initiative and one set of actions.

## Approaches

- **A. pf2e's way, a token-less combatant** (`flags.pf2e.troop = id`, no `tokenId`). pf2e's `actor`/`token`/`tokens` getters (~27356) resolve through the flag and the combatant survives any segment deletion. Rejected: the module has about 190 `combatant.tokenId` reads (lookups such as `c.tokenId === token.id`) that would stop matching for troops.
- **B. One combatant on an anchor segment token that also carries `flags.pf2e.troop = id`. Chosen (owner approved 2026-12-21).** The `tokenId` lookups keep working. pf2e's `combatant.tokens` already returns every segment of the troop, so `troopTokens` and `segmentViews` (#2530) work unchanged. Another segment's `token.combatant` (~28701) finds the combatant through the flag. Weakness: Foundry deletes a combatant whose own token is deleted; handled by the re-anchor below.

## Design

1. **`scripts/troop-combatants.mjs` (new).**
   - `groupTroopTokens(tokens)`: pure. Non-troop tokens pass through unchanged and in order. For a troop (`token.flags.pf2e.troop?.id`), only the first token of each troop id (scene order, per scene and `linked` as pf2e keys it: `${id}_${linked || sceneId}`) is kept.
   - `troopFlagFor(token)`: `{ pf2e: { troop: id } }` or `{}`.
2. **`createCombat`.** Builds its combatant data from `groupTroopTokens(tokens)`; the anchor's data merges `flags.pf2e.troop = id` beside the existing `agentControlled` flag. Nothing else about `createCombat` changes.
3. **Other creators.** `scripts/npc-summon.mjs:91` goes through the same grouping when a summoned token is a troop segment (a second segment of a troop already in the combat adds no combatant). `scripts/hazard-turn.mjs:36` makes a hazard combatant: checked, no change.
4. **Re-anchor.** A `preDeleteToken` handler (registered in `module.mjs`): when the deleted token is a troop segment, is its combatant's `tokenId`, and another segment of that troop remains, the combatant's `tokenId` moves to the surviving segment first. The last segment leaving is pf2e's existing case (`_onDeleteOperation` ~28948 deletes the combatant). Runs on the active GM only. The plan MUST verify live that the re-anchor wins against Foundry's own token-delete cascade; if it does not, the plan falls back to re-creating the combatant on the surviving segment with its initiative, turn state and flags copied.
5. **Counts need no code change.** A troop is now one combatant, so XP, loot payouts (`planLootPayouts`), scratch rewards, defeat and victory checks and `combat.turns` count it once. The plan lists each reader of `combat.combatants` that counts and adds a one-troop and a mixed-encounter test for each (initiative order, turn order, defeat, victory, XP, loot).
6. **Existing combats.** A combat built before the fix keeps its four combatants. No sweep; end and restart that encounter. The next combat is built correctly.

## Tests (live-shaped)

- 4-segment Oprak Firestorm Battalion plus one goblin: two combatants; the troop combatant's `flags.pf2e.troop` is the troop id; `combatant.tokens` has four entries; `troopTokens` returns four.
- A non-troop encounter: unchanged combatant list.
- Anchor token deleted with segments remaining: the combatant survives on a surviving segment and keeps its initiative.
- All segments deleted: the combatant is removed (pf2e's path).
- Live shape: `flags.pf2e.troop` on a token is `{ id, linked? }` (object); on a combatant it is the id string. Both are checked against the live read in the plan.

## Not in scope

#3488, #3489, #3491 (troop offer filters and effect creators) and #3480 (condition reads over every segment) are separate; they get easier because a troop is now one combatant.

## Architecture impact

New `scripts/troop-combatants.mjs`, imported by `scripts/combat-leaves-2.mjs`, `scripts/npc-summon.mjs` and `scripts/module.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (Foundry module code under `scripts/`).
