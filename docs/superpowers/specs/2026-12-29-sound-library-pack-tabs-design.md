# Sound library: each source (pack) as its own tab (#4185)

Refs #4185, #3920, #4165. Stays open as the tracker. Owner request (2026-12-29): "audio library each source should be a tab since there are so many rows." Read, and confirmed by the owner, as the Sound Preview window's Library tab (not the Slots tab).

## Problem

The Library tab draws every pack in one long scroll: an `<h3>` per pack, then its folders as toggle buttons (`templates/sound-library.hbs`). `filterLibrary` (`scripts/ui/sound-library.mjs`) shares one 300-row draw budget (`MAX_ROWS_RENDERED`) across all packs, and #4165 added a 409-row source.

## Design

1. **A second tab row** under the search bar, inside the Library tab: one tab per pack that scanned successfully, labelled `<pack folder name> (<match count>)`, e.g. `psfx (212)`. The label is the pack's folder name (`packOf`), not translated. Template: `role="tablist"`, `role="tab"`, `aria-selected`, a `showPack` action carrying `data-pack`.
2. **Order** is the scan order (`ALLOWED_PREFIXES`), as `buildLibrary` already sorts.
3. **Filters** (search, tag, unassigned-only) apply to every pack at once, so each tab's count is its match count. Only the active tab draws rows. A tab with 0 matches stays visible and dimmed (my call, so the row does not jump while typing); selected, it shows the existing `PF2EDC.SoundLibrary.Empty` text.
4. **Row cap.** `MAX_ROWS_RENDERED` applies to the active pack only; other packs are counted, not drawn. The "capped" note (5000 per pack) shows in the tab it applies to.
5. **Remembered tab.** The app holds `#libraryPack` for the window's lifetime (like `#openFolders`, `#query`). At first open, or when the remembered pack is not in the scan, the first pack with matches is active (the first pack if none match). `#openFolders` is keyed by folder path, so open folders stay open across tab switches. Not persisted across sessions.
6. **Not installed or failed.** A root whose first listing fails (`failed`) gets no tab; the existing "could not read <root>" lines stay above the tab row, unchanged (my call). The "empty" text shows only when no source loaded at all.
7. **Code shape.** `filterLibrary` gets an `activePack` option and returns `{ tabs: [{ pack, total, capped, active }], packs, failed }`, where `packs` holds only the active pack (same folder/row shape as today, so the row partial is unchanged). Counts for inactive packs are computed with the same per-file filter but build no rows. `#libraryContext` passes `activePack`; `#onShowPack` sets `#libraryPack` and re-renders. `buildLibrary`, the scan and the Slots tab are untouched. No new Foundry global in `sound-library.mjs`. New lang keys: the tablist `aria-label`. No `dungeon-combat.mjs` change (#2388).
8. **Tests** (extend `sound-library` tests; fake pack names only, no third-party file names): tab order; counts under query, tag and unassigned filters; zero-match pack still listed with total 0; cap applies to the active pack only; fallback when the remembered pack is missing and when no pack matches; a failed root has no tab; open folders survive a tab switch; live-shape fixture for the real `buildLibrary` output.

## Left out

Reordering or hiding tabs, and remembering the tab between sessions (both need a setting); a combined "All" tab.

## Approaches considered

(a) Tabs per pack with filters applied to all, counts on every tab (chosen: one tab's rows draw at a time, nothing is hidden by the filter). (b) Filters apply to the active tab only (rejected: you would not see where matches are). (c) A pack dropdown (rejected: the owner asked for tabs).

## Architecture impact

None: no import added or removed.

## Deployment impact

None (module code only; no container or host restart).
