# Loot to Stash Button on Corpse Loot Sheets

**Issue:** #1067 — clicking a loot corpse should open an auto-loot dialog into the party shared inventory.

**Builds on:** #172 (defeated hostiles become loot actors), #1296 and #1309 (`moveLootToParty` and the "Loot added to the party inventory" chat card), #902 (emptied corpses are cleaned up), #982 (the corpse record on the token), #109 (GM relay for player actions).

**Status:** Approved by the owner on 2026-12-03 (small change; short design). The owner chose approach A (a button on the native loot sheet) and asked that per-item taking stay.

## Summary

To collect a dungeon-run corpse's loot a player opens its native loot sheet and takes each stack by hand. This adds a **Loot to Stash** button to a corpse's loot sheet that moves everything to the party stash in one action. The native sheet, and with it taking items one at a time, is unchanged.

Since #1296 and #1309, fights on battle-map and other non-dungeon scenes pay straight into the party stash and leave no corpses, so this only concerns corpses from dungeon-run fights.

## Intent and why

Players want to loot a corpse in one action without losing the option to pick items individually, for example to leave something for another character.

## Goals, non-goals, anti-goals

- **Goals:** a one-press transfer of a corpse's items and coins to the party actor; per-item taking unchanged; works for players who do not own the party actor.
- **Non-goals:** intercepting the token's click or double-click; a custom per-item selection dialog; a token HUD button; changes to loot conversion (#172) or to the corpse-abilities records.
- **Anti-goals:** changing what the native loot sheet does today; removing a corpse a living creature could still use (that remains #902's rule).

## Approaches

- **A. A button on the native loot sheet (chosen).** Keeps the native one-at-a-time flow and does not change click behavior.
- **B. A dialog on double-click.** Matches the ticket's wording but overrides Foundry's default double-click and adds a step for the GM.
- **C. Both.** Most convenient, but two surfaces for one action.

## Design

1. **Button.** In the render hook for a PF2e loot sheet, add a **Loot to Stash** button when the sheet's actor is a defeated-hostile corpse, identified by the corpse record on one of its tokens (`readCorpseRecord`). Chests and treasure props (#611) and dead party characters get none.
2. **Action.** The press calls `moveLootToParty` for that corpse's combatant data (its lootable items and coin totals) onto `game.actors.party`, then empties the corpse (removes the moved items, zeroes the coins). #902's cleanup removes the emptied corpse unless a living creature could still use it. The existing chat card (`PF2EDC.Encounter.LootToParty`) is posted, and a confirmation notification is shown. The corpse record on the token is not touched.
3. **Per-item taking** is unchanged: the native sheet and PF2e's own loot flow stay as they are, and a partly looted corpse moves only what remains.
4. **Permissions.** The transfer runs through the GM client (#109), so a player who does not own the party actor can use it. Only the active GM performs the writes, so it happens once.
5. **Empty corpse.** The button is hidden or disabled when the corpse holds no items and no coins.
6. **Errors.** A failed transfer shows the existing `PF2EDC.Encounter.LootFailed` warning and leaves the corpse intact. Two presses at once: the second finds the corpse empty and does nothing. A missing party actor skips safely, as `moveLootToParty` already does.

## Testing

- The button appears on a defeated-hostile corpse sheet and not on a chest, a treasure prop or a character sheet.
- Pressing it moves all items and coins onto the party actor, posts the card, and empties the corpse.
- A partly looted corpse moves only what remains.
- A second concurrent press is a no-op.
- A press by a non-owner of the party actor is relayed through the GM client.
- A failed transfer warns and leaves the corpse intact.
- Taking items one at a time through the native sheet still works.

## Architecture impact

None expected. If the work adds a new `scripts/` file or import edge, run the `update-architecture-docs` skill in the same PR.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

The loot-sheet render hook name for the installed PF2e version; the exact GM relay mechanism and how the removal of moved items is done; button placement and styling; the localization strings.
