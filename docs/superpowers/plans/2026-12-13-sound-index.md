# Sound Index With Owner-Editable Tags Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `tools/` generator that writes a markdown index of every audio file in the installed sound modules into a gitignored `local/sound-index/`, with owner-editable tags (JSON is the source of truth, markdown is a read-back view), and a sound-preview addition so tagged files join a slot's candidate list.

**Architecture:** A pure library `tools/lib/sound-index.mjs` (tags file shape, markdown render and parse, merge, warnings) behind a CLI `tools/sound-index.mjs`; in the game a pure `scripts/sound-tags.mjs` (validate the world setting `soundTags`, candidates for a slot, tags of a path) used by `scripts/ui/sound-preview-app.mjs`, which gains "Import tags" and "Export overrides" buttons. Tags only add candidates; they never touch `SLOT_DEFAULTS`, `soundOverrides` or the name patterns.

**Tech Stack:** Foundry VTT 14, Node 20 ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-sound-index-design.md`; builds on #2120 (`scripts/sound-slots.mjs`, `scripts/ui/sound-preview-app.mjs`). #1574 depends on this ticket.

## Global Constraints

- **Licence:** no pack file name is committed anywhere (tool, tests, fixtures, README, plan). Tests use made-up names such as `modules/fake-pack/Folder A/alpha one.ogg`. The generated index and tags live only in `local/sound-index/` (`sound-index.md`, `sound-tags.json`, and the exported `sound-overrides.json`), which `.gitignore` gets (`/local/`).
- Data folder from env `FOUNDRY_DATA_DIR` (default `/srv/foundry/data/Data`, as `PF2E_SYSTEM_PACKS_DIR` defaults under it in `tools/build-creature-art-pack.mjs`); modules scanned are those whose prefix is in `sound-slots.mjs` `ALLOWED_PREFIXES` minus the module's own folder (`psfx`, `gAudioBundle-1` to `-4`), plus any module id passed with `--module <id>`. Audio extensions: `AUDIO_EXT` from `sound-slots.mjs` (export it; it is not exported today).
- `sound-tags.json` shape (version 1): `{ "version": 1, "packs": { "<module id>": { "<path relative to the module folder>": ["tag", ...] } } }`. The world setting `soundTags` holds the same object, and Foundry returns it as a plain Object (never a Map). Game paths are `modules/<id>/<relative path>`.
- Vocabulary: slot keys (`Object.keys(SLOT_DEFAULTS)`, including `condition.*`) plus the free tags `hit`, `miss`, `impact`, `ambient`. A tag within edit distance 2 of a slot key (and not equal to it, nor a free tag) warns "did you mean <key>"; unknown tags are otherwise kept. Tags are trimmed, compared case-sensitively as written, deduplicated, sorted.
- The markdown is grouped `## <module id>` then `### <folder>` then one bullet per file: `- <file name> — tags: a, b` (tags omitted or empty when none), plus `· override: <slot>` when the exported overrides use the file. Running the tool reads tags back from an existing `sound-index.md` first (a bullet's tags replace the JSON's for that file), merges them into `sound-tags.json`, then regenerates the markdown from JSON; a bullet that does not parse is **reported with its line number and left in a "Unparsed lines" section, never dropped**. A tagged file no longer on disk goes to a final "## Missing" section with its tags kept (and returns to its place if the file reappears).
- Game side: a file tagged with a slot key joins that slot's candidate list in the preview in addition to folder/name-pattern candidates, deduplicated, allowed paths only (`isAllowedSoundPath`); the preview shows each candidate's tags and offers a per-slot "tagged for this slot only" filter. "Import tags" (GM only) reads a picked `sound-tags.json` and stores the validated object in world setting `soundTags` (replacing, not merging); "Export overrides" (GM) downloads `sound-overrides.json` (`{ slot: [paths] }` from `getSoundOverrides()`). The module never reads a local path.
- Foundry 14 only. Runtime change (`scripts/`, `tools/`, `lang/`, `templates/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2474, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Checked against `scripts/sound-slots.mjs`, `scripts/ui/sound-preview-app.mjs` and `scripts/module.mjs` (the `soundOverrides` registration is the model); Task 3 Step 1 is the worker's read-only live confirmation.

| Field | On-disk / source shape | Live shape |
|---|---|---|
| world setting `soundOverrides` | n/a | `type: Object` setting; `game.settings.get` returns a plain Object `{ slot: [path] }`; validated by `validateOverrides` |
| world setting `soundTags` (new) | `sound-tags.json` (above) | same, registered `scope: "world", config: false, type: Object, default: {}`; an unset world returns `{}`, which validates to no tags |
| slot keys | `SLOT_DEFAULTS` an Object of arrays | same keys; condition slots are `condition.<slug>`; `soundPreviewEntries()` rows `{ key, label, path, group? }` |
| browse result | n/a | `FilePicker.browse("data", folder)` gives `{ files: [url-encoded paths], dirs }`; paths may be percent-encoded (the app decodes names with `decodeURIComponent`), so tag lookups compare the **decoded** path |
| file picking | n/a | the Import button uses a hidden `<input type="file">` and `File.text()` (no path ever stored) |

Type branches: encoded vs decoded paths; setting `{}` vs populated vs malformed; tagged file with no matching slot; slot with and without folders; GM vs non-GM. Each is in the tests.

## Review Focus

- A tag never changes a default or a saved override (Task 3).
- A re-run keeps every tag; a renamed or removed file keeps its tags under Missing (Task 1).
- A hand-edited bullet that does not parse is reported with its line, never lost (Task 1).
- Percent-encoded browse results still match their tags (Task 3).
- No pack file name in any committed file: a test greps the new test and fixture files for the real bundle file names list is impossible by design, so the test instead asserts every fixture path starts with `modules/fake-pack/` (Tasks 1, 3).
- A non-GM cannot import and a malformed import changes nothing (Task 3).

## Planner findings

- `AUDIO_EXT` is not exported from `sound-slots.mjs`; Task 1 exports it so the tool and the game agree.
- The candidate list today is built per slot from `SHORTLIST` folders plus `shortlistFileMatches`; tagged files are appended in `_prepareContext` after that filter (the filter is a display filter for bundle files and must not remove a tagged file).
- Browse results are encoded; matching on decoded paths is the one subtle part of the game side.
- Importing and exporting through files keeps the "module never reads a local path" rule; both buttons are the spec's choice and an owner-review point.

---

### Task 1: The index library (tags, markdown, merge)

**Files:**
- Create: `tools/lib/sound-index.mjs`
- Modify: `scripts/sound-slots.mjs` (export `AUDIO_EXT`)
- Test: `tests/sound-index-lib.test.mjs` (new)

**Interfaces:**
- Produces: `normalizeTags(list) => string[]`; `tagWarnings(tags, slotKeys) => string[]`; `renderIndex({ packs: { id: { folder: [file names] } }, tags, overrides, missing }) => string`; `parseIndex(markdown) => { tags: packs-shape, problems: [{ line, text }] }`; `mergeTags(jsonTags, markdownTags) => tags` (markdown wins per file it lists); `splitMissing(tags, onDiskPaths) => { present, missing }`; `scanPack(listing) ` is left to the CLI.

- [x] **Step 1: Write the failing tests** with made-up names under `modules/fake-pack`: render groups by module then folder and lists tags; `parseIndex(renderIndex(x))` round-trips tags; an edited bullet's tags replace the JSON's; an unparsable bullet gives `problems` with its 1-based line and appears under "Unparsed lines" on the next render; a tagged file absent from disk is under "## Missing" with tags and returns to its folder when present; `tagWarnings(["doorOpne"], keys)` warns with "did you mean doorOpen" and `hit` does not warn; duplicates and padding are normalized; override marks render as `override: <slot>`; every fixture path starts with `modules/fake-pack/` or `fake-pack`.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/sound-index-lib.test.mjs` FAIL.
- [x] **Step 3: Implement.** Pure functions, no fs; Levenshtein distance helper local to the file.
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2474): sound index library`.

---

### Task 2: The CLI, gitignore and README

**Files:**
- Create: `tools/sound-index.mjs`
- Modify: `.gitignore` (`/local/`), `README.md` (a short "Sound index" section: env var, command, where output goes, the licence note; no pack file names)
- Test: `tests/sound-index-cli.test.mjs` (new)

**Interfaces:**
- Produces: `runSoundIndex({ dataDir, outDir, modules, slotKeys, readFile, writeFile, listAudio }) => { warnings, problems, counts }` (fs injected); the CLI wires real fs and prints warnings and problems with line numbers, exit code 0 (problems are reported, not fatal), non-zero only when the data folder is missing; `npm run sound-index` script entry.

- [x] **Step 1: Write the failing tests** with a temp directory of made-up modules (`fake-pack` with two folders and files): first run writes `sound-index.md` and an empty-tag `sound-tags.json`; a tag added in the markdown lands in the JSON next run and survives a further run; a tag added in the JSON appears in the markdown; a removed file moves to Missing with its tags; a missing module folder is skipped with a note; a missing data dir fails; `sound-overrides.json` marks the used file; output files are written only under `outDir`.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.** Walk each module folder recursively collecting `AUDIO_EXT` files (relative paths, forward slashes).
- [x] **Step 4: Run to verify they pass,** plus `tests/sound-index-lib.test.mjs`. PASS.
- [x] **Step 5: Commit** `feat(#2474): sound index tool`.

---

### Task 3: Tags in the game and the preview window

**Files:**
- Create: `scripts/sound-tags.mjs`
- Modify: `scripts/module.mjs` (register `soundTags`), `scripts/ui/sound-preview-app.mjs`, `templates/sound-preview.hbs`, `lang/en.json`
- Test: `tests/sound-tags.test.mjs` (new), `tests/sound-preview-app.test.mjs`

**Interfaces:**
- Produces: `validateTags(raw) => { tags, problems }` (drops malformed entries with a problem line, keeps the rest); `tagsOfPath(tags, gamePath) => string[]` (decoded compare); `taggedFilesForSlot(tags, slotKey) => string[]` (game paths, allowed only); the preview rows' `candidates` entries gain `tags: string[]` and `tagged: boolean`, each slot a `taggedOnly` toggle in window state; actions `importTags` and `exportOverrides`.
- Consumes: `isAllowedSoundPath`, `SLOT_DEFAULTS`, `getSoundOverrides()`.

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** on the live world print `game.settings.get("pf2e-dungeon-crawl","soundOverrides")` and one `FilePicker.browse("data", "modules/<an installed sound module>")` result to confirm the plain-Object and percent-encoded shapes; record on the ticket.
- [x] **Step 2: Write the failing tests:** `validateTags` accepts the file shape and `{}`, drops a non-array tag list with a problem; `tagsOfPath` matches a percent-encoded browse path against a decoded key; a file tagged `doorOpen` appears in the `doorOpen` row's candidates once even when the folder also returns it, an untagged file from another folder does not; a tagged file is kept although `shortlistFileMatches` would drop it; `SLOT_DEFAULTS` and `getSoundOverrides()` are identical before and after importing tags; `importTags` by a GM replaces the setting (a second import with fewer tags leaves only those), a non-GM changes nothing, malformed JSON changes nothing and notifies; `exportOverrides` saves `{ slot: [paths] }`; the row shows each candidate's tags and the `taggedOnly` toggle hides untagged candidates. Fixtures carry the live plain-Object setting shape as well as the file shape; every path starts `modules/fake-pack/`.
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement.** The setting is registered beside `soundOverrides`; `_prepareContext` appends tagged files after the existing filter; download via `foundry.utils.saveDataToFile`; labels in `lang/en.json` (`PF2EDC.SoundPreview.ImportTags`, `ExportOverrides`, `TaggedOnly`, `TagsImported`, `TagsInvalid`).
- [x] **Step 5: Run to verify they pass,** plus the existing sound tests (`tests/dungeon-sound.test.mjs`, `tests/sound-preview-app.test.mjs`, the sound-slots tests; name them). PASS.
- [x] **Step 6: Commit** `feat(#2474): tags join slot candidates`.

---

### Task 4: Architecture docs and the version bump

**Files:**
- Modify: `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [x] **Step 1: Run `update-architecture-docs`** (a new tool and `scripts/sound-tags.mjs` imported by the preview app) and commit the refreshed `docs/architecture.md`.
- [x] (skipped: version bump, owner instruction to the worker; tests run, no full suite) **Step 2: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/sound-index-lib.test.mjs tests/sound-index-cli.test.mjs tests/sound-tags.test.mjs tests/sound-preview-app.test.mjs tests/dungeon-sound.test.mjs`; PASS; one full suite on the branch before the PR.
- [x] (commit only; no push or PR, per instruction) **Step 3: Commit** `feat(#2474): sound index with tags (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2474, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** a new tool and one new pure script imported by the preview app; Task 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/`, `tools/`, `templates/` and `lang/`: world reload after the update, no restart, no `ops` ticket. The owner runs the tool locally (`npm run sound-index`).
- **Verification (live, ticket to `verification`):** run the tool against the installed modules and confirm a markdown index appears in `local/sound-index/` and git status shows nothing new; tag a file with a slot key, import the JSON in the preview, and see the file as a candidate with its tag; export overrides, re-run the tool and see the override marked; nothing about defaults changes.
- **Owner-review points:** (1) the Import and Export buttons are the spec's way to move data (the module reads no local path); (2) a malformed markdown line is reported and kept under "Unparsed lines" rather than dropped; (3) the 'misspelled slot' warning uses edit distance 2.
