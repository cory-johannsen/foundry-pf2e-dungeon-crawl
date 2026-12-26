# Instant Backup for player Gunslingers (#2734)

Refs #2734, #2290, #1876, #1386. Date 2026-12-26.

## Rules text

Instant Backup (Gunslinger level 4, reaction; pf2e 8.7.2): "Trigger: your attack with a firearm misfires. Even as your firearm misfires, you quickly draw a backup. Release the misfired weapon and Interact to draw a different weapon that requires the same number of hands or fewer."

## What exists today

`scripts/instant-backup.mjs` (#2290): `offerInstantBackup` already handles a character actor, picks the best backup (`chooseBackupWeapon`) and runs the reaction through `resolveReactions`, which already prompts a player-controlled reactor with the #1386 Use/Decline card. It is called only from `applyMisfire` (`scripts/combat-leaves.mjs`), and `applyMisfire` is called only by the module's own AI feat executors (Risky Reload, Final Shot, Scatter Blast, Smoke Curtain, Alchemical Shot). Nothing watches a player's own Strike rolls; the system does not automate misfire, and the jam flag has no player-side setter or reader. So a player Gunslinger's misfire never reaches the reaction. The missing piece is the trigger, not the prompt.

## Approaches

1. **A button on the player's firearm Strike card (chosen).** The player or GM clicks it when their feat or rule says the shot misfires.
2. Detect it from the roll (a failed firearm Strike after a misfire feat's card). pf2e's chat data does not link a Strike to the feat, so it would fire on ordinary failures. Rejected as unreliable.
3. Offer only when a firearm is already jammed. Nothing sets a player's jam flag, so it would never fire without the button anyway. Rejected.

## Design (owner approved 2026-12-26)

1. **A "Firearm misfired" button** is added in `renderChatMessageHTML` to a character's firearm Strike roll card, in a new leaf `scripts/player-misfire-button.mjs`, following the hazard-flood GM-card pattern (`data-pf2edc-*` button). It shows only when a module combat is running, the roller is a character with the reviewed Instant Backup feat, and the weapon is a firearm the character holds. The roller's owners and the GM see it.
2. **Clicking it declares the misfire**, since the player's feats define when. It calls the existing `applyMisfire` (the owner's pinned rule: the jam flag is set) and then `offerInstantBackup`. The reactor is a player, so the #1386 Use/Decline card goes to its owner; the swap, the reaction-spent mark and the card line are all existing code.
3. **Guards:** the button is one-shot per card (it disables after use, stored on the message flag), is refused when the reaction is already spent or the weapon is already jammed, and is a no-op when `misfireOutcome()` is unpinned.
4. **No second path:** no new swap routine, rule or reaction definition.

## Flagged for the owner

Only a Gunslinger with Instant Backup gets the button. A player's misfire without the feat is still handled by hand; modelling player misfires in general is a larger change nobody asked for.

## Left out

Automatic misfire detection for players, and jam clearing for players (an Interact is manual for them today).

## Plan Task 1

Confirm the attack-roll chat message shape for a character's Strike (the `pf2e.context` flag with the weapon and degree) and that `renderChatMessageHTML` buttons reach the owner's client.

## Tests (live-shaped)

An unlinked Gunslinger character with a firearm, a second weapon and the real feat item:

- the button appears on a firearm Strike card and not on a melee card, on another creature's card, or without the feat;
- clicking it jams the firearm and posts the Use/Decline card to the owner;
- Use swaps the weapons and spends the reaction;
- Decline leaves the weapon jammed and the reaction unspent;
- a second click does nothing;
- with no backup carried the button still jams the firearm but offers no reaction.

## Architecture impact

New leaf `scripts/player-misfire-button.mjs` imported by `scripts/module.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code under `scripts/`).
