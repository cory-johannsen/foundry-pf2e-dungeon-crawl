# Hazard GM card: a button that fills the `channels` flag (#3757)

Refs #3757, #3678, #3448, #3606. Date 2026-12-26.

## What exists today

- #3678 adds a GM-card hint that names the `channels` flag (four `{ x, y }` pixel points, an optional `disabled` marker) with a paste-able console line. A GM still has to set the flag by hand.
- The Flash Flood card (#3606, `scripts/hazard-flood-exposure.mjs`) is the button precedent: a `data-pf2edc-flood` button, bound for the GM in `renderChatMessageHTML`, using the GM's targeted tokens, with the card marked used after the click.

## Design (owner approved 2026-12-26)

1. **The button** "Set the channels from the selected tokens or drawings" appears on the hazard's GM card beside the #3678 hint, when `channels` is the missing prerequisite. It is a `data-pf2edc-channels` button bound for the GM only in `renderChatMessageHTML`. The code is a new leaf `scripts/hazard-channels-button.mjs` built on #3678's flag registry.
2. **Sources.** The GM's controlled tokens, or the GM's controlled drawings, never both. A token gives its centre point in scene pixels; a drawing gives the centre of its bounds. The hazard's own token is ignored. Tokens and drawings both selected: nothing is written and a GM whisper says "select tokens or drawings, not both".
3. **Exactly four.** Fewer or more than four sources write nothing and whisper "N selected; the channels need exactly 4". The module never guesses which four.
4. **Deterministic order:** reading order (top to bottom, then left to right), not the click order. Plan Task 1 checks that the routine does not depend on channel order beyond the index.
5. **Overwrite.** No flag, or fewer than four valid points: write at once. A full valid set: the button reads "Replace the channels (4 valid now)" and a confirmation dialog precedes the write; declining changes nothing. Old `disabled` markers are reset (a re-pick starts fresh), and the whisper says so.
6. **The write** is `setFlag` on the hazard token's own actor, as #3678's console line does, so it works for unlinked hazards. A whisper reports "channels set: (x, y) ...". The next hazard turn runs the routine; the click does not.
7. **Left out:** a hazard sheet field (#3759) and dragging points.

## Tests (live-shaped)

An unlinked Lava Flume Tube hazard token with Foundry-shaped controlled tokens and drawing documents.

- Four tokens write four sorted centre points; four drawings do the same.
- Three, five, mixed or none write nothing and whisper.
- An existing full set asks first and declining leaves it; an existing partial set is replaced without asking.
- The hazard's own token in the selection is ignored.
- A player's click does nothing.
- The written flag passes the same four-valid-points check `roomStepsProblems` uses, so the hint disappears.

## Architecture impact

New leaf `scripts/hazard-channels-button.mjs`, imported by the card builder and registered in `scripts/module.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
