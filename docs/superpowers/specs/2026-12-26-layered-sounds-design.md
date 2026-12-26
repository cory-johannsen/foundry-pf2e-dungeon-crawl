# Layered sounds for an event (#3922)

Refs #3922, #2120, #3920, #3857, #2474. Date 2026-12-26.

## How the pick works today (confirmed in the code)

`playSlot` (`scripts/dungeon-sound.mjs`) takes the slot's saved pool (`soundOverrides`) or its defaults, picks one file at random, checks that it exists (trying the others if not), then falls back to the bundled default (`resolveSlot` in `scripts/sound-slots.mjs`). It plays exactly one sound, so a pool means alternatives. A critical hit plays only the shared `strikeCriticalHit` sting, not the weapon hit sound as well.

## Design (owner approved 2026-12-26)

1. **Storage.** A new world setting `soundLayers`: `{ slotKey: [ { pool: [paths], offsetMs, volume } ] }`, at most 4 layers per slot. `soundOverrides` and its validator stay untouched, so existing pools, import and export keep working. The existing pool is the base layer; extra layers sit on top of whatever the base resolves (an override or the default).
2. **Playback.** `playSlot` plays the base pick exactly as today, then for each extra layer picks from that layer's own pool (alternatives within a layer, as now) and plays it after `offsetMs` at the layer's volume. A layer whose files do not exist is silently skipped, never replaced by a default, and never blocks the base sound. Each layer goes through `playSound` with the same broadcast rule as the base.
3. **Limits.** Offset 0 to 2000 ms (default 0, together); volume 0.1 to 1 (default the current `SOUND_VOLUME`, 0.7); at most 4 extra layers; each layer pool uses the existing size cap and the allowed-prefix rule. Out-of-range values are clamped and listed as problems, as `validateOverrides` does.
4. **Editing, in the Sound Preview window.** An overridden slot's row gets a Layers section: "Add layer", and for each layer its own pool list (Play, Remove), an offset field and a volume field. A GM edits; a non-GM sees them read-only. "Reset slot" clears the layers too.
5. **With the library (#3920).** The Library row's assign controls gain a third button, "Add as layer", with a layer picker ("Layer 1" to "Layer 4", or "New layer"). The row's marks show a layered use as `layer: slot`.
6. **With the tool.** "Export overrides" gains a `layers` key. The sound-index tool reads it and marks a layered file `override: slot (layer N)`, so the index shows every use.
7. **Duration (#3857)** shows on each layer's samples through the same shared row partial.

## My calls (flagged for the owner)

A layer with no existing file is silent rather than falling back. The offset applies on the client that triggers the event, then each layer broadcasts at its own moment.

## Left out

Shipping any layered default (the owner configures them), ducking, effects such as reverb, per-layer broadcast control, looping, and ordering layers by the previous layer's end.

## Plan Task 1

Check that the layers' timers are cleared if the window or world closes, and that `AudioHelper.play` with broadcast keeps each layer's own volume for remote clients.

## Tests (live-shaped)

A world setting with overrides and layers:

- a slot with no layers plays exactly as before;
- a slot with two layers plays three sounds, each layer from its own pool, at the given offsets and volumes (fake timers);
- a missing layer file is skipped and the base still plays;
- out-of-range offset and volume are clamped and reported;
- a fifth layer is refused;
- reset clears the layers, and export and import round-trip them;
- a non-GM cannot edit.

## Architecture impact

A new leaf `scripts/sound-layers.mjs` (validate and play) and an edit to `playSlot` in `scripts/dungeon-sound.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code, a template and `lang/`; `tools/` for the export).
