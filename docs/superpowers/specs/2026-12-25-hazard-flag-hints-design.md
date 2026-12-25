# Hazard GM flags: a named hint on the GM card (#3678)

Refs #3678, #3448, #3606, #3689. Date 2026-12-25.

## What exists today (`origin/main`)

- `scripts/hazard-room-state.mjs` documents `channels` (`[{ x, y, disabled? }]`, four pixel points) and `disabledParts` (a number) in a header comment only.
- A row with `needsChannels` stays a GM card until four valid points exist (`roomStepsUnwired` returns a bare boolean). The card builder in `scripts/hazard-turn.mjs` gives the GM the routine text and a generic reason; it never names the missing flag.
- The only flag hint today is the Flash Flood's, `floodCardHtml` (#3606).
- No hazard-sheet injection pattern exists in the module, so a sheet hint would be a new mechanism.

## Design (owner approved 2026-12-25): the GM card carries the hint

1. **One registry of GM-set hazard flags** in a new pure leaf `scripts/hazard-flag-hints.mjs`: `channels`, `disabledParts`, `floodKind` and the token flag `hazardPartDisabled`, each with its shape, an example value and the hazards it applies to. `floodCardHtml`'s hint line is rebuilt from it with the same words, pinned by its existing tests.
2. **The card names the missing prerequisite.** A new `roomStepsProblems(row, actor, deps)` returns what is missing (`["channels"]`, `["saveCore"]`); `roomStepsUnwired` becomes `roomStepsProblems(...).length > 0`, behaviour-preserving. The card builder in `hazard-turn.mjs` appends the hint for a flag problem.
3. **The hint text** gives the flag name and shape ("`channels`: four points `{ x, y }` in scene pixels; a point may carry `disabled: true`"), the current state ("2 of 4 valid") and one console line the GM can paste, using the hazard token's own actor so it works for unlinked hazards: `canvas.scene.tokens.get("<tokenId>").actor.setFlag("pf2e-dungeon-crawl", "channels", [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }])`. The plan's first task checks the live shape of an unlinked hazard token's flags and confirms the readers see what that line writes.
4. **`disabledParts` rides on the same card for a room routine.** For Lava Flume Tube and Drowning Pit the card also names `disabledParts` ("how many spouts or channels are blocked; each costs one action") with its current number.
5. **A README table, "Hazard GM flags",** lists every GM-set hazard flag (name, where it is set, shape, effect) as the one place to look.
6. **Left out:** a hazard sheet field hint (the module has no pattern for it); a card button that fills `channels` from the selected tokens or drawings (a nicety; the reporter is asked to ticket it as low priority).

## Tests (live-shaped)

An unlinked Lava Flume Tube hazard token and a Drowning Pit:

- No channels gives the card a hint with the token id and "0 of 4".
- 2 valid points and 1 malformed point give "2 of 4".
- Four valid points run the routine and post no hint.
- The Drowning Pit card names `disabledParts` with its value.
- The flood hint's text is unchanged.

## Architecture impact

New leaf `scripts/hazard-flag-hints.mjs`, imported by `scripts/hazard-turn.mjs` and `scripts/hazard-flood-exposure.mjs`; `roomStepsProblems` added in `scripts/hazard-routine-room.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
