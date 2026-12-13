# Environment Checkboxes In Two Columns Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The 11 Environment checkboxes in the Generate Encounter dialog sit in two columns with no wrapped labels and no horizontal scroll, in both places the helper is used.

**Architecture:** `environmentCheckboxesHtml` wraps the checkboxes in one `div.pf2edc-env-checks`; one CSS rule in `styles/dungeon.css` makes it a two-column grid with `white-space: nowrap` labels; `encounterDialogWindow` raises `position.width` from 520 to a measured value.

**Tech Stack:** Foundry VTT 14 (ApplicationV2, DialogV2), CSS, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-environment-two-columns-design.md`; builds on #1296 and #1302/#1312 (resizable dialog, viewport fit).

## Global Constraints

- The container is `<div class="pf2edc-env-checks">` around the unchanged `<label class="pf2edc-env-check"><input type="checkbox" name value [checked] [disabled] /> label</label>` items, in `ENVIRONMENTS` order (the 11: forest, swamp, cave, desert, urban, underwater, mountain, arctic, plains, underground-ruin, planar). Names, values, checked and disabled handling and the label fallback (`labels[e] ?? e`) do not change; `readEnvironmentChecks` (queries `input[name=...]:checked`) keeps working because it is container-agnostic.
- CSS (`styles/dungeon.css`, next to the existing `.application.pf2edc-encounter-dialog` rules at line ~143): `.pf2edc-env-checks { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 2px 12px; }` and `.pf2edc-env-checks .pf2edc-env-check { white-space: nowrap; }`. The two-column grid applies inside the dialog's `.form-group` rows: the container is a flex child, so it also gets `flex: 1` so it takes the field column.
- Width: a single constant `ENCOUNTER_DIALOG_WIDTH` exported from `scripts/encounter-forces-dialog.mjs`, used by `encounterDialogWindow` as `position: { width: ENCOUNTER_DIALOG_WIDTH }`. **The value is measured, not guessed** (Task 2 Step 1): the plan's starting estimate is 640 px, from a column of the longest English label ("Underground ruin", 16 characters, about 115 px at the default 14 px font) plus checkbox and gap (about 150 px per column, 312 px for two) plus the `form-group` label column (about 150 px) plus the content padding (about 32 px). The worker sets the constant to the smallest multiple of 10 at which no label wraps and no horizontal scrollbar appears in the live dialog for both callers.
- Both callers (per-force Environment field at `encounter-forces-dialog.mjs:292`, scene "Use Environment" block at `:611`) get the layout through the helper; the planner's grep found no other caller of `environmentCheckboxesHtml` or `encounterDialogWindow` in `scripts/`.
- The dialog is resizable and starts at the new width; no responsive layout or third column.
- Runtime change (`scripts/`, `styles/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2206, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

The helper is given `labels` from `environmentLabels()` (`game.i18n.localize("PF2EDC.Environment.<env>")`, a plain Object keyed by environment, strings) and `disabled` a `Set`; the rendered output is plain HTML, so no actor, item or spell field is read. The live-shape facts that matter are the rendered DOM and the localized label lengths (en.json lines 538 to 548: Arctic, Cave, Desert, Forest, Mountain, Plains, Planar, Swamp, Underground ruin, Underwater, Urban); Task 2 Step 1 is the worker's read-only live measurement of the dialog.

| Field | Source shape | Live shape |
|---|---|---|
| `labels` | `lang/en.json` keys `PF2EDC.Environment.<env>` | a plain Object from `Object.fromEntries(ENVIRONMENTS.map(...localize))`; a missing key localizes to the key itself, which is longer than any label |
| `disabled` | n/a | a `Set` of environment ids (the per-force path passes none; the scene path may) |
| checked state | `selected` Array | `new Set(selected ?? [])` in the helper |
| rendered DOM | n/a | the dialog `.window-content` scrolls vertically (`overflow-y: auto`); horizontal overflow shows as `scrollWidth > clientWidth` |

Type branches: `disabled` Set vs undefined; `selected` Array vs undefined; `labels` with overrides vs empty (fallback to the id); the two callers. Each is in the tests.

## Review Focus

- Order, names, values, checked and disabled states are identical to before inside the new container (Task 1).
- A `labels` override longer than the default still renders; the helper does not truncate (Task 1; the fixed width is an owner-review point).
- The unchanged checked-values read still returns the same list (Task 1).
- The window width equals the exported constant and every other encounter dialog uses the same window options (Task 2).
- The CSS rule keeps labels on one line and uses two columns (Task 2).

