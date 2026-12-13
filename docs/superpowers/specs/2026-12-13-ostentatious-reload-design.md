# Ostentatious Reload (#2277)

Refs #2277, stays open as the tracker. Left out of #1877 (`docs/superpowers/specs/2026-12-12-pistol-twirl-design.md`). Texts are from pf2e 8.7.2 (Gunslinger feats).

**Builds on:** #1390's firearm state and reload machinery (`scripts/firearm-state.mjs`: `GUNSLINGER_FEATS`, `wieldedWeapons`, `findReloadAmmo`; the Reload candidates in `scripts/dungeon-combat.mjs`), the easy-DC helper `easyDcForLevel` the #2251 plan adds, and the loot-prop actor pattern of `scripts/room-feature-tokens.mjs` (`buildRoomFeatureTokenActorData`) and `scripts/npc-ambush.mjs` (`buildWebFeatureActorData`).

## Problem

Ostentatious Reload (Gunslinger, level 4, 1 action; requirement: you're wielding two one-handed firearms): "Make a Performance check against an easy DC for your level as you spin your guns around and juggle ammunition to reload them. Critical success: you Interact to reload up to two firearms you are currently wielding. Success: you Interact to reload a single firearm. Failure: you drop one of the required firearms and a round of ammunition on the ground in your space. Critical failure: you drop both firearms and two rounds on the ground in your space." The module has no way to drop an item onto the battlefield, and the AI has no action to pick one back up.

## Approaches

1. **A dropped weapon becomes a loot token using the weapon's own image, with a pick-up Interact (chosen, owner's call).**
2. The system's own `dropped` carry state with no token. Leaves nothing on the map. Rejected by the owner.
3. A GM note only. The failure would cost nothing. Rejected.

## Design

1. **The entry.** A reviewed entry in `GUNSLINGER_FEATS`, text-pinned with `verifiedText`; a changed text disables it. The cost is read from `system.actions.value`. It needs two wielded one-handed firearms.
2. **The check.** A Performance check against an easy DC for the Gunslinger's level (the level DC table minus 2) through the module's skill-check path.
3. **Critical success.** The Gunslinger reloads up to two wielded firearms through the existing reload code, spending ammunition as a normal Reload does.
4. **Success.** One firearm is reloaded.
5. **Failure.** The Gunslinger drops one of the two required firearms and a round of ammunition. The module drops the firearm that is not empty-chambered, so the drop costs something.
6. **Critical failure.** Both firearms and two rounds are dropped.
7. **The drop is a loot token.** The dropped firearm and rounds leave the Gunslinger's inventory and move onto a new PF2e `loot` actor flagged as a dropped weapon, with a token in the Gunslinger's space using the weapon's own image. The weapon stops counting in the firearm state. The actor is built the way room-feature props are.
8. **Picking it up.** A new Interact candidate, "Pick up a dropped weapon" (1 action), offered when a dropped-weapon token is in or next to the Gunslinger's space and a hand is free. It returns the weapon and rounds to the inventory, re-wields the weapon, and removes the token and its actor. A player can do the same from the token.
9. **Left over.** A weapon never recovered stays on the map as ordinary loot when the encounter ends. The plan checks how the existing encounter-loot cleanup treats the token and does not let it leak into later rooms.
10. **Display.** The card names the check result, the firearm and rounds dropped and where the token landed.

## Owner-review points

Which firearm drops on a failure (the one with a round chambered) is this spec's call. The token's cleanup is checked at plan time.

## Testing

Offered only with two wielded one-handed firearms. The check uses the easy DC: a critical success reloads up to two, a success one; a failure drops one firearm and a round onto a loot token in the Gunslinger's space with the weapon's image; a critical failure drops both and two rounds. The dropped weapon stops counting as wielded. Pick-up returns and re-wields it and removes the token. A changed text disables the entry. Fixtures carry the live shape of firearm items, ammunition, loot actors and tokens as well as the compendium shape.

## Architecture impact

None expected: edits to existing files; the plan adds one small module if the drop and pick-up code does not fit an existing one.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
