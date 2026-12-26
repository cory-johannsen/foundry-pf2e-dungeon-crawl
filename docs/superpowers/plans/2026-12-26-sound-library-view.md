# Sound Library View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Sound Preview window gets a lazy "Library" tab: a live browse of the allowed sound packs listing every audio file by pack and folder with its tags and derived marks, Play, duration, and (for the GM) assign-to-slot through the existing handlers.

**Architecture:** `derivedMarks` moves from `tools/lib/sound-derived.mjs:57` into a new leaf `scripts/sound-marks.mjs` (the tool re-exports it, the window imports it, so they cannot drift). A new module `scripts/ui/sound-library.mjs` builds the list by browsing the allowed pack roots with the window's `browseFn` (deeper depth limit, per-pack cap, concurrency, progress line) and filters it. `SoundPreviewApp` (`scripts/ui/sound-preview-app.mjs`, `static PARTS` and `actions` at ~96-112) gains the tab bar and a library part; the sample row becomes a shared partial `templates/partials/sound-sample-row.hbs` that #3857's pool and candidate rows use too.

**Tech Stack:** Foundry VTT 14 (ApplicationV2 + HandlebarsApplicationMixin), ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-sound-library-view-design.md` (Refs #3920, #2474, #3857, #3922).

**Depends on:** #3857 (sample durations, planned, `docs/superpowers/plans/2026-12-26-sound-sample-durations.md`): its `sound-duration.mjs`, the duration element and the fill-after-render step are reused on every Library row, and both change the same template and class. #3857 merges first; this ticket also gets `blocked` until then (the dispatcher unblocks it). If #3857 has not created the row partial, Task 2 creates it and moves #3857's rows onto it in the same PR.

## Global Constraints

- **Data (per sound, as `sound-index.md` carries):** pack, folder, file name, the owner's tags (the `soundTags` setting Import tags fills), and the derived marks `override`, `default`, `shortlist`, `pattern`. About 3,966 files across the five allowed packs.
- **Live only:** the list is built in the game by browsing `ALLOWED_PREFIXES` (`scripts/sound-slots.mjs`) with the window's `browseFn` / `collectFiles` (`sound-preview-app.mjs:26`), cached for the window's lifetime. The module never reads a local file (#2474) and no file name is committed (tests use made-up names).
- **Lazy:** nothing is browsed until the Library tab opens. Rows render only when their folder is open (collapsed by default), so thousands of files never reach the DOM; search (file or folder substring), a tag filter and an "unassigned" filter; a "scanning" progress line while browsing.
- **Marks:** computed live with the tool's rules through the moved `derivedMarks(gamePath, { overrides, tables })`; one shared test runs both entry points on the same input. The tables the window passes come from the module's own slot definitions (`SLOT_DEFAULTS`, `SHORTLIST`, `shortlistFileMatches`); the tool keeps passing `REAL_TABLES`.
- **Assign:** each row has a slot picker (a select grouped like the index header: Doors, Weapon strikes, Creature events, Spells, Healing, Traps, Reactions, Spell cast cards, Conditions) and two buttons, "Use this" (replace the pool) and "Add to pool", which call the EXISTING `#onUseThis` / `#onAddToPool` change handlers, so the GM-only rule, `isAllowedSoundPath`, `validateOverrides` and the pool size cap apply unchanged. A non-GM sees the tab read-only with Play only. After an assign the row's `override` mark updates at once and the Slots tab refreshes on its next render. "Add to pool" adds an alternative; layering is #3922's control on the same row (leave room, decide nothing).
- **Preview:** the existing Play button (`broadcast: false`). Duration: #3857's element and fill.
- **Specifier's call (flagged for the owner in the PR body):** the Library lists every allowed audio file, including ones no slot could offer, and files in the module's own sound folder (marked `default`).
- **Strings:** new keys in `lang/en.json` (tab labels, search, filters, scanning, picker, group names). `dungeon-combat.mjs` not edited. Agents never bump `module.json`. Deployment impact: world reload (client code, `templates/`, `lang/`, `tools/`).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| browse result | `FilePicker.browse` page: `{ files: [url], dirs: [path] }`, paths possibly percent-encoded; the existing `defaultBrowse`/`collectFiles` is the reader | sound-preview-app.mjs:10-40; Task 1 |
| tags | the `soundTags` setting object keyed by path | sound-tags.mjs |
| overrides | the saved slot-pool setting `{ slot: [paths] }` | sound-slots.mjs `validateOverrides` |
| marks | `{ default: [], shortlist: [], pattern: [], replaced: [] }` of slot keys | tools/lib/sound-derived.mjs:57 |
| row | `{ path, name, tags, marks, duration? }` | this plan |

## Review Focus

- Opening the window never browses; opening the Library tab browses once and caches; a failing pack shows a note, not an empty silent list.
- A closed folder renders no rows (DOM stays small); search expands matches; filters compose.
- A non-GM sees no assign controls; a path outside the allowed prefixes is refused by the existing handler; the pool size cap is enforced.
- The marks agree with the tool's for the same input; after an assign the row's `override` mark updates without a full re-browse.
- Slots tab behaviour is unchanged; #3857's durations still fill on its rows.

## File Structure

