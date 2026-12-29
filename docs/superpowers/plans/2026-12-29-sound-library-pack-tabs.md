# Sound Library Pack Tabs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Sound Preview window's Library tab shows one tab per scanned pack (label `<pack> (<match count>)`) and draws only the active pack's rows.

**Architecture:** `filterLibrary` (`scripts/ui/sound-library.mjs`) gets an `activePack` option and returns `{ tabs, packs, failed, activePack }`, where `packs` holds only the active pack in today's folder/row shape (so `sound-sample-row.hbs` and the folder markup are unchanged). Inactive packs are counted with the same per-file filter but build no rows. The app holds `#libraryPack` and a `showPack` action; the template gains a tablist.

**Tech Stack:** ESM `scripts/ui/*.mjs`, Handlebars template, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-sound-library-pack-tabs-design.md` (#4185, PR #4197).

## Global Constraints

- `MAX_ROWS_RENDERED` (300) applies to the active pack only; other packs are counted, not drawn. The "capped" note (`perPackCap` 5000) shows only for the pack it applies to.
- The tab label is the pack folder name (`packOf`), untranslated, then ` (<match count>)`, e.g. `psfx (212)`. Order is scan order (`buildLibrary` already sorts by `ALLOWED_PREFIXES`).
- Search, tag and unassigned-only apply to every pack; a 0-match pack keeps its tab (dimmed) with total 0.
- A root in `failed` gets no tab; the "could not read" lines stay above the tab row. `PF2EDC.SoundLibrary.Empty` shows when the tab list is empty, or when the active pack has no matching folder.
- No persistence: `#libraryPack` lives only for the window (like `#openFolders`, `#query`). `#openFolders` stays keyed by folder path.
- `buildLibrary`, the scan and the Slots tab are untouched. No new Foundry global in `sound-library.mjs`. No `dungeon-combat.mjs` change (#2388). Foundry 14 only.
- New lang key: the tablist `aria-label` (`PF2EDC.SoundLibrary.PackTabs`). Tests use fake pack names only (`fake-pack`, `other-pack`), no third-party file names.
- Agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| `buildLibrary` result | `{ packs: [{ pack: "<folder name>", capped: boolean, folders: [{ folder: "modules/<pack>/...", files: [{ path, name }] }] }], failed: ["modules/<pack>"] }`; a failed root is in `failed` and absent from `packs`; a root with no allowed files still appears in `packs` with `folders: []` | `buildLibrary` source (`scripts/ui/sound-library.mjs`), plus the existing real-`buildLibrary` tests |
| `pack.pack` | string from `packOf(root)` (`root.split("/")[1]`), unique per root | same |
| `#openFolders` | `Set<string>` of folder paths (not pack-qualified) | `sound-preview-app.mjs` |
| Row | `{ path, name, tags, marks, override, markList }`, then `displayNames(rows)` | unchanged by this plan |

Task 1 pins this with a fixture produced by the real `buildLibrary` (not a hand-written one), including a root that fails and a root with no sound files.

## Review Focus

- Typing a query that matches nothing in the remembered pack: the tab stays selected, shows `Empty`, and other tabs show their counts (Task 1 test, Task 2 context test).
- A remembered pack that is not in the scan (e.g. a root that failed on a rescan): fall back to the first pack with matches, else the first pack, never throw (Task 1).
- A pack with zero files (`folders: []`) still gets a tab with total 0 (Task 1).
- Switching tab with a query set: counts do not change, only the drawn pack (Task 1).
- Only one pack scanned, or none: one tab, or no tab row and the `Empty` text (Task 1, Task 2).

## File Structure

- Modify `scripts/ui/sound-library.mjs`: `filterLibrary` (active-pack drawing, tabs).
- Modify `scripts/ui/sound-preview-app.mjs`: `#libraryPack`, `showPack` action, `#libraryContext`.
- Modify `templates/sound-library.hbs`: tablist, one pack's folders, capped note.
- Modify `lang/en.json`: `PF2EDC.SoundLibrary.PackTabs`.
- Modify `styles/dungeon.css`: tab row and dimmed zero-match tab.
- Modify `docs/architecture.md`: one sentence in the #3920 prose.
- Tests: `tests/sound-library.test.mjs`, `tests/sound-preview-app.test.mjs`.

### Task 1: `filterLibrary` returns tabs and draws the active pack only

**Files:**
- Modify: `scripts/ui/sound-library.mjs` (`filterLibrary`)
- Test: `tests/sound-library.test.mjs`

**Interfaces:**
- Consumes: the existing `filterLibrary(library, opts)` options.
- Produces: `filterLibrary(library, { ...existing, activePack?: string })` returns `{ tabs: [{ pack: string, total: number, capped: boolean, active: boolean }], packs: [ { pack, capped, total, folders } ] | [], failed: string[], activePack: string | "" }`. `packs` has at most one entry, the active pack, in today's shape (`folders` as now, `total` its match count). `activePack` is the resolved name (`""` with no packs).

- [ ] **Step 1: Write the failing tests** in `tests/sound-library.test.mjs`, in a new `describe("filterLibrary pack tabs (#4185)")`, with a two-pack fixture `twoPacks()` (`fake-pack`: doors/creak, doors/slam, magic/zap; `other-pack`: wind/gust, wind/howl) and a third `empty-pack` with `folders: []`. Tests:
  - `tabs are in scan order with their match counts`: `out.tabs.map(t => [t.pack, t.total])` equals `[["fake-pack",3],["other-pack",2],["empty-pack",0]]`.
  - `a query filters every pack's count and keeps the zero-match tab`: with `query: "gust"`, totals are `[0,1,0]`, and `tabs.length` is 3.
  - `tag and unassigned-only counts apply to every pack`: `tag: "spellFire"` gives `fake-pack` total 1 and `other-pack` 0; `unassignedOnly: true` with a `tables` default marking `creak.ogg` gives `fake-pack` total 2.
  - `only the active pack draws`: with `activePack: "other-pack"` and `openFolders` holding both packs' folders, `out.packs` has one entry named `other-pack`, its rows are drawn, and `out.tabs.find(t => t.active).pack` is `other-pack`.
  - `the row cap applies to the active pack only`: two packs each with `MAX_ROWS_RENDERED + 40` files in one open folder; the active pack draws exactly `MAX_ROWS_RENDERED` rows and `hidden` is 40; switching `activePack` draws another 300 (not 0).
  - `the capped note belongs to its tab`: a pack with `capped: true` gives `tabs[i].capped` true and the others false.
  - `the fallback: unset or unknown activePack picks the first pack with matches, else the first pack`: `activePack: "gone-pack"` with `query: "gust"` resolves to `other-pack`; with `query: "nothing-matches"` resolves to `fake-pack`; an empty library gives `tabs: []`, `packs: []`, `activePack: ""`.
  - `a selected zero-match pack draws no folders`: `activePack: "empty-pack"` gives `packs[0].folders` equal to `[]` and `packs[0].total` 0.
  - `a failed root has no tab`: library `{ packs: [fake-pack], failed: ["modules/missing-pack"] }` gives one tab and `out.failed` still lists the root.
  - `open folders survive a tab switch`: one `openFolders` set; render with `activePack: "other-pack"`, then back to `fake-pack`; the `fake-pack` folder is `open` both times it was in the set.
  - `live shape`: run the real `buildLibrary` (the file's `fakeTree` helper) over roots `["modules/fake-pack","modules/missing-pack","modules/empty-pack"]` with `missing-pack` failing and `empty-pack` holding no allowed files; `filterLibrary` of that result has tabs `fake-pack` and `empty-pack` only, and `failed` equal to `["modules/missing-pack"]`.
  Update the existing assertions that read `out.packs` for a single-pack library: they keep working (the sole pack is the active one by fallback). The existing "budget across open folders" test stays valid within one pack; add nothing to it.

- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-library.test.mjs`. Expected: the new tests FAIL (`tabs` undefined).

- [ ] **Step 3: Implement** in `scripts/ui/sound-library.mjs`. Extract the per-file filter of the current loop into a local `keep(file, folderHit)` helper returning `null` or the built row, and a `countPack(pack)` that applies it to every file without building rows. `derivedMarks` and `overriddenSlots` are needed only when `unassignedOnly` is set, so `countPack` calls them only then (inactive packs must stay cheap with 16 packs at up to 5000 files). Resolve `active` as: `activePack` when it names a pack in `library.packs`, else the first pack whose total > 0, else the first pack, else `""`. Draw rows (today's folder loop, today's budget starting at `MAX_ROWS_RENDERED`) for the active pack only. Keep the `{ pack, capped, total, folders }` shape for `packs[0]`, but emit it even when its `folders` is empty. `failed` passes through.

- [ ] **Step 4: Run the tests** (command as Step 2). Expected: PASS, including every earlier test in the file.

- [ ] **Step 5: Commit**

```bash
git add scripts/ui/sound-library.mjs tests/sound-library.test.mjs
git commit -m "feat(#4185): filterLibrary returns pack tabs and draws the active pack only"
```

### Task 2: The window, the template, the lang key, the styles and the docs

**Files:**
- Modify: `scripts/ui/sound-preview-app.mjs`, `templates/sound-library.hbs`, `lang/en.json`, `styles/dungeon.css`, `docs/architecture.md`
- Test: `tests/sound-preview-app.test.mjs`

**Interfaces:**
- Consumes: Task 1's `filterLibrary` result (`tabs`, `packs`, `activePack`).
- Produces: a `showPack` entry in `DEFAULT_OPTIONS.actions`; `library.tabs` and `library.activePack` in the Library context.

- [ ] **Step 1: Write the failing tests** in the `describe("the Library tab (#3920)")` block of `tests/sound-preview-app.test.mjs`, reusing its existing app/fake-browse harness with two fake packs:
  - `the context carries one tab per scanned pack with counts and the first pack with matches active`.
  - `showPack switches the drawn pack and keeps the counts`: `await A.showPack.call(app, {}, { dataset: { pack: "other-pack" } })`, then `_prepareContext()`; `library.activePack` is `other-pack`, `library.packs[0].pack` is `other-pack`, the tab totals are unchanged.
  - `showPack ignores a missing dataset.pack`.
  - `a picked pack stays selected when a query matches nothing in it`: `library.packs[0].folders` is `[]` and its tab shows total 0. An unpicked window follows the first pack with matches as the query changes (no pick, query matching only `other-pack`, active is `other-pack`).
  - `the template carries the tablist`: extend the existing "the templates carry..." test: `sound-library.hbs` contains `role="tablist"`, `role="tab"`, `aria-selected`, `data-action="showPack"` and `data-pack`, and `lang/en.json` has `PF2EDC.SoundLibrary.PackTabs` (the existing key scan over the template covers the rest).

- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-preview-app.test.mjs tests/sound-library.test.mjs`. Expected: the new tests FAIL.

- [ ] **Step 3: Implement the window.** In `sound-preview-app.mjs`: field `#libraryPack = ""`; action `showPack: SoundPreviewApp.#onShowPack`; `static async #onShowPack(event, target)` sets `this.#libraryPack` to `target?.dataset?.pack` when it is a non-empty string, then `this.render?.()`; `#libraryContext` passes `activePack: this.#libraryPack` to `filterLibrary` and spreads the result (so `tabs`, `activePack` reach the template). The app never writes the resolved fallback back into `#libraryPack`: only a click sets it, so an unpicked window follows the first pack with matches as the filters change.

- [ ] **Step 4: Implement the template and lang.** In `templates/sound-library.hbs`, below the failed lines and replacing the `<h3>` pack heading: when `library.tabs.length`, a `<div class="pf2edc-sound-library__tabs" role="tablist" aria-label="{{localize "PF2EDC.SoundLibrary.PackTabs"}}">` with, per tab, `<button type="button" role="tab" data-action="showPack" data-pack="{{this.pack}}" aria-selected="{{this.active}}" class="{{#if this.active}}active{{/if}}{{#unless this.total}} empty{{/unless}}">{{this.pack}} ({{this.total}})</button>`; then the active pack's `capped` note (`PF2EDC.SoundLibrary.Capped`) and its folders (the existing folder markup, unchanged). Show `PF2EDC.SoundLibrary.Empty` when there are no tabs or the active pack has no folders. Add `"PF2EDC.SoundLibrary.PackTabs": "Sound packs"` to `lang/en.json` next to the other `PF2EDC.SoundLibrary.*` keys.

- [ ] **Step 5: Styles and docs.** `styles/dungeon.css`: `.pf2edc-sound-library__tabs { display: flex; flex-wrap: wrap; gap: 0.3rem; margin: 0 0 0.3rem; }`, `.pf2edc-sound-library__tabs button.active { font-weight: bold; }`, `.pf2edc-sound-library__tabs button.empty { opacity: 0.5; }`. In `docs/architecture.md` (the #3920 sentence at the `ui/sound-library.mjs` prose) add that #4185 makes `filterLibrary` return one tab per pack and draw only the active pack, with `ui/sound-preview-app.mjs` holding the window-lifetime `#libraryPack`. Architecture impact is none (no import changes): leave the `GROUPS` list and the generated graph alone.

- [ ] **Step 6: Run the tests:** the two files above, plus the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`, run all of them through the same `flock` command). Expected: all PASS.

- [ ] **Step 7: Commit**

```bash
git add scripts/ui/sound-preview-app.mjs templates/sound-library.hbs lang/en.json styles/dungeon.css docs/architecture.md tests/sound-preview-app.test.mjs
git commit -m "feat(#4185): Library pack tabs in the Sound Preview window"
```

## Gate

- Both test files above pass, and the whole-`scripts/` scan guards pass.
- **Architecture impact:** none (no import added or removed); the one prose sentence in `docs/architecture.md` is refreshed in Task 2, and the `update-architecture-docs` check stays green.
- **Deployment impact:** none (module code only; no container or host restart). A GM reload picks up the new window.
- The PR carries no `module.json` change and no closing keyword ("Refs #4185, stays open"): the owner confirms the tabs in the live window.

## Self-review

- **Spec coverage:** tabs, labels and order (Task 1, 2); filters on all packs with counts (Task 1); dimmed zero-match tab (Task 2 CSS, Task 1 test); cap on the active pack and the capped note per tab (Task 1); remembered pack for the window only, fallback (Task 1, Task 2); failed roots get no tab (Task 1); code shape and lang key (Task 1, 2); tests listed in spec section 8 (Task 1).
- **Decisions beyond the spec:** the fallback pack is not written back to `#libraryPack`, so an unpicked window follows the first pack with matches while typing, and a clicked tab sticks even at 0 matches. `filterLibrary` returns `activePack` (the resolved name) so the template and tests need no second resolver. Inactive packs skip `derivedMarks` unless `unassignedOnly` is on, to keep the count pass cheap.
- **Type consistency:** `tabs[i] = { pack, total, capped, active }`, `packs[0]` in today's shape, `activePack` string, and the action name `showPack` with `data-pack` are used the same way in both tasks.
- **Proportion:** two tasks for a one-function change plus its wiring.
