# A combat-independent expiry for NPC ability conditions (#2727)

Refs #2727, #2271, #911, #915, #1350, #2746. Date 2026-12-26.

## What exists today

- Timed conditions live in the combat flag `npcAbilityExpiry`. Each entry has a round or turn limit and a world-clock limit (`expiresAtWorldTime`); it is swept on every turn or round change and on `updateWorldTime` (`scripts/npc-condition-clock.mjs`, #1350).
- `applyConditionWithReactions` (`scripts/dungeon-combat.mjs`) applies the condition but ignores `durationSeconds`. `applyNpcAbilityDegree` records the duration, and it needs a combat to hold the flag. Outside combat the GM gets a whisper to remove the condition by hand.
- Two precedents already keep actor-scoped, world-clock state with no combat: `scripts/drain-decay.mjs` (the actor flag `drainDecay { nextDecayAt }`, swept on `updateWorldTime` over the actors) and `scripts/affliction-clock.mjs` (ongoing records with `expiresAt` on the actor's effects).

## Design

1. **A new actor flag `npcConditionExpiry`**, a list of `{ slug, itemId, expiresAtWorldTime, source }`. `itemId` is the created condition item, so the sweep removes that item and not another copy of the same condition.
2. **A new leaf `scripts/npc-condition-expiry.mjs`** with `recordConditionExpiry(actor, entry)`, `sweepConditionExpiry(actors, now)` and a registrar on `updateWorldTime`, modelled on `drain-decay.mjs`. The sweep covers the same actor set drain-decay uses, unlinked token actors included (their flag lives on the token delta). Plan Task 1 reads how that set is built.
3. **`applyConditionWithReactions` writes an entry when there is no combat** and the condition has a positive numeric `durationSeconds`. The call-through in the frozen `dungeon-combat.mjs` (#2388) is one line to the leaf. The GM whisper "remove by hand" goes away for this case.
4. **With a combat, nothing changes.** The combat flag keeps its round and turn limits and its two sweeps. A condition is in exactly one store, chosen at application time: the combat flag if a combat holds the actor, the actor flag if not.
5. **A combat that starts while an actor-flag entry is live** needs no migration: the entry is world-time only, so the clock sweep ends it on time. The turn markers (`untilNextTurn`, `actorNextTurnEnd`) cannot be expressed outside combat, so outside combat they are not recorded and the GM keeps today's whisper for those only.
6. **Reload:** the entry is an actor flag, so it survives; the sweep also runs once at `ready` to end anything that expired while the world was closed.
7. **How it ends:** the recorded condition item is deleted and the entry dropped. If the item is already gone (the GM removed it by hand) the entry is dropped with no error. A re-application of the same condition outside combat replaces the old entry, as the combat store's replace rule does.
8. **A GM whisper** "<condition> ends on <creature>" at expiry, so the table is not spammed.

## Left out

Moving existing combat-bound entries to the actor store, and round-based durations outside combat; neither is possible without a combat.

## Plan Task 1

Read `drain-decay.mjs`'s actor set and confirm the unlinked-token flag path; confirm `applyNpcAbilityCondition` returns the created item id.

## Tests (live-shaped)

An unlinked actor with the real Confused effect, outside any combat:

- a 60-second duration is recorded and the condition ends when the world clock reaches it;
- the entry survives a simulated reload;
- a hand-deleted condition leaves no error and no entry;
- a re-application replaces the entry;
- with a combat present the combat flag is used and the actor store is untouched;
- a turn-marker duration outside combat records nothing and whispers as before.

## Architecture impact

New leaf `scripts/npc-condition-expiry.mjs` imported by `scripts/dungeon-combat.mjs` and `scripts/module.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code under `scripts/`).
