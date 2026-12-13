# Instant Backup (#2290)

Refs #2290, stays open as the tracker. Left out of #1880 (`docs/superpowers/specs/2026-12-12-gunslinger-triggered-feats-design.md`). Text is from pf2e 8.7.2 (Gunslinger feats).

**Builds on:** #1876's owner-pinned misfire rule (`MISFIRE_RULE`, `misfireOutcome`, `JAMMED_FLAG`, `isJammed` in `scripts/firearm-state.mjs`), the reaction framework (`scripts/npc-reactions.mjs`, #1386's Use/Decline card) and the per-feat-item flag from #1872.

## Problem

Instant Backup (Gunslinger, level 4, reaction): "Trigger: your attack with a firearm misfires. Even as your firearm misfires, you quickly draw a backup. Release the misfired weapon and Interact to draw a different weapon that requires the same number of hands or fewer." The owner's misfire rule jams the firearm and makes the attack a critical failure; the reaction swaps away from the jammed weapon. The module has no misfire trigger and no entry for it.

## Approaches

1. **A new misfire trigger and a weapon-swap reaction (chosen).**
2. Fold the swap into the misfire handling for every Gunslinger. Ignores that the feat is a reaction the Gunslinger must have and spend. Rejected.

## Design

1. **The entry.** A reviewed reaction pinned by name and description hash; a changed text disables it. A class feat, so the registry lookup uses the per-feat-item flag. The hybrid decision applies: the AI decides, a player Gunslinger gets the Use/Decline card.
2. **The trigger.** A new misfire trigger on the reaction framework, fired when `misfireOutcome` is applied to a Gunslinger's firearm attack, as the Strike executor already does for the jam. The misfire is not prevented: the weapon still jams and the attack is still a critical failure.
3. **The reaction.** The Gunslinger releases the jammed firearm (no longer wielded, still jammed) and draws a different weapon needing the same number of hands or fewer from its carried inventory, through the module's existing weapon-swap step. The drawn weapon is the best available: a loaded firearm or crossbow first, then the best melee weapon by damage. A weapon needing more hands than the released one is not offered.
4. **The released weapon.** It is not dropped on the map. It stays in the inventory with its jam flag, so an Interact clears it later, as #1876 allows.
5. **When the AI uses it.** Whenever a misfire jams a firearm, the reaction is free and a usable backup exists; with no eligible backup it is not offered.
6. **Display.** The card names the misfire, the weapon released and the weapon drawn.

## Owner-review points

The backup choice rule in point 3 is this spec's call. The plan confirms the module's weapon-swap step exists as a single call.

## Testing

Offered when a Gunslinger's firearm attack misfires and a backup needing no more hands is carried; not offered with none, with the reaction spent, or for a non-firearm attack. The jammed firearm stays jammed and in the inventory; the drawn weapon becomes wielded; a backup needing more hands is refused. A changed text disables the entry. Fixtures carry the live shape of items, hands and the jam flag as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
