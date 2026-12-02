# Advanced Encounter Builder: Save and Reuse Force Presets

**Issue:** #1223 — save and reuse multi-force builder presets.

**Builds on:** #1083 (`docs/superpowers/specs/2026-10-10-advanced-encounter-builder-design.md`), `scripts/encounter-forces-dialog.mjs` (`defaultForce`, `normalizeForce`, `equalShares`, `forceSectionHtml`, `readForcesFromForm`, `chooseEncounterForces`), `scripts/module.mjs` (`game.settings.register`). Related: #1222 (adds `pinned` to a force; `docs/superpowers/specs/2026-12-02-encounter-builder-pinned-creatures-design.md`).

**Status:** Approved. Scope decided in a foreground session with the owner on 2026-12-02 (see "Resolved decisions").

## Summary

The GM can save the builder's current **forces** under a name and reload them later. Presets form a **per-world library of encounter types** (for example "Undead hostile to all + goblin patrol"), reusable at any difficulty and party size. A preset can **replace** the dialog's forces or be **added** to them.

## Investigation findings

- `chooseEncounterForces` returns the difficulty, a list of plain-JSON forces and the custom-scene options. A force is `{ id, name, hostility, share, filters, placement }`; `normalizeForce` already coerces arbitrary input into that shape.
- The module persists world data in `game.settings` (`scripts/module.mjs`); there is no preset or library store of any kind yet.
- Force ids are `f1`, `f2`, … assigned by position; shares must total 100 (`validateShares`); `equalShares(n)` gives an equal split.
- Placement `region:<id>` refers to a region of one scene and means nothing in another.
- #1222 adds `pinned`; #1224, #1225 and #1226 may add further per-force fields. A preset format must survive such additions.

## Resolved decisions

1. **Purpose:** a reusable library of encounter types, per world (owner).
2. **Storage:** one GM-only, world-scoped setting. (Implementer's call, for the reasons below.)
3. **Contents:** forces only. Difficulty, party size and scene options are chosen per use. (Proposed, approved.)
4. **Region placement** is saved as "near party". (Proposed, approved.)
5. **Load replaces** the dialog's forces; **Add forces appends** the preset's forces, reassigns ids and resets the shares of all forces to an equal split. (Owner chose both modes.)
6. **Management lives in the builder dialog:** save, load, add, rename, delete. No auto-save.

## Approaches considered

- **World setting (chosen).** One JSON value; travels with the world; no new document types; trivially testable as a pure module.
- **Journal entry or compendium per preset.** Browsable outside the builder but adds permissions, document lifecycle and a second UI. Rejected as more than a library needs.
- **Client-scoped setting.** Per user, not per world; contradicts the owner's requirement.

## Design

### Storage

Setting `encounterForcePresets` (`scope: "world"`, `config: false`, `restricted: true`, type Object, default `{ version: 1, presets: [] }`):

```
{ version: 1, presets: [ { id, name, forces: [Force, ...] } ] }
```

- `id` is a generated unique string; `name` is trimmed, non-empty and unique case-insensitively.
- Forces are stored after `normalizeForce`, with `placement` coerced to `{ mode: "nearParty" }` whenever its mode is a `region:` placement.
- A missing, non-object, wrong-version or malformed setting reads as an empty library. A single malformed preset is skipped and logged; the rest still load.
- Unknown force fields are ignored on load, and defaults fill missing ones, so presets saved today still load after #1222/#1224/#1226 add fields. `pinned` (#1222) is saved and restored once that field exists.

### Pure module `scripts/force-presets.mjs`

Pure and unit-tested; no Foundry globals.

```js
readLibrary(raw) → { version, presets }          // tolerant read
savePreset(library, name, forces, { overwrite }) → { library, status }  // status: "saved" | "exists" | "invalid"
renamePreset(library, id, newName) → { library, status }
deletePreset(library, id) → library
replaceForces(preset) → Force[]                  // ids f1..fn, region placement already reset
appendForces(currentForces, preset) → Force[]    // new ids continue after the current max, all shares set to equalShares(total)
```

`appendForces` assigns ids that cannot collide with the current forces, keeps each force's other fields, and recomputes every share with `equalShares(currentForces.length + preset.forces.length)`. A preset with no forces is a no-op.

### Dialog (`chooseEncounterForces`)

A **Presets** row above the force list:

```
Presets: [ Undead + goblin ambush ▾ ]  [Load] [Add forces] [Save as…] [Rename] [Delete]
```

- **Load** replaces all forces. If the current forces differ from the dialog's defaults it asks for confirmation first.
- **Add forces** appends via `appendForces` and shows a note that shares were reset to equal.
- **Save as…** prompts for a name and saves the form's current forces (read through `readForcesFromForm`). A name that already exists asks before overwriting.
- **Rename** and **Delete** act on the selected preset; Delete asks for confirmation.
- The select, Load, Add, Rename and Delete are disabled when the library is empty; Save as… is always enabled.
- Writes go through `game.settings.set`; a failure shows a notification and leaves the dialog unchanged.
- Only GMs see the controls (the builder is already GM-only). All strings are localized in `lang/en.json`.

## Error handling

- Malformed storage → empty library; malformed single preset → skipped and logged.
- Empty or duplicate names are rejected with a message, never silently overwritten.
- A failed settings write notifies the GM and does not change the in-dialog forces.
- A loaded preset passes through `normalizeForce`, so a hand-edited setting cannot produce an invalid force.

## Testing

- **`force-presets.mjs` (pure):** `readLibrary` with missing, wrong-version and malformed input and a mixed good/bad list; `savePreset` new, duplicate name (case-insensitive), overwrite, empty name; region placement reset; `renamePreset` and `deletePreset`; `replaceForces` ids; `appendForces` id continuity, share rebalancing for several totals, empty preset no-op; round trip of a force carrying unknown extra fields; forward compatibility (a stored preset missing newer fields loads with defaults).
- **Dialog helpers:** disabled state with an empty library; overwrite and delete confirmation decisions.
- **Live verification:** save a two-force preset, reopen the builder, Load it (forces replaced, shares intact), Add it onto a one-force dialog (ids reassigned, shares equal), rename, delete, and confirm persistence across a world reload.

## Architecture impact

Adds `scripts/force-presets.mjs`, imported by `scripts/encounter-forces-dialog.mjs`. The plan includes running the `update-architecture-docs` skill in the same PR.

## Deployment impact

None. Foundry module code only (`scripts/`, `lang/`); no agent-service container, image or host changes. Installed copies pick it up through the `module.json` version bump.

## Out of scope

- Exporting, importing or sharing presets between worlds or GMs.
- Seeded or built-in example presets.
- Saving difficulty, party size or scene options in a preset.
- A preset browser outside the builder dialog.
- Presets for the dungeon-room encounter path.

## Left to the plan

The id generator for presets; the exact dialog markup and prompts (DialogV2 prompt for names, confirm dialogs); whether the dirty-forces check compares against defaults by deep equality; the localization keys.
