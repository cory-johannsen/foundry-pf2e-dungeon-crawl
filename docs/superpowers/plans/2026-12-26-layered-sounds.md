# Layered Sounds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A slot can carry up to 4 extra sound layers (each its own pool, offset and volume) that play on top of the slot's existing base pick; the GM edits them in the Sound Preview window and from the Library tab, and the export carries them for the index tool.

**Architecture:** A new world setting `soundLayers` (`{ slotKey: [ { pool: [paths], offsetMs, volume } ] }`, registered next to `soundOverrides`, `module.mjs:723`); a new leaf `scripts/sound-layers.mjs` (`validateLayers`, `playLayers`); `playSlot` (`scripts/dungeon-sound.mjs:279`) calls `playLayers` after the base pick on BOTH of its paths (the no-await bundled fast path at ~283 and the `resolveSlot` path at ~290). `soundOverrides` and `validateOverrides` stay untouched.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, `tools/sound-index.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-layered-sounds-design.md` (Refs #3922, #2120, #3920, #3857, #2474).

**Depends on:** #3920 (the Library tab, planned, itself `blocked` on #3857) for the "Add as layer" button and the shared row partial; #3857 (durations) transitively. The editing part and playback do not need them, but they share `templates/sound-preview.hbs` and `sound-preview-app.mjs`, so this ticket merges after #3920 and carries `blocked` until then (the dispatcher unblocks it).

## Global Constraints

- **Storage:** `soundLayers`: world scope, `config: false`, type Object, default `{}`. At most 4 extra layers per slot. The existing pool (override or default) is the base layer.
- **Playback (`playLayers(slotKey, opts)`):** after the base pick, for each layer: pick one path from that layer's pool at random (alternatives within a layer), check it exists (`makeExistsCache` / `exists`, as `resolveSlot` does) and play it through `playSound` after `offsetMs` at the layer's `volume` with the SAME `broadcast` rule as the base (`opts`). A layer whose files do not exist is silently skipped, never replaced by a default, and never blocks or delays the base sound. Never throws; `playSlot`'s return value is unchanged (the base's).
- **Limits (`validateLayers(raw)` returns `{ layers, problems }`, like `validateOverrides`):** offset 0 to 2000 ms (default 0), volume 0.1 to 1 (default `SOUND_VOLUME`, 0.7); out-of-range values are clamped and listed as problems; a fifth layer is refused (dropped, listed); each layer pool uses the existing size cap `MAX_POOL_SIZE` and `isAllowedSoundPath`; an unknown slot key is dropped.
- **Timers:** each offset timer is cleared if the world or window closes (Task 1 confirms the hook); `AudioHelper.play` with broadcast must keep each layer's own volume for remote clients (Task 1 confirms against `audio.mjs:10`).
- **Editing (Sound Preview window):** an overridden slot's row gets a Layers section: "Add layer" and, per layer, its pool list (Play, Remove), an offset field and a volume field. GM edits; a non-GM sees them read-only. "Reset slot" and "Clear all" clear the layers too. All writes go through the window's existing `#change` path (GM-only rule, validation, setting write).
- **Library (#3920):** each Library row's assign controls gain "Add as layer" with a layer picker ("Layer 1".."Layer 4" or "New layer"); the row's marks show a layered use as `layer: slot` (extend the shared `derivedMarks` of `scripts/sound-marks.mjs` with a `layers` input; the tool and window stay one function).
- **Export / tool:** "Export overrides" (`sound-preview-app.mjs:269`) writes a `layers` key beside the slot map (**found in the code:** the export is today a flat `{ slot: pool }` object that the tool reads as the overrides map, `tools/sound-index.mjs:78`, so the tool must treat the top-level key `layers` specially and an export without it still reads as before); the tool marks a layered file `override: slot (layer N)`.
- **Duration (#3857):** each layer's samples render through the shared row partial so durations show.
- **Specifier's calls (flagged for the owner in the PR body):** a layer with no existing file is silent rather than falling back; the offset applies on the triggering client, then each layer broadcasts at its own moment.
- **Left out:** layered defaults, ducking, effects, per-layer broadcast control, looping, ordering by the previous layer's end. `dungeon-combat.mjs` not edited. Agents never bump `module.json`. Deployment impact: world reload (module code, a template, `lang/`, and `tools/` for the export).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| `soundLayers` | world setting Object `{ slotKey: [ { pool: string[], offsetMs: number, volume: number } ] }` | this plan; written only through the window |
| `soundOverrides` | `{ slot: [paths] }` validated by `validateOverrides` (`sound-slots.mjs:318`) | existing |
| pick | `playSlot(slotKey, opts)` with `opts = { volume?, broadcast? }` (`dungeon-sound.mjs:279`) | the code |
| export file | flat `{ slot: pool }` plus the new `layers` key | sound-preview-app.mjs:269, tools/sound-index.mjs:78 |

## Review Focus

- A slot with no layers plays exactly as before (no extra timers, same return value, same calls); both `playSlot` paths play the layers.
- A layer pool entirely missing files is skipped and the base still plays on time; offset timers do not outlive the world.
- Out-of-range offset and volume are clamped and reported; a fifth layer is refused; an invalid path is dropped.
- Reset and Clear all remove layers; export then import (and the tool) round-trips them; an old export without `layers` still works.
- A non-GM cannot edit or assign.

## File Structure

- Create `scripts/sound-layers.mjs`, `tests/sound-layers.test.mjs`.
- Modify `scripts/module.mjs` (the setting registration), `scripts/dungeon-sound.mjs` (`playSlot`), `scripts/ui/sound-preview-app.mjs`, `templates/sound-preview.hbs`, the Library module and template of #3920, `scripts/sound-marks.mjs`, `tools/sound-index.mjs` and `tools/lib/sound-derived.mjs`, `lang/en.json`, `tests/dungeon-sound*.test.mjs`, `tests/sound-preview-app.test.mjs`, `tests/sound-index*.test.mjs`, `docs/architecture.md` / `GROUPS`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read `audio.mjs` `playSound` and confirm with the ops-verifier (read-only, live) that `AudioHelper.play` with `recipients`/broadcast keeps each call's own volume for remote clients; find the hook the module already uses for world close or window close (`close` of the app, `Hooks.once("closeGame"...)` or none) to clear the offset timers; confirm the `makeExistsCache` / `exists` instance `dungeon-sound.mjs` uses so `playLayers` shares it; read how the window's `#change` writes `soundOverrides` so the layers writes follow it; check `module.mjs` registration conventions for the new setting (module-load test: no `game` read at load).

### Task 2: Validation, playback and the setting

**Files:** Create `scripts/sound-layers.mjs`, `tests/sound-layers.test.mjs`; Modify `scripts/module.mjs`, `scripts/dungeon-sound.mjs`.

**Interfaces:**
- Produces: `MAX_LAYERS = 4`, `validateLayers(raw): { layers, problems }`, `getSoundLayers(): Record<string, Layer[]>` (like `getSoundOverrides`, `{}` on error), `playLayers(slotKey, layers, { exists, rng, play, broadcast, setTimeoutFn }): void`.

- [ ] **Step 1: Write the failing tests** (a world setting with overrides and layers, fake timers): a slot with no layers plays exactly as before; a slot with two layers plays three sounds, each layer from its own pool, at the given offsets and volumes; a missing layer file is skipped and the base still plays at once; out-of-range offset and volume are clamped and reported; a fifth layer is refused; an invalid or disallowed path is dropped; both `playSlot` paths (bundled fast path and `resolveSlot` path) play layers; the broadcast flag reaches each layer; timers are cleared on teardown.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-layers.test.mjs tests/dungeon-sound.test.mjs tests/dungeon-sound-slots.test.mjs tests/sound-slots.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (imports `sound-slots.mjs` and `audio.mjs` only), register the setting beside `soundOverrides` and call `playLayers` from both `playSlot` paths.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test, `tests/human-combat-sound-hook.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.

### Task 3: The window, the Library button, export and the tool

**Files:** Modify the window, templates, Library, `sound-marks.mjs`, the tool and `lang/en.json`.

**Interfaces:**
- Produces: window actions `addLayer`, `removeLayer`, `setLayerField`, `removeFromLayer`, `addAsLayer`; `derivedMarks(gamePath, { overrides, layers, tables })` extended with `layers: ["slot (layer N)"]`.

- [ ] **Step 1: Write the failing tests:** the Layers section renders per layer (pool rows through the shared partial, offset and volume fields) only for an overridden slot, read-only for a non-GM; the actions call the existing `#change` path and write `soundLayers`; "Reset slot" and "Clear all" clear layers; the Library "Add as layer" with a picked layer and with "New layer" (refused beyond 4); export contains `layers` and import round-trips; the tool reads an export with `layers` and marks `override: slot (layer N)`, and an old export without it is unchanged; `derivedMarks` agrees through the tool and the window; a non-GM gets no layer controls.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-preview-app.test.mjs tests/sound-library.test.mjs tests/sound-marks.test.mjs tests/sound-index-derived.test.mjs tests/sound-index-cli.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the window section and actions, the Library button and picker, the `layers` export key and the tool's reading, the `derivedMarks` extension and the `lang/en.json` keys.
- [ ] **Step 4: Run to verify pass:** the same files, the lang tests, the cycle check and the scan guards. Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (the new leaf, `dungeon-sound.mjs` import, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope):** in a scratch world configuration, add two layers to one slot in the window, trigger the event from the preview Play: three sounds at the offsets; a layer with a missing file is silent; reset clears the layers; export shows `layers`. Restore the settings afterwards.
- [ ] **Step 7: Commit** `git commit -m "feat(#3922): layered sounds for an event"` (one commit per task is fine).

## Gate

- Targeted tests, the module-load test, the lang tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6, settings restored); the ticket goes to `verification`.

## Self-review

- Spec coverage: storage and limits (Task 2); playback and skip rules (Task 2); window editing, reset and read-only (Task 3); Library button and `layer: slot` marks (Task 3); export key and tool marks (Task 3); durations through the shared partial (Task 3); Task 1's timer and broadcast-volume checks; the spec's seven tests (Tasks 2, 3).
- Found beyond the spec: `playSlot` has two play paths (a no-await bundled fast path and the `resolveSlot` path), so layers must hook both; the export is a flat slot map the tool reads as overrides, so the `layers` key needs special handling and backward compatibility; the ticket sits behind #3920 and #3857 on the same template and class (`blocked`).
- Left to code reads at implementation: Task 1's answers.
- Types: `validateLayers`, `getSoundLayers`, `playLayers`, `MAX_LAYERS` and the five action names are the same in every task.
