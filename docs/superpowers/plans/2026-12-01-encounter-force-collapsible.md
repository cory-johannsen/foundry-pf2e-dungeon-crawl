# Collapsible Force Sections Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Each force fieldset in the Generate Encounter dialog can be collapsed to a one-line summary and re-expanded, with a Collapse all / Expand all control, without affecting budget math, validation or submit.

**Architecture:** Collapse state lives in a `Set` of force ids inside `showForcesDialog`'s `render` closure, outside the DOM. Fields stay in the DOM and are hidden by CSS, so `readForcesFromForm`, `refreshBudget` and the `generate` callback are untouched. Pure helpers (`forceSummaryText`, `toggleCollapsed`, `allCollapsed`) carry the logic and are unit-tested; the DOM wiring is thin and covered by live verification.

**Tech Stack:** Foundry VTT v13 module, ES modules, Vitest (node environment, hand-rolled DOM stubs, no jsdom).

**Spec:** `docs/superpowers/specs/2026-12-01-encounter-force-collapsible-design.md` (issue #1313).

## Global Constraints

- Collapse state is per dialog session, held in a `Set<forceId>`; all forces start expanded; it is not persisted. (spec Resolved decisions 1, 3)
- Adding a force never changes any other force's collapsed state; the new force starts expanded. Removing a force deletes its id from the Set. (spec Resolved decision 1)
- Hidden fields must stay in the DOM (`display:none`, never removed) so budget, validation and the `generate` callback read them unchanged. Field `name` attributes must not change. (spec Anti-goals)
- The Remove button stays visible in the legend in both states. (spec Anti-goals)
- Toggle and Collapse-all update the DOM in place; they must NOT call `renderList()` (it would reset focus and typed input). (spec Behavior)
- Collapsed summary text is `${hostilityLabel} · ${share}%` and must reflect live DOM values, not the original `force` object. (spec Behavior)
- Do not touch the #1312 viewport rules in `styles/dungeon.css` (lines 105-107). (spec Styling)
- New lang keys live under `PF2EDC.Encounter.` in `lang/en.json`; function defaults match en.json. (spec Localization)
- Bump `module.json` `version` (patch) from the current `origin/main` value at merge time, never reuse a number. No `scripts/` import is added or rewired, so `update-architecture-docs` makes no change. (CLAUDE.md, spec Architecture impact)
- Work in a git worktree off `origin/main`; `npm ci`, never symlink `node_modules`. Run `npx vitest run` before each commit. (CLAUDE.md)

## Review Focus

- Add force while others are collapsed: they stay collapsed, the new one is expanded. (Task 3)
- Remove a collapsed force: its id leaves the Set, Collapse-all label recomputes. (Task 3)
- Collapsed forces still count in the budget line, the invalid-shares message and the Generate result. (Tasks 2, 3)
- Edit name/hostility/share in an expanded force, collapse: summary matches the live values. (Task 3)
- Toggle does not re-render the list (typed-but-unsaved input and focus survive). (Task 3)

---

### Task 1: Pure helpers

**Files:**
- Modify: `scripts/encounter-forces-dialog.mjs` (add exports after `forceSectionHtml`'s helpers, near `esc`)
- Test: `tests/encounter-forces-dialog.test.mjs`

**Interfaces:**
- Produces:
  - `forceSummaryText(force, labels = {}): string` — `` `${labels.hostilityOptions?.[force.hostility] ?? defaultHostilityLabel} · ${force.share}%` ``; defaults `{ players: "Party only", all: "Everyone" }` (same defaults as `forceSectionHtml`); unknown hostility falls back to the `players` label.
  - `toggleCollapsed(collapsed: Set<string>, id: string, force?: boolean): boolean` — mutates the Set (flip, or set when `force` given) and returns whether `id` is now collapsed.
  - `allCollapsed(ids: string[], collapsed: Set<string>): boolean` — true only when `ids` is non-empty and every id is in the Set.
  - `setAllCollapsed(ids: string[], collapsed: Set<string>, value: boolean): void` — adds all ids (true) or clears them (false).

- [x] **Step 1: Write failing tests** in `tests/encounter-forces-dialog.test.mjs` (add the four names to the import list):
  - `forceSummaryText({hostility:'players', share:40}, {hostilityOptions:{players:'Party only', all:'Everyone'}})` is `'Party only · 40%'`; `{hostility:'all', share:60}` with default labels is `'Everyone · 60%'`; unknown hostility uses the players label; a custom-localized label is used.
  - `toggleCollapsed` flips: empty set + `'f1'` returns `true` and the Set has `f1`; again returns `false` and the Set is empty; with `force=true` twice stays `true`, with `force=false` on absent id stays `false`.
  - `allCollapsed([], new Set())` is `false`; `allCollapsed(['f1','f2'], new Set(['f1']))` is `false`; with both in the Set is `true`; extra ids in the Set (stale) do not matter.
  - `setAllCollapsed(['f1','f2'], set, true)` then `allCollapsed(...)` is `true`; `setAllCollapsed(..., false)` leaves the Set empty of those ids.
- [x] **Step 2: Run** `npx vitest run tests/encounter-forces-dialog.test.mjs` — expect FAIL (not exported).
- [x] **Step 3: Implement** the four exports in `scripts/encounter-forces-dialog.mjs`. Pure, no `game`/DOM access.
- [x] **Step 4: Run** the file — expect PASS; then `npx vitest run`.
- [x] **Step 5: Commit** `#1313: collapse-state helpers`.

### Task 2: Markup — toggle, summary, body wrapper

**Files:**
- Modify: `scripts/encounter-forces-dialog.mjs` (`forceSectionHtml`, `sectionLabels`)
- Modify: `lang/en.json`
- Test: `tests/encounter-forces-dialog.test.mjs`

**Interfaces:**
- Consumes: `forceSummaryText` (Task 1).
- Produces: `forceSectionHtml(force, index, labels)` accepts `labels.collapsed` (boolean, default `false`) and `labels.toggleAriaLabel` (default `"Toggle force section"`). Output structure:
  - `<fieldset data-force="${id}" class="pf2edc-force-collapsed">` (class present only when collapsed; keep `data-force` attribute first so `<fieldset data-force="f1"` still matches existing tests).
  - `<legend>` containing, in order: `<button type="button" class="pf2edc-force-toggle" data-force="${id}" aria-expanded="true|false" aria-label="${toggleAriaLabel}"><span class="pf2edc-force-chevron">▾|▸</span> <span class="pf2edc-force-name">${esc(name) || "#N"}</span></button>`, then `<span class="pf2edc-force-summary">${esc(forceSummaryText(force, labels))}</span>`, then the existing Remove button (unchanged markup, still gated by `removable`).
  - All existing `form-group` rows and both `traitFieldHtml` blocks wrapped in `<div class="pf2edc-force-body">…</div>`; no field markup or `name` changes.
- New lang keys: `PF2EDC.Encounter.ForceCollapseAll` = "Collapse all", `ForceExpandAll` = "Expand all", `ForceToggleAria` = "Toggle force section" (keep the file's alphabetical-ish grouping next to the other `Force*` keys).

- [x] **Step 1: Write failing tests** (extend the `forceSectionHtml` describe block):
  - `collapsed:false` (and omitted): `aria-expanded="true"`, chevron `▾`, no `pf2edc-force-collapsed`; `collapsed:true`: class present on the fieldset, `aria-expanded="false"`, chevron `▸`.
  - Summary span text for `defaultForce(0, {hostility:'all', share:60})` with default labels is `Everyone · 60%`; escaped when a label contains `<`.
  - Remove button present for index 1 in both states, absent for index 0 (as today).
  - Submit parity: the set of `name="…"` attributes in the collapsed and expanded HTML is identical (extract with a regex over both strings and compare sorted arrays).
  - The legend name span shows `#1` for an empty name and the escaped name otherwise.
  - Existing assertions (`<fieldset data-force="f1"`, named inputs, selected options) still pass unchanged.
- [x] **Step 2: Run** the file — expect FAIL.
- [x] **Step 3: Implement**: destructure `collapsed = false` and `toggleAriaLabel = "Toggle force section"` in `forceSectionHtml`; restructure the legend and wrap the body as specified; in `sectionLabels(regions)` add `toggleAriaLabel: L("ForceToggleAria")`. The caller supplies `collapsed` per force in Task 3 (spread `{ ...sectionLabels(regions), collapsed: collapsed.has(f.id) }`). Add the three lang keys.
- [x] **Step 4: Run** the file and the full suite — expect PASS. Also run any lang-key coverage test if present (`npx vitest run` covers it).
- [x] **Step 5: Commit** `#1313: force section collapse markup`.

### Task 3: Dialog wiring and Collapse all control

**Files:**
- Modify: `scripts/encounter-forces-dialog.mjs` (`chooseEncounterForces`, the `render` callback)
- Test: none new (DOM wiring; covered by live verification — keep the closures small, all decisions already in Task 1 helpers)

**Interfaces:**
- Consumes: `toggleCollapsed`, `allCollapsed`, `setAllCollapsed`, `forceSummaryText`, `forceSectionHtml` collapsed flag (Tasks 1-2).

- [x] **Step 1: State.** In `chooseEncounterForces`, next to `forces`/`nextIndex`, add `const collapsed = new Set();`.
- [x] **Step 2: Collapse-all button.** In the dialog `content`, add `<button type="button" class="pf2edc-force-collapse-all"></button>` immediately before `<div class="pf2edc-forces">`. Add `refreshCollapseAll()` in `render`: sets the button text to `L("ForceExpandAll")` when `allCollapsed(forces.map(f => f.id) …)`—use the ids currently in the DOM (`Array.from(list.querySelectorAll("fieldset[data-force]")).map(fs => fs.dataset.force)`)—else `L("ForceCollapseAll")`.
- [x] **Step 3: Render with state.** In `renderList()`, build each section with `forceSectionHtml(f, i, { ...sectionLabels(regions), collapsed: collapsed.has(f.id) })`. After the existing wiring, call `refreshCollapseAll()`.
- [x] **Step 4: Toggle in place.** Add `applyCollapsed(fs, isCollapsed)`: `fs.classList.toggle("pf2edc-force-collapsed", isCollapsed)`; set the `.pf2edc-force-toggle` `aria-expanded` to `String(!isCollapsed)` and the `.pf2edc-force-chevron` text to `▸`/`▾`. In `renderList()` wire each `.pf2edc-force-toggle` click: `const fs = btn.closest("fieldset[data-force]"); applyCollapsed(fs, toggleCollapsed(collapsed, btn.dataset.force)); refreshSummary(fs); refreshCollapseAll();`. No `renderList()` call.
- [x] **Step 5: Live summary.** Add `refreshSummary(fs)`: read the live values `fs.querySelector('[name$="-name"]').value`, `-hostility`, `-share`; set `.pf2edc-force-name` text to the trimmed name or `#${index+1}` (index = position of `fs` among `list.querySelectorAll("fieldset[data-force]")`) and `.pf2edc-force-summary` text to `forceSummaryText({ hostility, share }, { hostilityOptions: sectionLabels(regions).hostilityOptions })`. Hook it into the existing per-element `input` listener loop in `renderList()` (`list.querySelectorAll("input, select").forEach(el => el.addEventListener("input", () => { refreshSummary(el.closest("fieldset[data-force]")); refreshBudget(); }))`) — keep `refreshBudget` as the listener for elements outside a force fieldset (none today; guard `closest(...)` for null).
- [x] **Step 6: Remove prunes.** In the remove-button handler, after computing the filtered `forces`, `collapsed.delete(b.dataset.force)` before `renderList()`.
- [x] **Step 7: Add leaves state.** The add handler is unchanged (the new id is not in the Set, so it renders expanded; `renderList()` re-renders the others from `collapsed`). Confirm by reading the handler that nothing touches `collapsed`.
- [x] **Step 8: Collapse all click.** `root.querySelector(".pf2edc-force-collapse-all").addEventListener("click", () => { const fsets = Array.from(list.querySelectorAll("fieldset[data-force]")); const ids = fsets.map(fs => fs.dataset.force); const value = !allCollapsed(ids, collapsed); setAllCollapsed(ids, collapsed, value); fsets.forEach(fs => { applyCollapsed(fs, value); refreshSummary(fs); }); refreshCollapseAll(); });`. Works with one force.
- [x] **Step 9: Run** `npx vitest run` — expect PASS (no regressions; wiring is not unit-tested).
- [x] **Step 10: Commit** `#1313: wire collapsible forces into the dialog`.

### Task 4: Styling

**Files:**
- Modify: `styles/dungeon.css` (append after the `.pf2edc-encounter-dialog` rules at lines 105-107; do not edit those lines)

- [x] **Step 1: Add rules:**
  - `.pf2edc-force-collapsed .pf2edc-force-body { display: none; }`
  - `.pf2edc-force-summary { display: none; }`
  - `.pf2edc-force-collapsed .pf2edc-force-summary { display: inline; opacity: .8; }`
  - `.pf2edc-force-toggle { background: none; border: none; padding: 0 4px; cursor: pointer; color: inherit; font: inherit; }` (borderless inline chevron + name; large click target)
  - `.pf2edc-force-collapse-all { margin: 6px 0; }`
- [x] **Step 2: Run** `npx vitest run` — expect PASS.
- [x] **Step 3: Commit** `#1313: collapsible force styling`.

### Task 5: Version bump, ship and verification ticket

**Files:**
- Modify: `module.json`

- [x] **Step 1: Bump** `module.json` `version` by one patch from the value on current `origin/main` (never reuse a number). `update-architecture-docs` needs no change (no imports added or rewired).
- [x] **Step 2: Run** `npx vitest run` — expect PASS.
- [x] **Step 3: PR** with an explicit `gh pr merge --squash --subject/--body` that omits closing keywords. After merge: apply `verification`, remove `in progress` and `claimed`, keep #1313 open.
- [x] **Step 4: Live check** (in Foundry, per the spec): add 4 forces, collapse two, add a fifth and confirm the two stay collapsed and the new one is open; Collapse all / Expand all and its label; expand a collapsed force, edit its share, collapse, and confirm the summary and the budget line agree; type in a force's name field then toggle another force and confirm the typed text survives; Generate with some forces collapsed and confirm every force spawns; remove a collapsed force and confirm the others are unchanged. Close #1313 only after this passes.
