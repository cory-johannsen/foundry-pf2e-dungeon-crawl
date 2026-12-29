# Sound Pack Maps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A supported sound module that ships `sound-map.json` (declared in its `module.json`) has its mapped sounds added to the default pools of the slots it names, as soon as it is installed and active. Saved overrides still win.

**Architecture:** A new leaf `scripts/sound-pack-maps.mjs` validates and expands a module's map (folders are browsed with the picker's rules), caches `{ slotKey: [paths] }` per module at `ready`, and answers `mappedPool(slotKey)`. `resolveSlot` and `playSlot` (`dungeon-sound.mjs`) use the default pool plus the mapped paths; the preview window and `derivedMarks` show them. With no supported module, behaviour is exactly today's.

**Tech Stack:** Foundry VTT 14, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-sound-pack-maps-design.md` (Refs #4172, #4165, #2120, #2474).

**Depends on:** none (#4165's folder shortlist is independent; the plan touches neither `SHORTLIST` nor `SLOT_DEFAULTS`).

## Global Constraints

- **Public repo:** no third-party file or folder name in code, tests, docs or commits; every fixture is `modules/fake-pack/...`. Writing the real `sound-map.json` and the `module.json` flag is the owner's work in the sounds repo and is out of scope.
- **Map format (version 1):** `{ "version": 1, "slots": { "<slotKey>": ["<path in the module>", ...] } }`, declared in the module's `module.json` as `flags["pf2e-dungeon-crawl"].soundMap = "sound-map.json"`. An entry is a file (audio extension) or a folder (last segment without an extension).
- **Validation (`validateSoundMap`, pure, mirrors `validateOverrides`):** unknown slot keys (not in `SLOT_DEFAULTS`), paths that leave `modules/<id>/`, `..`, `//`, backslashes, bad extensions and non-lists are dropped with a problem line; a wrong `version` or a non-object is fatal and the map is ignored. Stored paths are full game paths `modules/<id>/<path>` and pass `isAllowedSoundPath` (folders pass `isAllowedSoundFolder`).
- **Expansion:** a folder entry is browsed with the picker's `collectFiles` rules (audio files only, down to `MAX_BROWSE_DEPTH`, at most `MAX_CANDIDATES_PER_FOLDER` per folder); a slot pool is at most `MAX_POOL_SIZE` (40) paths after expansion, the first 40 in file order kept with a problem line.
- **Recognition:** at `ready`, each active module that declares the flag and whose `modules/<id>/` prefix is in `ALLOWED_PREFIXES` is read; a failed fetch or browse skips that module with a log line, never throws; an inactive or absent module contributes nothing.
- **Combining:** effective default pool = `SLOT_DEFAULTS[slot]` + the mapped paths of every supported module, de-duplicated, defaults first. The bundled file stays in the pool (the specifier's call, flagged for the owner). Slots with an empty default (named reactions, conditions, spell-cast categories) get only mapped sounds. Two modules mapping one slot are unioned.
- **Overrides win:** a saved `soundOverrides` pool and layers replace the pool exactly as today; mapped files are existence-checked like any pack path (a deleted file falls to the next, then the bundled fallback); `playSlot`'s all-bundled shortcut applies only when the slot has no mapped sounds.
- `scripts/dungeon-combat.mjs` is not touched. New `module.mjs` lines obey the module-load test (no `game` or socket read at load; the `ready` handler reads them). The leaf imports no combat module (#2388). Agents never bump `module.json` versions.
- Architecture impact: one new leaf, imported by `dungeon-sound.mjs`. Deployment impact: world reload (module scripts only).

## Live data shape

| Field read | Live shape | Compendium / on-disk shape | How checked | Fixture |
|---|---|---|---|---|
| Supported module | `game.modules.get(id)` is a Collection entry with `.active` (boolean) and `.flags` (the manifest's `flags` object) | the module's `module.json` | Task 1 (read-only live query by the ops-verifier) | Task 2 gives one fixture the live object (`flags` nested under `"pf2e-dungeon-crawl"`, `active` boolean) and one a plain `{ id, active, flags }` |
| Folder listing | `FilePicker.browse("data", folder)` resolves `{ files: [paths], dirs: [paths] }`, paths URL-encoded | injected `browse` in tests | the preview app's own `defaultBrowse` and its tests | Task 2 uses encoded and plain names |
| Map file | fetched JSON at `modules/<id>/<soundMap>` | the same | the pin loaders' fetch pattern (`loadDefendOurUnionPin`) | Task 2 injects `fetchJson` |
| Slot keys | keys of `SLOT_DEFAULTS` (includes empty-pool slots) | n/a | `scripts/sound-slots.mjs` | Task 2 |

## Review Focus

- A map naming a deleted or never-installed file: the file is existence-checked, falls to the next pool member and then the bundled fallback; no throw, one log line per slot.
- A map entry that is a huge folder: capped at `MAX_CANDIDATES_PER_FOLDER` per folder and `MAX_POOL_SIZE` per slot, in file order.
- The sounds module installed but inactive, or active with no map flag, or with a malformed map: contributes nothing and the rest of the world loads.
- A slot with a saved override: the mapped sounds do not play and the preview window shows the override as the pool.
- Percent-encoded names from the browse (`%20`): de-duplication and the `isAllowedSoundPath` check treat the same file once.

## File Structure

- Create `scripts/sound-pack-maps.mjs`: `validateSoundMap`, `collectFiles`, `expandSoundMap`, `supportedModules`, `loadSoundPackMaps`, `mappedPool`, `mappedSourceOf`, `effectivePool`, `setSoundPackMapsForTests`.
- Modify `scripts/sound-slots.mjs` (`resolveSlot`), `scripts/dungeon-sound.mjs` (`playSlot`, `soundPreviewEntries`), `scripts/ui/sound-preview-app.mjs` (its private `collectFiles`/`defaultBrowse` move to the leaf; default rows), `scripts/sound-marks.mjs` (`derivedMarks`), `scripts/module.mjs` (one `ready` line), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` (`GROUPS`, beside `sound-marks.mjs`).
- Tests: create `tests/sound-pack-maps.test.mjs`; modify `tests/sound-slots.test.mjs`, `tests/dungeon-sound-slots.test.mjs`, `tests/sound-preview-app.test.mjs`, `tests/sound-marks.test.mjs`.

### Task 1: Live shape of a supported module (read-only; the live part by the ops-verifier)

**Files:** none changed.

- [ ] **Step 1:** With a read-only REST query (foundry-rest skill; no writes), print for `pf2e-dungeon-crawl-sounds` and for `psfx`: `game.modules.get(id)?.active`, `typeof game.modules.get(id)?.flags` and the keys of `flags`. Expected: `active` is a boolean and `flags` is a plain object (it may be empty while the sounds repo has not declared the flag yet). Put the result in the PR body; if `flags` is not where the spec says, name the real path on the ticket and use it in Task 2.
- [ ] **Step 2:** Read `defaultBrowse` and `collectFiles` in `scripts/ui/sound-preview-app.mjs` and `loadDefendOurUnionPin` in `scripts/defend-our-union.mjs` to settle the fetch and browse calls Task 2 reuses. Expected: no new Foundry API is introduced.

### Task 2: The leaf

**Files:**
- Create: `scripts/sound-pack-maps.mjs`
- Test: `tests/sound-pack-maps.test.mjs`

**Interfaces:**
- Consumes: `SLOT_DEFAULTS`, `ALLOWED_PREFIXES`, `MAX_POOL_SIZE`, `MAX_CANDIDATES_PER_FOLDER`, `MAX_BROWSE_DEPTH`, `isAllowedSoundPath`, `isAllowedSoundFolder`, `AUDIO_EXT` (`sound-slots.mjs`). Imports no combat module.
- Produces:
  - `validateSoundMap(raw, moduleId): { slots: { [slot]: string[] }, problems: string[], fatal: boolean }` (pure; `slots` hold full game paths, files and folders mixed).
  - `collectFiles(folder: string, browse, depth = 0): Promise<string[]>` (the picker's rules, `browse(folder) -> { files, dirs }`).
  - `expandSoundMap(slots, browse): Promise<{ slots: { [slot]: string[] }, problems: string[] }>` (folders expanded, de-duplicated, capped at `MAX_POOL_SIZE`).
  - `supportedModules(modules): { id: string, mapFile: string }[]` (`modules` is `game.modules` or any iterable of `[id, module]`/modules with `.id`; active, flag present, prefix allowed).
  - `loadSoundPackMaps(deps?): Promise<void>` (`deps`: `modules`, `fetchJson`, `browse`, `log`; defaults are the live ones; never rejects).
  - `mappedPool(slotKey): string[]`, `mappedSourceOf(slotKey, path): string | null` (the module id), `effectivePool(defaults: string[], mapped: string[]): string[]` (defaults first, de-duplicated by decoded compare), `setSoundPackMapsForTests(cache | null)`.

- [ ] **Step 1: Write the failing tests** (all paths `modules/fake-pack/...`, a made-up `fake-pack` id added to the allowed prefixes through the test seam or `ALLOWED_PREFIXES` mock as the existing sound tests do):
  - `validateSoundMap`: a good map keeps full paths `modules/fake-pack/<path>`; each drop case yields one problem line and keeps the rest (unknown slot, `../x.wav`, a path outside the module, `//`, backslash, bad extension `x.txt`, a non-list value); `version: 2`, a string and an array are `fatal` with no slots.
  - `collectFiles`: files directly in the folder win; a folder with only sub-folders descends to `MAX_BROWSE_DEPTH`; each folder is capped at `MAX_CANDIDATES_PER_FOLDER`; a failing sub-folder is skipped; a failing first listing throws.
  - `expandSoundMap`: a folder entry becomes its files; a file entry stays; the same file by an encoded and a plain name appears once; 50 files in one slot keep the first 40 with a problem line; a folder that fails to list drops that entry with a problem line.
  - `supportedModules`: an active module with the flag and an allowed prefix is returned; inactive, no flag, a flag naming a path with `..`, and an id outside `ALLOWED_PREFIXES` are not. Both fixtures (live-shaped and plain).
  - `loadSoundPackMaps`: a good module fills the cache; a rejecting `fetchJson` skips only that module and logs; a malformed map logs its problems; two modules mapping one slot are unioned; with no supported module `mappedPool("strikeMiss")` is `[]`; it never rejects.
  - `effectivePool`: defaults first, de-duplicated; an empty default gives only the mapped paths; both empty gives `[]`.
  - `mappedSourceOf` returns the module id of a mapped path and null for a default path.
- [ ] **Step 2: Run to verify it fails.** Run: `npx vitest run tests/sound-pack-maps.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement the exports above** in the new file. `collectFiles` and `defaultBrowse` move here verbatim from `scripts/ui/sound-preview-app.mjs` (the preview app then imports them; Task 4). A header comment states: no third-party name, never throws, one cache per module.
- [ ] **Step 4: Run to verify it passes.** Same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4172): sound-pack-maps validates and expands a sound module's map`.

### Task 3: The pool and the playback

**Files:**
- Modify: `scripts/sound-slots.mjs` (`resolveSlot`, ~401)
- Modify: `scripts/dungeon-sound.mjs` (`playSlot`, ~288; imports; `soundPreviewEntries` keeps `SLOT_DEFAULTS` untouched)
- Modify: `scripts/module.mjs` (one `Hooks.once("ready", ...)` line beside `loadShieldCantripPin`, ~1014)
- Test: `tests/sound-slots.test.mjs`, `tests/dungeon-sound-slots.test.mjs`

**Interfaces:**
- Consumes: `mappedPool`, `effectivePool`, `loadSoundPackMaps` (Task 2).
- Produces: `resolveSlot(slotKey, { ..., mapped })` where `mapped: (slotKey) => string[]` (default `() => []`); the default tier is `effectivePool(SLOT_DEFAULTS[slotKey], mapped(slotKey))`.

- [ ] **Step 1: Write the failing tests.**
  - `resolveSlot`: with `mapped` giving two existing `modules/fake-pack` paths for a bundled-default slot, the picks over many seeded `rng` values include a mapped path and the bundled one; with a saved override the override pool is used and no mapped path is picked; a mapped path that does not exist falls to the next member, then the bundled fallback, and logs once per slot; an empty-default slot (a condition slot) with `mapped` returns a mapped path; the same slot with no mapped paths and nothing existing returns what it did before; the `mapped` default leaves every existing assertion unchanged.
  - `playSlot` (in `dungeon-sound-slots.test.mjs`, with `setSoundTestHooks`): a bundled-only slot with no mapped sounds still plays synchronously (the shortcut); the same slot with a mapped sound goes through `resolveSlot` (`await` the result); a slot with an override ignores the map.
  - The `ready` line: a static test that `scripts/module.mjs` contains `Hooks.once("ready", () => loadSoundPackMaps())` and no top-level call (the module-load rule).
- [ ] **Step 2: Run to verify it fails.** Run: `npx vitest run tests/sound-slots.test.mjs tests/dungeon-sound-slots.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement.**
  - `resolveSlot`: add the `mapped` option; build the default tier from `effectivePool`. The `hadPackPath` log and the tiering stay.
  - `playSlot`: pass `mapped: mappedPool`; the shortcut condition becomes "no override, no mapped sounds for the slot, and every default is bundled" (when an override exists the old logic applies).
  - `module.mjs`: import `loadSoundPackMaps` and add the one `ready` line.
- [ ] **Step 4: Run to verify it passes.** Same command, plus `npx vitest run tests/dungeon-sound.test.mjs tests/condition-sounds.test.mjs tests/human-combat-sounds.test.mjs tests/sound-layers.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4172): a supported module's mapped sounds join a slot's default pool`.

### Task 4: The preview window and the marks

**Files:**
- Modify: `scripts/ui/sound-preview-app.mjs` (import `collectFiles`/`defaultBrowse` from the leaf; default pool at ~232)
- Modify: `scripts/sound-marks.mjs` (`derivedMarks`, ~27)
- Modify: `scripts/ui/sound-library.mjs` (pass the mapped pools to `derivedMarks`, ~151)
- Modify: `docs/architecture.md`, `tools/generate-architecture-graph.mjs`
- Test: `tests/sound-preview-app.test.mjs`, `tests/sound-marks.test.mjs`

**Interfaces:**
- Consumes: `mappedPool`, `mappedSourceOf`, `effectivePool`, `collectFiles`, `defaultBrowse` (Task 2).
- Produces: `derivedMarks(gamePath, { overrides, layers, tables, mapped = {} })` where `mapped` is `{ slot: string[] }`; a mapped path is reported under `default` for its slot.

- [ ] **Step 1: Write the failing tests.**
  - `derivedMarks`: a made-up mapped path lists the slot under `default`; the same path with an override on that slot also lists it under `replaced`; no `mapped` argument gives the old result for every existing assertion.
  - Preview app (existing harness, `setBrowseForTests` still the seam): the slot row's `defaults` equal `effectivePool` of the slot, `poolRows` for a non-overridden slot include the mapped file and carry `fromModule: "fake-pack"`, an overridden slot's pool is the override only; `setBrowseForTests` still drives folder browsing after the move of `collectFiles`.
- [ ] **Step 2: Run to verify it fails.** Run: `npx vitest run tests/sound-marks.test.mjs tests/sound-preview-app.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement.** `derivedMarks` adds the mapped lookup beside the `tables.defaults` loop. The preview app computes `defaults = effectivePool(SLOT_DEFAULTS[key] ?? [entry.path], mappedPool(key))` and marks a pool row with `fromModule` from `mappedSourceOf` (a small label in the row's existing template cell; the `soundPreview` template change, if any, is one `{{#if fromModule}}` span with a new lang key in `lang/en.json`). `sound-library.mjs` passes `mapped` built from `mappedPool` over `Object.keys(SLOT_DEFAULTS)`. `tools/sound-index.mjs` is not changed (it has no live map).
- [ ] **Step 4: Update the architecture documents** (`update-architecture-docs`): add a #4172 sentence to `docs/architecture.md` near the `sound-tags.mjs` paragraph (the leaf imports only `sound-slots.mjs`; imported by `dungeon-sound.mjs`, `ui/sound-preview-app.mjs`, `ui/sound-library.mjs` and `module.mjs`; never `dungeon-combat.mjs`) and add `"scripts/sound-pack-maps.mjs", // #4172` to `GROUPS` beside `sound-marks.mjs`. Do not edit the generated Mermaid block.
- [ ] **Step 5: Run to verify it passes.** Run: `npx vitest run tests/sound-marks.test.mjs tests/sound-preview-app.test.mjs tests/sound-library.test.mjs tests/sound-names.test.mjs tests/sound-index-lib.test.mjs tests/sound-index-cli.test.mjs`, then the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) and the architecture and module-load tests through `flock -w 3600 ~/.claude/locks/test-suite.lock`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4172): the preview window and the marks show mapped sounds`.

## Gate

- The tests named in Task 2 Step 4, Task 3 Step 4 and Task 4 Step 5 pass; `test` is green in CI.
- `docs/architecture.md` prose and `GROUPS` name the new leaf (`update-architecture-docs`).
- **Live check (ops-verifier, never the worker):** Task 1's read; then, once the owner's `sound-map.json` and manifest flag are in the sounds module, the preview window shows mapped sounds in the default pool of a mapped slot with the module's name, a slot plays one, and a saved override replaces them. Until the owner ships the map the feature is dormant (nothing is mapped), so the ticket stays at `verification` for that.
- **Deployment impact:** world reload (module scripts only).
- The PR says "Refs #4172, stays open".

## Self-review

- **Spec coverage:** design 1-2 (format, flag) are the Global Constraints and Task 2; 3 (validation) and 4 (recognition) are Task 2; 5-6 (combining, overrides win, the shortcut) are Task 3; 7 (preview and marks) is Task 4; 8 (tests) are each task's Step 1, including the live-shape fixtures; left-out items stay out.
- **Plan decisions beyond the spec:** `collectFiles` and `defaultBrowse` move from the preview app into the leaf so the load at `ready` and the picker share one rule without the leaf importing UI code; `derivedMarks` takes a `mapped` option so the Node index tool is unchanged; a folder entry is recognised by having no audio extension.
- **Type consistency:** `mappedPool(slot)`, `mappedSourceOf(slot, path)`, `effectivePool(defaults, mapped)` are the three names Tasks 3 and 4 consume; full game paths everywhere.
- **Proportion:** four tasks, one new file; code appears only as signatures and assertions.