- Create `scripts/sound-marks.mjs`, `scripts/ui/sound-library.mjs`, `templates/partials/sound-sample-row.hbs`, `templates/sound-library.hbs`, `tests/sound-marks.test.mjs`, `tests/sound-library.test.mjs`.
- Modify `tools/lib/sound-derived.mjs` (re-export), `scripts/ui/sound-preview-app.mjs`, `templates/sound-preview.hbs` (tab bar, partial use), `lang/en.json`, `tests/sound-preview-app.test.mjs`, `docs/architecture.md` / `GROUPS`.

---

### Task 1: Reads and measurements

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** With the ops-verifier (read-only, live client): time `FilePicker.browse` across the five allowed packs and set the per-pack cap, depth limit (the index reaches depth 7) and concurrency from the measurement; confirm Foundry 14's `FilePicker` paging for large folders; confirm how partials are registered in v14 (`foundry.applications.handlebars.loadTemplates` and `Handlebars.registerPartial` by name) and where the module preloads templates (none exist yet under `templates/partials/`); confirm how ApplicationV2 tabs are declared (`static TABS` / `tabGroups`) against how this window's single `main` part is built.

### Task 2: The marks leaf and the shared row

**Files:** Create `scripts/sound-marks.mjs`, `templates/partials/sound-sample-row.hbs`; Modify `tools/lib/sound-derived.mjs`.

**Interfaces:**
- Produces: `derivedMarks(gamePath, { overrides, tables })` exported from `scripts/sound-marks.mjs` (same signature and result as today; `tools/lib/sound-derived.mjs` re-exports it); the partial `pf2edc-sound-sample-row` taking `{ path, name, tags, marks, canAssign, slots }`.

- [ ] **Step 1: Write the failing tests:** one shared test runs `derivedMarks` through the tool re-export and the `scripts/` import on the same inputs (default, shortlist, bundle pattern, replaced) and expects identical output; the existing tool tests (`tests/sound-index*.test.mjs`) stay green; the partial renders name, tags, marks, the duration element, and assign controls only when `canAssign`.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-marks.test.mjs tests/sound-index-derived.test.mjs tests/sound-index-cli.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the move (pure code, no imports of Foundry globals; the tool imports from `../../scripts/sound-marks.mjs`), the partial, and move #3857's pool and candidate rows onto it (or create it if #3857 did not).
- [ ] **Step 4: Run to verify pass:** the same files plus `tests/sound-preview-app.test.mjs`, `tests/sound-duration.test.mjs`. Expected: PASS.

### Task 3: The Library tab

**Files:** Create `scripts/ui/sound-library.mjs`, `templates/sound-library.hbs`; Modify the app, `templates/sound-preview.hbs`, `lang/en.json`.

**Interfaces:**
- Produces: `buildLibrary({ browse, roots, depthLimit, perPackCap, concurrency, onProgress }): Promise<{ packs: [{ pack, folders: [{ folder, files }] }], failed: string[] }>`; `filterLibrary(library, { query, tag, unassignedOnly, tags, overrides, tables }): Library`; app actions `openLibrary`, `toggleFolder`, `assignUse`, `assignAdd`.

- [ ] **Step 1: Write the failing tests** (a fake `browse` with made-up names nested to depth 7): the grouped list by pack and folder; the per-pack cap and the failed-pack note; search and tag and unassigned filters compose; a closed folder renders no rows; marks agree with `derivedMarks`; `assignUse`/`assignAdd` call the existing handler with the picked slot and path (spy); a non-GM gets no assign buttons; a path outside the allowed prefixes is refused; the list is browsed once (cached) and not at all before the tab opens.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-library.test.mjs tests/sound-preview-app.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the library module (no combat-core import, #2388), the tab bar and part, the actions delegating to the existing `#change` path, the in-place `override`-mark update, and the `lang/en.json` keys.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/sound-preview-scroll-2222.test.mjs`, the lang tests (`grep -ln "lang/en.json" tests/*.test.mjs`), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (the two new modules, imports, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope):** open Sound Preview, open Library: the progress line, packs and folders; open a folder, search, Play a row (with its duration), assign a row to a slot with "Add to pool" and see its `override` mark and the Slots tab update; reset the slot afterwards; a non-GM client sees Play only.
- [ ] **Step 7: Commit** `git commit -m "feat(#3920): Library tab in the Sound Preview"`.

## Gate

- Targeted tests, the lang tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6, with the assign undone); the ticket goes to `verification`.

## Self-review

- Spec coverage: tab bar and lazy load (Task 3); live browse with cap, depth, progress and cache (Tasks 1, 3); layout, search and filters (Task 3); marks moved and shared (Task 2); shared row partial with #3857's duration (Task 2); assign through the existing handlers, GM-only, immediate mark update (Task 3); layering left open; the spec's six tests (Tasks 2, 3); Task 1's measurement.
- Found beyond the spec: the module has no `templates/partials/` yet, so partial registration is a Task 1 read; ordering with #3857 is a hard dependency (same template and class), recorded as `blocked` until it merges.
- Left to code reads at implementation: Task 1's timings, paging, partial registration and tab declaration.
- Types: `derivedMarks`, `buildLibrary`, `filterLibrary`, the four action names and the partial name are the same in every task.
