# Combat end deletes only actors the module created, and advances only its own room (#4194)

Refs #4194, #4177, #4184, #4145, #1650. Stays open as the tracker. Owner-approved design (2026-12-29): the report is a defect.

## Problem

- `resolveCombatInner` (`scripts/combat-base-reactions.mjs` ~149-294) treats every combatant whose actor is not in the Party as an "NPC" (minions and hazards excluded). At combat end it deletes their tokens and then `Actor.deleteDocuments(allNpcActorIds)`. Nothing checks that the module created the actor.
- `sweepLooseNpcActors` (`scripts/dungeon-scene.mjs` ~1723) applies the same test to every token on the scene (Abandon and run completion).
- `onCombatAutoResolved` (`scripts/module.mjs` ~1511) calls `resolveCurrentRoom` for any combat flagged `dungeonSlot`, which advances the run's current room by run state, not the combat's own slot.

A real world NPC (a recurring ally) or a `character` added to a module combat is deleted at combat end. An unlinked token's `actor.id` is the base world actor, so the base actor goes even if it has other tokens elsewhere. The ops-verifier saw this with a scratch PC.

## Existing marker

Every actor the module spawns goes through `withActorFolder` (`scripts/module-actor-folder.mjs`, #1650): it lands in the module's actor folder. `shouldSweepActor` already treats a `character` and a party member as never swept.

## Design

1. **Combat-end deletion.** An actor is deleted only if it is in the module actor folder and is not of type `character` (the `shouldSweepActor` test). Every other non-party combatant still has its token removed but its actor is kept. Defeated hostiles keep the loot conversion (spawned monsters pass the test); a spawned player ally (a summon) is in the folder, so it is deleted as today.
2. **`sweepLooseNpcActors`** gets the same filter, so Abandon and completion never delete a real actor. It returns the number deleted and the number kept.
3. **Run advance.** `onCombatAutoResolved` advances the run only when the combat's `dungeonSlot` equals the run's current room id. A combat on the scene that belongs to another room (a scratch combat on a real run scene) does not mark the room resolved, award trap XP, advance the clock or rest the party. The completion heal stays party-only and fires only on a real completion.
4. **Not changed.** Party members stay protected; loot corpses, minions, hazards and PF2e's own encounter cleanup behave as today.
5. **Flagged.** A GM who deliberately moves a hand-made NPC into the module folder loses it at combat end, as today. The scratch harness's tests may have relied on combat-end deleting their creatures; the plan checks that their spawns go through `withActorFolder` and updates any that do not.
6. **Left out.** A per-run actor id (it would need migration); `generateEncounter`'s combats (#4145, closed).

## Tests

A world NPC outside the folder is kept and its token removed; a `character` is kept; a folder actor is deleted; a mixed combat deletes only the folder actors; the sweep keeps non-folder actors; a mismatched `dungeonSlot` does not advance the run and a matching one does. Fixtures use the live shape (`actor.folder`, an unlinked token whose `actor.id` is the base actor).

## Approaches considered

(a) The existing module-folder test (chosen: no migration, one definition of module-owned). (b) A per-run spawned flag or actor list (rejected: needs migration for existing runs). (c) Leave as intended (rejected: real data loss).

## Architecture impact

None expected (the folder test lives in `module-actor-folder.mjs`).

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
