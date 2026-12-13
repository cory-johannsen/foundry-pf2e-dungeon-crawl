# Environment checkboxes in two columns (#2206)

Refs #2206, stays open as the tracker. Owner request (2026-12-12): reformat the Environment selection in the Generate Encounter dialog so the checkboxes span 2 columns, and widen the window enough that no text wraps.

**Builds on:** `environmentCheckboxesHtml` and `encounterDialogWindow` in `scripts/encounter-forces-dialog.mjs`, `ENVIRONMENTS` in `scripts/environments.mjs`, the dialog styles in `styles/dungeon.css` (`.application.pf2edc-encounter-dialog`).

## Problem

The 11 Environment checkboxes (`forest`, `swamp`, `cave`, `desert`, `urban`, `underwater`, `mountain`, `arctic`, `plains`, `underground-ruin`, `planar`) are loose labels with no layout rule, so they flow one per line or wrap unpredictably, and the dialog starts at 520 px wide.

## Approaches

1. **Wrap the checkboxes in one grid container, no-wrap labels, widen the shared dialog window (chosen).**
2. A responsive layout for narrow windows. The dialog is resizable and starts at the new width, so it adds code for no stated need. Rejected.
3. Three columns. Wider than asked and less readable. Rejected.

## Design

1. **The helper.** `environmentCheckboxesHtml` wraps the checkboxes in one container, `div.pf2edc-env-checks`, instead of returning loose labels. Order, names, values and `disabled` handling do not change.
2. **The layout.** A new rule in `styles/dungeon.css` lays the container out as a two-column grid, `grid-template-columns: repeat(2, minmax(0, 1fr))`, with a small gap. Each label gets `white-space: nowrap`.
3. **The width.** `encounterDialogWindow` raises the position width from 520 to a value that fits two columns of the longest label. The longest Environment label is "Underground ruin", and `labels` overrides come from `environmentLabels()`. The plan measures the longest localized label and sets the width so no text wraps and nothing scrolls horizontally.
4. **Callers.** The helper has two callers, both in this dialog: the per-force Environment field (line ~292) and the scene "Use Environment" block (line ~611). Both get the layout; the plan confirms no other dialog calls the helper. Every encounter dialog uses `encounterDialogWindow`, so the wider window applies to all of them; the plan confirms their contents still fit.
5. **Acceptance.** Two columns, labels never wrap at the new width, no horizontal scroll, the other dialog contents still fit. `window-content` already scrolls vertically.
6. **Left out.** A responsive layout for narrow windows and a third column.
7. **Verification.** After merge a live check: open Generate Encounter, check both blocks at the default width and after shrinking the window, and confirm the longest label stays on one line.

## Owner-review points

The width is a fixed number, so a very long custom label could still wrap, and widening the window affects every encounter dialog.

## Testing

The helper's output has the container wrapping all 11 checkboxes in `ENVIRONMENTS` order, with the same names, values, checked and disabled states as before; the new CSS rule is present and keeps labels on one line; the dialog position width equals the new value. Fixtures carry the live shape of the localized labels as well as the key names.

## Architecture impact

None: edits to existing files.

## Deployment impact

`scripts/` and `styles/` changes, so a world reload after the update; no restart.
