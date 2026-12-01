# Collapsible Force Sections in the Generate Encounter Dialog

**Issue:** #1313 — let the GM collapse and expand each force's section so a many-force encounter fits on screen.

**Builds on:** `scripts/encounter-forces-dialog.mjs` (`forceSectionHtml`, `readForcesFromForm`, `showForcesDialog` and its `renderList`/`refreshBudget`), `styles/dungeon.css` (`.pf2edc-encounter-dialog` rules), `lang/en.json` (`PF2EDC.Encounter.*`), `tests/encounter-forces-dialog.test.mjs`.

**Status:** Draft for owner approval. The design was agreed in a foreground session with the owner on 2026-12-01. Items marked *(my call)* are the specifier's choices and were not discussed.

## Summary

Each force in the Generate Encounter dialog is a tall fieldset (name, hostility, share, two trait pickers, level offsets, rarity, environments, placement). With several forces the dialog no longer fits on screen. This adds a collapse/expand toggle per force plus one **Collapse all / Expand all** control. A collapsed force shows a one-line summary and still takes part in the budget math and in submit.

## Goals

- Each force can be collapsed and expanded independently.
- A collapsed force shows a one-line summary: force name, hostility, budget share.
- A **Collapse all / Expand all** control above the force list.
- Adding or removing a force never changes the collapsed/expanded state of the other forces.
- Collapsed forces submit exactly the values they hold.

## Non-goals

