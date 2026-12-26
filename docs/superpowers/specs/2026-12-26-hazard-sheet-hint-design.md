# Hazard sheet: a hint for the hazard GM flags (#3759)

Refs #3759, #3678, #3757, #3689. Date 2026-12-26.

## What exists today

- #3678 builds a `HAZARD_FLAGS` registry (`scripts/hazard-flag-hints.mjs`: name, where it is set, shape, effect) and uses it for the GM-card hint and a README table. Nothing appears on the hazard actor's own sheet.
- pf2e 8.7.2: the hazard sheet is `HazardSheetPF2e`, an AppV1 sheet (`foundry.appv1.sheets.ActorSheet`), template `systems/pf2e/templates/actors/hazard/sheet.hbs`; its content is in `section.content` and includes the routine editor (`system.details.routine`). Its render hook is `renderHazardSheetPF2e` with `(sheet, html)`, where `html[0]` is the root.
- The module's flags (`channels`, `disabledParts`, `floodKind`) are not sheet fields, so there is no field to place a hint "next to": a read-only block is the form this can take.
- Precedent for a sheet injection: `Hooks.on("renderLootSheetPF2e", ...)` calls `renderLootStashButton` (`scripts/loot-to-stash.mjs`), which reads `html[0] ?? html`. (The #3689 spec's note that no sheet injection pattern exists missed it.)

## Design (owner approved 2026-12-26)

1. **A hint block on the hazard sheet.** A new leaf `scripts/hazard-sheet-hint.mjs` handles `renderHazardSheetPF2e`, registered once in `scripts/module.mjs` beside the loot line. It shows only for a GM, and only on a hazard whose reviewed routine row exists (through `routineFor`, the read `hazard-turn` uses).
2. **Content comes from `HAZARD_FLAGS`,** so the card, the README table and the sheet cannot drift. It lists only the flags that apply to that hazard: name, shape and example, the current state read from the actor (for example "channels: 2 of 4 valid", the same read `roomStepsProblems` makes) and #3678's paste-able console line. The console line uses the token id for a token actor and `game.actors.get(id)` for a world actor. The token flag `hazardPartDisabled` is listed with a note that the token HUD sets it (#3689).
3. **Collapsed `<details>`** titled "Dungeon Crawl GM flags", placed after the routine editor. Plan Task 1 reads `sheet.hbs` to confirm the anchor and falls back to the end of `section.content`. The injection is idempotent (a marker attribute), because the sheet re-renders often.
4. **Read-only.** No inputs, no rolls, no writes. Editing a flag stays with the card button (#3757) and the console line.
5. **Left out:** editable flag fields on the sheet and any change to the pf2e template.

## Tests (live-shaped)

A real hazard sheet root as AppV1 builds it (an element array under the jQuery shape, with `section.content`), for an unlinked Lava Flume Tube hazard token's actor and a world Drowning Pit actor.

- A GM sees the block, a player does not, and a hazard with no routine row has none.
- Only that hazard's flags are listed, and the current state matches `roomStepsProblems`.
- A second render leaves one block.
- The console line uses the token id for a token actor and the world actor id otherwise.
- The block's text equals the registry's, so a registry edit changes it.

## Architecture impact

New leaf `scripts/hazard-sheet-hint.mjs`, imported by `scripts/module.mjs` and reading `scripts/hazard-flag-hints.mjs` (#3678). Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