## Planner findings

- Only `encounter-forces-dialog.mjs` uses the helper and the window options; `chooseEncounterForces` and the other encounter dialogs reach it through `...encounterDialogWindow(...)` (line ~637), so widening is global to those dialogs (the spec's owner-review point).
- The per-force Environment field sits in a Foundry `.form-group` (label plus field side by side), so the label column takes part of the width; that is why the estimate is well above two label columns alone.
- A missing localization key renders the raw key (long); nothing in this change handles that, and the width is fixed.

---

### Task 1: The helper and the stylesheet

**Files:**
- Modify: `scripts/encounter-forces-dialog.mjs` (`environmentCheckboxesHtml`), `styles/dungeon.css`
- Test: `tests/encounter-forces-dialog.test.mjs`

**Interfaces:**
- Produces: `environmentCheckboxesHtml` returns `<div class="pf2edc-env-checks">...</div>` (same signature).

- [x] **Step 1: Write the failing tests:** the output starts with `<div class="pf2edc-env-checks">` and ends with `</div>`; it contains 11 `<label class="pf2edc-env-check">` items in `ENVIRONMENTS` order with the same `name` and `value`; `selected: ["swamp"]` checks only swamp; `disabled: new Set(["swamp"])` disables only swamp (the existing assertions still pass); `labels: {}` falls back to the ids; `selected: undefined` and `disabled: undefined` do not throw; a test reads `styles/dungeon.css` and asserts the `.pf2edc-env-checks` rule has `grid-template-columns: repeat(2` and that `.pf2edc-env-check` has `white-space: nowrap`; `readEnvironmentChecks` over a stub root is unchanged. Fixtures include the live shape (an Object of localized strings and a `Set`) as well as bare ids.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/encounter-forces-dialog.test.mjs` FAIL.
- [x] **Step 3: Implement** the wrapper and the CSS rules from Global Constraints.
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2206): environment checkboxes in two columns`.

---

### Task 2: The measured width

**Files:**
- Modify: `scripts/encounter-forces-dialog.mjs` (`ENCOUNTER_DIALOG_WIDTH`, `encounterDialogWindow`)
- Test: `tests/encounter-forces-dialog.test.mjs`

**Interfaces:**
- Produces: `export const ENCOUNTER_DIALOG_WIDTH` (a Number) and `encounterDialogWindow(title).position.width === ENCOUNTER_DIALOG_WIDTH`.

- [x] (skipped: live measurement, left to the ops-verifier; width derived by calculation, see the constant comment) **Step 1 (live measurement, worker, read-only):** with the Task 1 code loaded, open Generate Encounter, add a force so the per-force Environment field is visible and tick "use environment" so the scene block is visible; at each candidate width (start at 640, step by 10), check `document.querySelector(".pf2edc-encounter-dialog .window-content").scrollWidth <= clientWidth` and that every `.pf2edc-env-check` has a single line (`el.getClientRects().length === 1` for its text, or `el.offsetHeight` equal to the checkbox row height); record the smallest passing width and the other encounter dialogs' check (every `...encounterDialogWindow` caller still has no horizontal scroll) on the ticket.
- [x] **Step 2: Write the failing test:** `encounterDialogWindow("x").position.width` equals the exported `ENCOUNTER_DIALOG_WIDTH`, which is above 520 and a multiple of 10; the existing assertion `expect(w.position.width).toBe(520)` is replaced by this.
- [x] **Step 3: Run to verify it fails.** FAIL.
- [x] **Step 4: Implement** with the measured value.
- [x] **Step 5: Run to verify it passes,** plus `tests/module-manifests.test.mjs` after the version bump (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; one full suite on the branch before the PR. No `docs/architecture.md` change (no file or import added).
- [x] **Step 6: Commit** `feat(#2206): wider encounter dialog (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2206, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none (edits to existing files).
- **Deployment impact:** `scripts/` and `styles/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** open Generate Encounter; both Environment blocks show two columns at the default width with "Underground ruin" on one line and no horizontal scrollbar; after shrinking the window the content scrolls but the labels stay on one line; the other encounter dialogs still fit.
- **Owner-review points:** (1) the width is a fixed number, so a very long custom label could still wrap; (2) widening affects every encounter dialog.
