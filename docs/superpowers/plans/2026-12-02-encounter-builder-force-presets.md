# Encounter Builder Force Presets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the GM save the Generate Encounter dialog's **forces** under a name in a per-world library and later **Load** (replace) or **Add forces** (append) them, with Save as, Rename and Delete, all inside the builder dialog.

**Architecture:** A pure `scripts/force-presets.mjs` (tolerant library read, save/rename/delete, `replaceForces`, `appendForces`) with no Foundry globals; one world setting `encounterForcePresets` registered in `scripts/module.mjs`; a Presets row wired into `chooseEncounterForces` in `scripts/encounter-forces-dialog.mjs` with thin DOM glue and DialogV2 prompt/confirm dialogs.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 `DialogV2` and `game.settings`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-encounter-builder-force-presets-design.md`

## Global Constraints

- **Existing facts (verified):** `chooseEncounterForces({ api, scene, partySize })` keeps `let forces = [defaultForce(0)]` and `nextIndex`, renders forces via `forceSectionHtml`, reads them with `readForcesFromForm`, and returns `{ difficulty, forces, ... }`; `normalizeForce`, `defaultForce`, `equalShares(n)` live in `encounter-forces-dialog.mjs`; force ids are `f1`, `f2`, ... by position; world settings are registered with `game.settings.register(MODULE_ID, key, { scope: "world", config: false, type: Object, default })` in `module.mjs` (e.g. `roomKindTimeCosts`, ~line 184); the dialog uses `foundry.applications.api.DialogV2` (`DialogV2.wait`; use `DialogV2.prompt`/`DialogV2.confirm` for name and confirmation prompts).
- **Storage:** setting `encounterForcePresets`: `scope: "world"`, `config: false`, `restricted: true`, type Object, default `{ version: 1, presets: [] }`; shape `{ version: 1, presets: [{ id, name, forces: [Force] }] }`. `id` is a generated unique string (`crypto.randomUUID()` with a counter fallback, injected for tests); `name` is trimmed, non-empty and unique case-insensitively. Forces are stored after `normalizeForce`, with any `region:` placement coerced to `{ mode: "nearParty" }`. A missing, non-object, wrong-version or malformed setting reads as an empty library; one malformed preset is skipped and logged (`console.warn`), the rest load. Unknown force fields are ignored on load and defaults fill missing ones (forward-compatible with #1222 `pinned`, #1225 `retaliation`, #1226 `tier`, which pass through `normalizeForce` once merged; the preset module never lists force fields itself).
- **Pure API (`force-presets.mjs`):** `readLibrary(raw) -> { version, presets }`; `savePreset(library, name, forces, { overwrite, makeId }) -> { library, status }` (status `"saved" | "exists" | "invalid"`; `exists` when the name collides case-insensitively and `overwrite` is false; with `overwrite` the colliding preset keeps its id and gets the new forces); `renamePreset(library, id, newName) -> { library, status }` (`"saved" | "exists" | "invalid"`; renaming to its own name differing only in case is allowed); `deletePreset(library, id) -> library`; `replaceForces(preset) -> Force[]` (ids `f1..fn`, placement already reset); `appendForces(currentForces, preset) -> Force[]` (new ids continue after the current max numeric suffix so they cannot collide, other fields kept, every share (current and new) set to `equalShares(current.length + preset.forces.length)`; empty preset -> returns `currentForces` unchanged). All functions are pure and never mutate inputs. `normalizeForce`/`equalShares` are **passed in or imported from the dialog module** -- to keep `force-presets.mjs` free of Foundry globals and avoid a cycle, import them from `encounter-forces-dialog.mjs` only if that file has no top-level Foundry-global access; otherwise move `normalizeForce`, `defaultForce` and `equalShares` to a new `scripts/encounter-force-model.mjs` re-exported by the dialog module (decide by reading the file's top level in Task 1; note the decision in the commit).
- **Dialog:** a **Presets** row above the force list: a select of preset names plus buttons **Load**, **Add forces**, **Save as...**, **Rename**, **Delete**. Load replaces all forces (confirm first when the current forms differ from the dialog's defaults -- deep-equal `readForcesFromForm` output against `[defaultForce(0)]`); Add forces appends via `appendForces` and shows a note that shares were reset to equal; Save as... prompts for a name, saves the current forms read through `readForcesFromForm`, and asks before overwriting an existing name; Rename and Delete act on the selected preset (Delete confirms); the select, Load, Add, Rename and Delete are disabled when the library is empty; Save as... is always enabled; after any change the force list re-renders from the new `forces` array through the existing render path (reuse `nextIndex` reset: set `nextIndex = forces.length`). Writes use `game.settings.set`; a failure shows `ui.notifications.error` and leaves the dialog's forces unchanged. Controls are shown to GMs only. Strings in `lang/en.json` under `PF2EDC.Encounter.Presets.*` (Label, Load, Add, SaveAs, Rename, Delete, NamePrompt, NameExists, NameInvalid, OverwriteConfirm, DeleteConfirm, LoadConfirm, AddNote, SaveFailed, Saved).
- **Not saved:** difficulty, party size, scene options (decision 3). Region placement saved as near party (decision 4). No auto-save (decision 6).
- **Out of scope:** export/import/sharing, built-in presets, a browser outside the builder, presets for dungeon-room encounters.
- **Architecture impact:** adds `scripts/force-presets.mjs` (and possibly `scripts/encounter-force-model.mjs`), imported by `encounter-forces-dialog.mjs` -- run the `update-architecture-docs` skill in the same PR (Task 3).
- **Deployment impact:** none beyond Foundry's normal module reload (module code and `lang/` only; no `tools/agent-service/` change; no `ops` ticket).
- **Sequencing:** land last of the builder group (#1222 -> #1226 -> #1225 -> #1223): presets store whatever fields `normalizeForce` yields, so `pinned` (#1222), `tier` (#1226) and `retaliation` (#1225) round-trip automatically once merged; Task 1's round-trip test uses an extra unknown field so it passes either way, and a second test is added **only if** those fields exist at implementation time. #1222's pins must be saved with the force (they live in the force object).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.48 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A hand-edited or corrupted setting (string, array, wrong version, one preset with `forces: "x"`) never throws: empty library or that one preset skipped (Task 1 test).
- Names: leading/trailing whitespace trimmed, empty rejected, `"Undead"` vs `"undead"` collide, rename to a colliding name rejected (Task 1 tests).
- Add forces onto a dialog with `f1`..`f3` gives new ids `f4`.. and shares equal for the new total, including a total that does not divide 100 (3 forces: shares sum to 100) (Task 1 test).
- A preset with zero forces: Load leaves the dialog with one default force, Add is a no-op (Tasks 1-2 tests).
- Settings write failure leaves the in-dialog forces untouched (Task 2 test).

---

### Task 1: Pure library module

**Files:**
- Create: `scripts/force-presets.mjs`; possibly `scripts/encounter-force-model.mjs` (see Global Constraints)
- Test: `tests/force-presets.test.mjs` (new)

**Interfaces:**
- Produces the Pure API listed in Global Constraints.

- [x] **Step 1: Write failing tests**: `readLibrary` with missing, string, array, wrong-version and mixed good/bad lists; `savePreset` new, whitespace trim, empty name -> `invalid`, case-insensitive duplicate -> `exists`, overwrite keeps id; region placement reset to `nearParty`; `renamePreset` valid/duplicate/empty/case-only change; `deletePreset`; `replaceForces` ids `f1..fn`; `appendForces` id continuity, share rebalance for totals 2, 3, 7 (sum 100 each), empty preset no-op; round trip of a force carrying an unknown extra field is dropped and defaults fill missing fields; inputs not mutated.
- [x] **Step 2: Run** `npx vitest run tests/force-presets.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the module per Global Constraints.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1223: pure force preset library"
```

---

### Task 2: Setting and dialog controls

**Files:**
- Modify: `scripts/module.mjs` (register the setting), `scripts/encounter-forces-dialog.mjs` (Presets row, handlers), `lang/en.json`, the module stylesheet (row layout; find where `pf2edc-force-*` rules live)
- Test: `tests/encounter-forces-dialog.test.mjs` (extend)

**Interfaces:**
- Consumes: Task 1's API. Produces `presetsRowHtml({ library, labels, isGM }) -> string` and `presetControlState(library) -> { hasPresets: boolean }` (pure, for tests), plus handler glue using injected `{ getLibrary, setLibrary, prompt, confirm, notify }` so tests need no Foundry.

- [ ] **Step 1: Write failing tests**: the row renders only for GMs; disabled flags with an empty library (select, Load, Add, Rename, Delete disabled; Save as enabled); preset names HTML-escaped; handler tests with injected deps -- Load replaces forces (confirm asked only when forms differ from defaults), Add appends and sets the note, Save as prompts, asks overwrite on a duplicate, Delete confirms, a `setLibrary` rejection notifies and leaves `forces` unchanged, loading an empty preset leaves one default force; setting default is `{ version: 1, presets: [] }`.
- [ ] **Step 2: Run** `npx vitest run tests/encounter-forces-dialog.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints; reuse the dialog's existing re-render path.
- [ ] **Step 4: Run** `npx vitest run tests/force-presets.test.mjs tests/encounter-forces-dialog.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts lang styles tests
git commit -m "#1223: presets row in the encounter builder"
```

---

### Task 3: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new file(s) and edges).
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1223: docs and version for force presets"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). Save a two-force preset; reopen the builder; Load it (forces replaced, shares intact); Add it onto a one-force dialog (ids reassigned, shares equal); rename; delete; confirm persistence across a world reload and that a pinned creature (if #1222 has merged) round-trips.

## Self-review

- Spec coverage: storage and tolerant read (Task 1); name rules, overwrite, region reset (Task 1); replace/append semantics (Task 1); dialog row, confirmations, disabled states, failure handling, GM-only (Task 2); localization (Task 2); architecture docs (Task 3).
- Deviations (planning-time): the model helpers may move to `encounter-force-model.mjs` if the dialog module touches Foundry globals at load, decided in Task 1; handlers take injected deps for testability; the `restricted: true` flag is carried over verbatim from the spec.
- Names consistent: `readLibrary`, `savePreset`, `renamePreset`, `deletePreset`, `replaceForces`, `appendForces`, `presetsRowHtml`, `presetControlState`, setting `encounterForcePresets`, keys `PF2EDC.Encounter.Presets.*`.
