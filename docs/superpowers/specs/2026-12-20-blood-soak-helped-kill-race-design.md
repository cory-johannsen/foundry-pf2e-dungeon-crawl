# Blood Soak not offered on the first run after a world reload (#2302)

Refs #2302, #2088, #982, #1699. Builds on `scripts/corpses.mjs` (`writeCorpseRecord`), `scripts/npc-own-event.mjs` (`beginOwnDamage`, `applyTrackedDamage`, `recordDamager`) and `autoDefeatZeroHpNpcs` in `scripts/dungeon-combat.mjs`.

## Problem

In the ops-verifier's first run after a world reload, `helpedKillBy` on the corpse record was empty and Blood Soak was not offered. A second identical run credited the Redcap and offered it. Cosmetic: the Blood Soak use line reads "devours part of the corpse".

## Root cause (found in the code)

The corpse record's `helpedKillBy` comes from the combat's `damagers` flag (`corpses.mjs:104`). That flag is written by `recordDamager` in the `finally` of `applyTrackedDamage`, after the damage call returns. When pf2e's own `applyDamage` takes the target to 0 HP, the system defeats it inside that call; the `updateActor` hook then runs `autoDefeatZeroHpNpcs`, which writes the corpse record (`dungeon-combat.mjs` ~2417) before `recordDamager` has run. The record is written once and never overwritten, so the killing blow's attacker is missing and Blood Soak finds no corpse the redcap "helped kill".

The corpse table's own review note already names this limit ("a system-applied defeat [is] not recorded"). The second run worked because the module's own defeat step ran after the record, or because earlier damage was already in the flag. A reload-specific cache is not the cause: the flag read is a plain `getFlag`; reload only changes which defeat path wins the race.

## Design

1. **Pending record in memory.** `beginOwnDamage` (where the damage source is noted) also notes `{ combatId, targetCombatantId -> attackerCombatantId }` in a small in-memory map, so the attacker is on record before the damage call. `writeCorpseRecord` merges that map's ids for the combatant with the flag list. No extra DB writes.
2. **Settle.** After the damage call, an attacker whose damage was 0 (`t.damaged === 0`) or aborted is removed from the pending map, so a Strike that did nothing never counts as "helped kill". `recordDamager` still persists the flag as today. An entry clears once the flag holds it, on abort, and when the combat ends.
3. **Cosmetic.** The corpse-feeding chat line (`dungeon-combat.mjs` ~13134) says "devours part of the corpse" for every corpse ability; it becomes `<name> uses <ability> on the <corpse> corpse`. The `DEVOURS_RE` text strip in `npc-self-parse.mjs` is unchanged.
4. **The named limit shrinks, not vanishes.** Persistent ticks and player-rolled damage are still not tracked. The corpse table's Blood Soak note is updated to say a system-applied defeat now counts for tracked damage.

## Left out

Persistent damage and player-rolled damage; tracking across a combat that is not a module combat.

## Owner-review points

None that change the build.

## Testing

Live shapes (a Foundry-like combat flag and combatants). A killing blow that defeats the target inside the damage call (the system-defeat path) records the attacker in `helpedKillBy`; a Strike that deals 0 damage does not; an aborted damage call does not; the module-driven defeat path is unchanged; first-run and second-run give the same result. The corpse-feeding line names the ability.

## Architecture impact

None.

## Deployment impact

`scripts/` change: a world reload after the update.
