# Hazard parts: a token HUD control for `hazardPartDisabled` (#3689)

Refs #3689, #3451, #3581, #3688. Date 2026-12-25.

## What exists today

- `isPartLive` (`scripts/hazard-parts.mjs`) treats a part as lost when its token's `hazardPartDisabled` flag is set (and, for most rows, at 0 HP). Only a README macro sets it.
- The pack's Disable text for the Mannequins is Thievery (master) to jam one, or Religion (expert) twice to exorcise one; for the Swarm Trap, Thievery DC 32 per decoration or Dispel Magic. Disabling is a skill-check outcome the GM judges and the flag records it: the control must not roll anything.
- `renderTokenHUD` handlers in `scripts/module.mjs` add GM-only buttons (Chariot Rebuild, Regurgitate and others) by appending to the HUD's right column (`handleChariotRebuildHud`, `scripts/combat-leaves-2.mjs`): the established pattern. There is no hazard sheet injection pattern.

## Design (owner approved 2026-12-25): a GM-only token HUD toggle

1. **A new leaf `scripts/hazard-part-hud.mjs`** exports `handlePartDisableHud(app, element)`, registered once in `module.mjs` beside the other `renderTokenHUD` lines.
2. **When it shows:** for a GM, on a token whose actor's reviewed routine row has `parts` (found through `routineFor`, the read `hazard-turn` uses). It does not require the whole set to bind, so a GM can mark a part before the encounter. Nothing shows for any other token or for a player.
3. **The button and its state.** A `control-icon` button in the right column. Enabled part: a "disable" icon and the title "Mark <part name> disabled (it costs the haunt 3 actions)", the name from the row's `parts.name` and the 3 from `ACTIONS_PER_PART`. Disabled part: the button carries the `active` class and the title "<part name> is disabled: click to re-enable". The state is always read from the token's flag.
4. **A click** sets the token flag `hazardPartDisabled` to true, or removes it on re-enable, and whispers one GM line ("Mannequin 2 disabled: 2 of 3 parts still act (6 actions)"; counts from `liveParts` over the bound parts, omitted when the set does not bind). It rolls nothing.
5. **Token-level visibility beyond the HUD.** A disabled part also gets a core status marker on the token (Foundry's built-in inactive-style status icon through the token's `toggleActiveEffect`). The plan's first task checks that this works on an unlinked hazard token in Foundry 14; if it does not, the HUD button and the whisper are the whole control.
6. **README:** the macro paragraph becomes "use the token HUD button", the macro kept as a fallback line.
7. **Left out:** a hazard sheet control (no pattern in the module) and any automation of the disable checks themselves.

## Tests (live-shaped)

A token document with `getFlag`/`setFlag` as Foundry 14 provides, on the real Mannequins actor:

- A GM sees the button on a part token, a player does not, a non-parts hazard has none.
- A click sets the flag and `isPartLive` then returns false; a second click clears it and the part is live again.
- The Swarm Trap (`lostWhen: "disabled"`) counts the part lost on the flag alone.
- The whisper's counts match `liveParts`.

## Architecture impact

New leaf `scripts/hazard-part-hud.mjs`, imported by `scripts/module.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