- Persisting collapse state beyond the open dialog (per dialog session only).
- The dialog scroll/viewport fix (#1312, #1302).
- Collapsing the top-level dialog sections (difficulty, environment, scene options).
- Keyboard shortcuts or drag reordering of forces.

## Anti-goals

- A collapsed force's values being dropped from the budget total, validation, or the `generate` callback result.
- A force popping open or shut when a *different* force is added or removed.
- Collapsing that hides the Remove button, leaving a force undeletable.

## Resolved decisions (owner)

1. **Add keeps the others as-is.** Adding a force leaves every other force collapsed if it was collapsed and open if it was open. The new force starts expanded.
2. **Collapse all / Expand all** control is included.
3. **State is per dialog session**; all forces start expanded when the dialog opens.
4. **Collapsed summary** is one line with name, hostility, and share; collapsed forces still submit their values.

## Approaches

1. **State in a `Set` outside the DOM; collapsed fields hidden by CSS (chosen).** `showForcesDialog` holds `collapsed: Set<forceId>`. `renderList()` writes a collapsed class/attribute from the Set. Fields stay in the DOM, so `readForcesFromForm`, `refreshBudget` and the submit callback are untouched. Survives the full-list re-render that add/remove trigger.
2. **Native `<details>`/`<summary>` per force.** Cheap for a single toggle, but `renderList()` rebuilds the HTML on every add/remove, which resets `open` unless mirrored into a Set anyway, and a Collapse-all control needs JS regardless. Rejected: same bookkeeping, less control over the summary row.
3. **Remove collapsed fields from the DOM and keep values in the `forces` array.** Rejected: every reader (`readForcesFromForm`, trait pickers, environment checks) reads the DOM, so values would need a second code path and could drift.

## Design

### State

- `showForcesDialog` adds `const collapsed = new Set();` next to `forces`/`nextIndex`. Ids are the force ids already in `data-force`.
- Initial state: empty (all expanded).
- Remove: when a force is removed, delete its id from the Set.
- Add: the Set is untouched; the new force's id is absent, so it renders expanded.
- Re-render safety: `renderList()` already rebuilds from `readForcesFromForm(root)`; collapse state comes from the Set, not from the DOM, so it survives.

### Markup (`forceSectionHtml`)

- New optional input `collapsed` (boolean, default `false`) passed by the caller; `forceSectionHtml` stays a pure function of `(force, index, labels)` plus that flag.
- The `<fieldset data-force>` gets class `pf2edc-force-collapsed` when collapsed.
- The `<legend>` gains a toggle button before the name: `<button type="button" class="pf2edc-force-toggle" data-force="${id}" aria-expanded="true|false" aria-label="…">` showing a chevron (`▾` expanded, `▸` collapsed). Clicking the name text also toggles *(my call: the name is part of the toggle button's label area so the click target is large)*.
- The Remove button stays in the legend, visible in both states (anti-goal above).
- The field `div.form-group`s and trait fields are wrapped in `<div class="pf2edc-force-body">`; CSS hides it when the fieldset is collapsed. The wrapper is the only structural change to the field markup; field `name`s are unchanged.
- Summary: a `<span class="pf2edc-force-summary">` in the legend, shown only when collapsed, text `${hostilityLabel} · ${share}%` (e.g. `Party only · 40%`). The hostility text is the same localized option label already in `hostilityOptions`. The force name is already in the legend, so the collapsed line reads `▸ Goblins — Party only · 40%`.
- A pure helper `forceSummaryText(force, labels)` returns the summary string and is exported for tests.

### Behavior (`showForcesDialog`)

- Toggle click: flip the id in the Set and update that fieldset's class, chevron and `aria-expanded` in place (no full re-render, so focus and typed input are not disturbed). Then refresh the Collapse-all label.
- Live summary: the existing `input` listener (already wired on all `input, select` for `refreshBudget`) also refreshes each force's summary text from the current name, hostility and share, and the legend name text, so the collapsed line never goes stale. *(my call: the legend name currently only updates on re-render; keeping it live while editing a name in an expanded force is not required, but the collapsed summary must read the live DOM values, not the original `force` object.)*
- Collapse all / Expand all: one button `pf2edc-force-collapse-all` above `.pf2edc-forces`. Label is **Collapse all** unless every force is collapsed, then **Expand all**. Click collapses all (or expands all) by filling/clearing the Set and updating the DOM in place. Its label refreshes after any toggle, add, or remove. With zero or one force, the button still works (one force is a valid collapse target) *(my call)*.
- `refreshBudget`, `readForcesFromForm`, the `generate` callback and Generate-button validation are unchanged: hidden fields are still in the DOM, so they are read exactly as before. `display:none` inputs still submit.

### Styling (`styles/dungeon.css`)

- `.pf2edc-force-collapsed .pf2edc-force-body { display: none; }`
- `.pf2edc-force-summary { display: none; }` and `.pf2edc-force-collapsed .pf2edc-force-summary { display: inline; opacity: .8; }`.
- Toggle button styled as a borderless inline chevron. No change to the #1312 scroll/viewport rules (lines 105-107).

### Localization (`lang/en.json`)

New keys under `PF2EDC.Encounter.`: `ForceCollapseAll` ("Collapse all"), `ForceExpandAll` ("Expand all"), `ForceToggleAria` ("Toggle force section"). Passed to `forceSectionHtml` as labels like the existing ones; defaults in the function match en.json as for the other labels.

## Edge cases

- A force with an empty name: the legend keeps its existing `#N` fallback.
- Removing the only collapsed force: Set is cleared of that id; Collapse-all label recomputes.
- Share total invalid: the budget error text and disabled Generate behave as today regardless of collapse state (the fields are in the DOM). A collapsed force with an invalid share is not visible by itself, so the invalid-share message in `.pf2edc-force-budget` remains the cue *(my call: no auto-expand of invalid forces)*.
- Many forces: the dialog still depends on #1312 for scrolling; this spec only reduces height.

## Testing

Unit tests in `tests/encounter-forces-dialog.test.mjs` (the file's existing pure-function approach; no Foundry runtime):

- `forceSectionHtml` with `collapsed:false` has `aria-expanded="true"` and no `pf2edc-force-collapsed` class; with `collapsed:true` it has the class and `aria-expanded="false"`.
- Remove button present in both states (for index > 0); absent for index 0 as today.
- Field `name` attributes are identical collapsed vs expanded (submit parity).
- `forceSummaryText` returns the localized hostility plus share, handles empty name and both hostility values.
- `readForcesFromForm` on a fixture DOM with a collapsed fieldset returns the same forces as the expanded one (jsdom or the file's existing DOM stub).

Live check (verification ticket after merge): in Foundry, add 4 forces, collapse two, add a fifth and confirm the two stay collapsed; Collapse all / Expand all; edit a collapsed force's share via expand, collapse, and confirm the summary and budget line agree; Generate with some forces collapsed and confirm all forces spawn.

## Architecture impact

None. No `scripts/`/`tools/agent-service/` imports are added, removed, or rewired; `docs/architecture.md` is unchanged.

## Deployment impact

None. Client-side module code, CSS and lang strings only; no container or host needs a rebuild or restart. A world reload picks up the new module version. `module.json` needs a version bump on merge (per CLAUDE.md).
