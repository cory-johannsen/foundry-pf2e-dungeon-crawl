# Sound override pack files: the proposer, the exporter and the psfx file Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the repeatable, gated way to make a third-party pack's project sound override file (propose, review, accept, export), prove it on a made-up pack, write the runbook, and make and commit the `psfx` file after the owner's review.

**Architecture:** Two Node tools in `tools/` over pure helpers in `tools/lib/`. The proposer turns folder and file names into slot proposals using the module's own `shortlistFileMatches` plus a per-pack folder-keyword table, writing only to the gitignored `local/sound-index/`. The exporter turns the owner's tags for one pack into `data/sound-overrides/<id>.json` behind a gate (3 s, hit/miss, slot keys). The sound index markdown gains a derived, never-read-back `proposed:` mark. No loader or runtime change: #4282 already loads the files.

**Tech Stack:** Node ESM tools under `tools/`, vitest, JSON data under `data/sound-overrides/`.

**Spec:** `docs/superpowers/specs/2026-12-30-sound-override-pack-files-design.md (issue #4403; refs #4282, stays open as the tracker; #4404 to #4407 depend on this)`

## Global Constraints

- The owner's tags (`local/sound-index/sound-tags.json`) are never written by the proposer; `--accept <pack> [--slot <key>]` is the only command that copies proposals into them, one pack at a time, and it only adds: an existing tag is never removed or replaced. Nothing is auto-accepted.
- The exporter writes nothing unless: no mapped file runs over `MAX_POOL_SOUND_SECONDS` (3 s, `auditPools`, against the installed audio, an unreadable length also refuses); no file is on both a hit and a miss slot (#4195, `isHitSlot`/`isMissSlot`); every slot key is in `SLOT_DEFAULTS`; no tag on a mapped file is neither a slot key nor one of `FREE_TAGS`. It prints "N of M slots mapped" (`overrideCoverage`).
- Output shape: `{ "version": 1, "slots": { <slotKey>: [<path relative to the pack's module root>, ...] }, "unmapped": { <slotKey>: "<one-line reason>" } }`; slots sorted by key, paths sorted, so a re-run gives an empty diff; `data/sound-overrides/index.json` gets the id added (sorted, no duplicate). The file passes `checkOverrideFile` (`tests/sound-override-files.test.mjs`).
- A slot with no proposal and no tag stays on the shortlist and goes in `unmapped` with the reason "left to the shortlist"; no padding with weak guesses. Precedence is unchanged (#4282): shortlist, the pack's own map, the project file, then the owner's saved overrides.
- Licence and repo rules: third-party pack file names MAY appear in `data/sound-overrides/*.json` (owner's decision); tests use a made-up pack named `fake-pack` with made-up file and folder names, never real pack names. `local/` stays gitignored and is never committed. No audio is played, decoded or copied; lengths come from file headers only (`tools/lib/audio-duration.mjs`).
- Agents never bump `module.json`. Local tests are targeted: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` plus the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) once before pushing.
- Deployment impact: `data/` and `tools/` change, so a world reload after the update; no restart. Architecture impact: two new tools and an addition to `tools/lib/sound-index.mjs`; Task 6 checks `docs/architecture.md`.

## Live data shape

| Field read | Live shape | How checked | Fixture |
|---|---|---|---|
| tags file | `{ version: 1, packs: { <moduleId>: { "<path relative to the module root>": [tag, ...] } } }`; a tag is a slot key or one of `FREE_TAGS` (`hit`, `miss`, `impact`, `ambient`) | `tools/sound-index.mjs` `runSoundIndex`, `tools/lib/sound-index.mjs` | the shape `tests/sound-index-cli.test.mjs` already builds |
| scan | `packs` = `{ id: { folder: [file names] } }` with `"."` for the module root; game path `modules/<id>/<rel>` | `runSoundIndex` | temp `fake-pack` folder |
| `SLOT_DEFAULTS` | an object keyed by slot key; the valid-key test is `key in SLOT_DEFAULTS` | `scripts/sound-slots.mjs`, `validateSoundMap` | the real object |
| `shortlistFileMatches(slot, gamePath)` | takes a game path; only paths starting `modules/gAudioBundle-` are name-gated, other packs pass unless the hit/miss rule drops them | `scripts/sound-slots.mjs` ~353 | fake-pack paths (not name-gated) and a `modules/gAudioBundle-1/...` fake path (name-gated) |
| `auditPools({ slots, durationOf })` | `slots` = `{ slot: [game path] }`; returns `{ long, unknown, overlaps }` | `tools/lib/sound-duration-audit.mjs` | tiny WAVs from the builder in `tests/sound-duration-audit.test.mjs` |
| project file | `validateSoundMap(raw, id)` prefixes each entry with `modules/<id>/`; `unmapped` is an object slot to reason string | `scripts/sound-pack-maps.mjs` ~58, `tests/sound-override-files.test.mjs` ~59 | the exported fixture file |

## Review Focus

1. A tag that is neither a slot key nor a free tag (a typo) refuses the export and names the tag, instead of silently dropping the file (Task 4).
2. A mapped file whose length cannot be read (a truncated or non-audio file) refuses the export (Task 4).
3. `--accept` run twice, or on a file the owner already tagged, never removes or reorders his tags (Task 3).
4. The `proposed:` mark is never read back as a tag, including a hand edit that pastes it into the tags list (Task 2).
5. A folder or file name with spaces, percent signs or non-ASCII characters round-trips into the file's paths unchanged (Task 4).
6. Re-running the exporter with no tag changes gives a byte-identical file and index (Task 4).

---

## File Structure

- Create `tools/lib/sound-proposals.mjs`: pure proposer (`proposeFile`, `proposePack`) and the per-pack table.
- Create `tools/lib/sound-proposal-tables.mjs`: `PACK_TABLES`, the per-pack folder-keyword tables (data only; each pack's run adds its entry).
- Create `tools/propose-sound-tags.mjs`: CLI (`runProposer`, `runAccept`).
- Create `tools/lib/sound-override-export.mjs`: pure `buildOverrideFile` and the gate.
- Create `tools/export-sound-overrides.mjs`: CLI (`runExport`).
- Modify `tools/lib/sound-index.mjs` (the `proposed:` mark in `renderIndex`, `parseBullet`, `diagnoseName`) and `tools/sound-index.mjs` (reads the proposals file).
- Modify `tools/audit-sound-durations.mjs`: export `durationReader` (no behaviour change).
- Modify `package.json`: `sounds:propose`, `sounds:export` scripts.
- Create `docs/sound-override-runbook.md`; Modify `docs/architecture.md` if the skill says so.
- Create `data/sound-overrides/psfx.json`; Modify `data/sound-overrides/index.json` (Task 7, a second PR).
- Tests: `tests/sound-proposals.test.mjs`, `tests/propose-sound-tags-cli.test.mjs`, `tests/sound-override-export.test.mjs`, `tests/export-sound-overrides-cli.test.mjs`, additions to `tests/sound-index-lib.test.mjs`.

Task 7 (the psfx run) is the owner-gated part and ships as a separate PR after Tasks 1-6 merge; Tasks 1-6 are one PR.

---

### Task 1: The pure proposer

**Files:** Create `tools/lib/sound-proposals.mjs`, `tools/lib/sound-proposal-tables.mjs`; Test `tests/sound-proposals.test.mjs`.

**Interfaces:**
- Consumes: `shortlistFileMatches`, `SLOT_DEFAULTS` from `scripts/sound-slots.mjs`.
- Produces: `export const PACK_TABLES = {}` (`{ <moduleId>: { <slotKey>: [<folder keyword>, ...] } }`, matched case-insensitively against the decoded folder path with `_ - .` and spaces folded to one space, as `foldedName` folds names); `export function proposeFile(id, rel, table, slotKeys): string[]` returns the sorted slot keys proposed for one file: slot `S` is proposed when some keyword of `table[S]` is in the folder path AND `shortlistFileMatches(S, "modules/<id>/<rel>")` is true (so the module's own name patterns and the hit/miss rule decide); `export function proposePack({ id, folders, table, slotKeys }): { proposals: { [rel]: string[] }, report: { files, proposed, untouched, slotsWithNone: string[] } }` where `folders` is the scan's `{ folder: [names] }` and `slotsWithNone` lists the slot keys in `table` with no proposal.

- [ ] **Step 1: Write the failing tests** in `tests/sound-proposals.test.mjs` with a made-up table and fake paths: (a) a file under a folder whose path contains a table keyword is proposed that slot; (b) a file in an unrelated folder gets `[]`; (c) for `id = "gAudioBundle-1"` (name-gated), a file in a keyword folder is proposed only when its name matches `SHORTLIST_NAME_PATTERNS[slot]`; (d) a whoosh-family name is never proposed a hit slot (`strikeHitSlashing`), and a miss slot is proposed only when the folder is not a hit folder or the name is miss-family (`shortlistFileMatches` behaviour, asserted through `proposeFile`); (e) a slot key in the table that is not in `slotKeys` is ignored; (f) `proposePack` counts: `files`, `proposed` (files with at least one slot), `untouched` (files with none), `slotsWithNone`; (g) names with spaces, `%20` and non-ASCII characters keep their `rel` key exactly; (h) the same input twice gives an identical result (sorted).
- [ ] **Step 2: Run** `npx vitest run tests/sound-proposals.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the two functions and an empty `PACK_TABLES` (each pack's table is added by that pack's run).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4403): pure sound proposer`.

### Task 2: The `proposed:` mark in the index

**Files:** Modify `tools/lib/sound-index.mjs` (`renderIndex`, `parseBullet`, `diagnoseName`'s mark list), `tools/sound-index.mjs`; Test `tests/sound-index-lib.test.mjs`, `tests/sound-index-cli.test.mjs`.

**Interfaces:**
- Consumes: the proposals file shape `{ version: 1, packs: { <id>: { <rel>: [slotKey, ...] } } }`.
- Produces: `renderIndex({ ..., proposals })` where `proposals` is `{ <id>: { <rel>: [slot] } }`: a file with proposals gets ` · proposed: a, b` after its other marks; `parseBullet` treats ` · proposed: ...` like the other derived marks (excluded from the tags capture, never read back); `runSoundIndex` reads `<outDir>/sound-tag-proposals.json` when present (a missing file means none; invalid JSON throws the same "fix or delete it" message as the other json inputs).

- [ ] **Step 1: Write the failing tests**: (a) a file with a proposal renders `- name — tags:  · proposed: doorOpen` in the shape the other marks use; (b) `parseIndex` of that markdown returns the file's tags unchanged (no `proposed` in them); (c) a hand edit that types `tags: doorOpen · proposed: heal` parses to `["doorOpen"]`; a tag containing `proposed:` inside the tags list is flagged with the existing "marks are derived" hint; (d) two runs of `runSoundIndex` with the same proposals file give identical markdown, and removing the proposals file removes the marks; (e) the proposals file is never written by `runSoundIndex`.
- [ ] **Step 2: Run** `npx vitest run tests/sound-index-lib.test.mjs tests/sound-index-cli.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the mark: add `proposed` to the alternations in `parseBullet`'s regex and to `SOURCES`/`diagnoseName`, render it in `bullet`, read the file in `runSoundIndex`.
- [ ] **Step 4: Run** the same command plus `tests/sound-index-derived.test.mjs tests/sound-index-tags-slot.test.mjs tests/sound-index-tag-list.test.mjs`. Expected: PASS (the existing tests stay green).
- [ ] **Step 5: Commit** `feat(#4403): proposed mark in the sound index`.

### Task 3: The proposer CLI and `--accept`

**Files:** Create `tools/propose-sound-tags.mjs`; Modify `package.json` (`"sounds:propose": "node tools/propose-sound-tags.mjs"`); Test `tests/propose-sound-tags-cli.test.mjs`.

**Interfaces:**
- Consumes: `proposePack`, `PACK_TABLES` (Task 1); `nodeDeps`, `defaultModules` from `tools/sound-index.mjs`; the tags file shape in the live-shape table.
- Produces: `export async function runProposer({ dataDir, outDir, modules, tables = PACK_TABLES, slotKeys, ...deps }): { output: string[], counts }` writes `<outDir>/sound-tag-proposals.json` (`{ version: 1, packs }`, sorted) and returns report lines per pack ("<id>: N files, P proposed, U untouched, slots with no proposal: a, b"); `export async function runAccept({ outDir, pack, slot, ...deps }): { output, added }` merges that pack's proposals (only slot `slot` when given) into `sound-tags.json` as a union with the owner's existing tags, sorted; it throws "no proposals for <pack>; run sounds:propose first" when there are none and "unknown slot" for a `--slot` not in `slotKeys`. CLI: `node tools/propose-sound-tags.mjs [--module <id>]` and `--accept <pack> [--slot <key>]`. A module with no `PACK_TABLES` entry is reported "no folder table for <id>; nothing proposed" and is not an error. The CLI never writes `sound-tags.json` except under `--accept`.

- [ ] **Step 1: Write the failing tests** on a temp data folder of a made-up `fake-pack` (as `tests/sound-index-cli.test.mjs` does) with an injected table: (a) `runProposer` writes the proposals file and the report counts match; (b) the owner's tags file is byte-identical before and after (and absent stays absent); (c) a pack without a table is reported and skipped; (d) `runAccept` copies proposals into `sound-tags.json`; a file the owner already tagged `["hit"]` becomes `["hit", "doorOpen"]` (sorted union) and an untouched file is unchanged; (e) `--slot doorOpen` copies only that slot; (f) accepting twice changes nothing the second time; (g) accepting a pack with no proposals throws the message above; (h) after `runAccept`, a following `runSoundIndex` keeps the accepted tags in the json and shows them in the markdown (the base-file merge rule from `mergeTags`).
- [ ] **Step 2: Run** `npx vitest run tests/propose-sound-tags-cli.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** both functions and the argv wrapper, copying the `import.meta.url` guard pattern of `tools/sound-index.mjs`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4403): propose-sound-tags tool with --accept`.

### Task 4: The exporter and its gate

**Files:** Create `tools/lib/sound-override-export.mjs`, `tools/export-sound-overrides.mjs`; Modify `tools/audit-sound-durations.mjs` (add `export` to `durationReader`), `package.json` (`"sounds:export": "node tools/export-sound-overrides.mjs"`); Test `tests/sound-override-export.test.mjs`, `tests/export-sound-overrides-cli.test.mjs`.

**Interfaces:**
- Consumes: `auditPools`, `overrideCoverage` (`tools/lib/sound-duration-audit.mjs`); `durationReader(packsDir)` (`tools/audit-sound-durations.mjs`); `validateSoundMap` (`scripts/sound-pack-maps.mjs`); `FREE_TAGS`, `normalizeTags`; `SLOT_DEFAULTS`.
- Produces: `export function buildOverrideFile({ id, tags, slotKeys, durationOf }): { file, problems: string[], coverage }` where `tags` is the pack's `{ rel: [tag] }`; `file` is the output object in the shape of the Global Constraints (`null` when `problems` is not empty); `problems` names each refusal (an unknown tag with the file, a file over 3 s with its seconds, an unreadable length, a hit/miss overlap with both slots) and is empty when the gate passes. `export async function runExport({ id, packsDir, tagsPath, overridesDir, ...deps }): { output: string[], written: boolean }` reads the tags, builds the file, and only when `problems` is empty writes `<overridesDir>/<id>.json` (`JSON.stringify(file, null, 2)` plus newline) and the sorted, de-duplicated `index.json`; it prints "<id>: N of M slots mapped, K unmapped" and exits 1 with the problems printed otherwise. CLI: `node tools/export-sound-overrides.mjs --module <id> [--packs <modules dir>]` (the dir also from `SOUND_PACKS_DIR`, else `<FOUNDRY_DATA_DIR or /srv/foundry/data/Data>/modules`). `durationOf` is called with the game path `modules/<id>/<rel>`.

- [ ] **Step 1: Write the failing tests** on `fake-pack` with tiny WAVs from the builder in `tests/sound-duration-audit.test.mjs` (lift it into a shared helper `tests/helpers/wav.mjs` and import it from both): (a) tags `{ "a/one.wav": ["strikeMiss"], "a/two.wav": ["strikeHitSlashing"] }` give a file with sorted slots and relative paths, `unmapped` holding every other slot key with the reason "left to the shortlist", and `checkOverrideFile` (import it from `tests/sound-override-files.test.mjs`, or copy its assertion set if that is not importable) reports no problems; (b) free tags (`hit`, `ambient`) are ignored; (c) a tag `strikeMis` (typo) refuses and names the tag and file; (d) a 4 s file refuses and names its seconds; (e) a non-audio file refuses as an unreadable length; (f) one file tagged both `strikeMiss` and `strikeHitSlashing` refuses as a hit/miss overlap; (g) a file with spaces, `%20` and a non-ASCII name keeps its exact relative path; (h) `runExport` refusing writes nothing (the folder and index are unchanged); (i) `runExport` passing writes the file and the index entry, and a second run is byte-identical; (j) the printed coverage line matches `overrideCoverage`; (k) an exported fixture file loads through the loader's `validateSoundMap` with no problems and through `tests/sound-override-loader.test.mjs`'s fixture path (add one case there).
- [ ] **Step 2: Run** `npx vitest run tests/sound-override-export.test.mjs tests/export-sound-overrides-cli.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** both modules; `buildOverrideFile` gathers slot tags, expands to game paths, runs `auditPools` with `durationOf`, and sorts.
- [ ] **Step 4: Run** the same command plus `tests/sound-duration-audit.test.mjs tests/sound-override-files.test.mjs tests/sound-override-loader.test.mjs tests/sound-override-audit.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4403): export-sound-overrides tool with the 3 s / hit-miss / slot gate`.

### Task 5: The runbook

**Files:** Create `docs/sound-override-runbook.md`.

- [ ] **Step 1: Write the runbook** (docs only, a few screens): the order (`npm run sound-index`, `npm run sounds:propose -- --module <id>`, `npm run sound-index` again to see `proposed:` marks, the owner reviews `local/sound-index/sound-index.md` and edits tags by hand or runs `npm run sounds:propose -- --accept <id> [--slot <key>]`, `npm run sound-index`, `npm run sounds:export -- --module <id>`, `npm run sounds:coverage`, commit `data/sound-overrides/<id>.json` and `index.json` in a PR); where each file lives; that nothing under `local/` is committed; how to add a pack's folder table to `PACK_TABLES`; that the exporter's refusal messages mean (long, unreadable, overlap, unknown tag); the `FOUNDRY_DATA_DIR`/`SOUND_PACKS_DIR` variables.
- [ ] **Step 2: Check** every command in the runbook against `package.json` and the CLIs' usage text (read them; the doc must not name a flag that does not exist).
- [ ] **Step 3: Commit** `docs(#4403): sound override runbook`.

### Task 6: Architecture, scan guards and the tools PR

**Files:** Modify `docs/architecture.md` and the `GROUPS` list only if the `update-architecture-docs` skill says the new tools are in scope.

- [ ] **Step 1: Run** the `update-architecture-docs` skill; add one sentence next to the #2474 sound index paragraph (~337) naming the proposer and exporter and that they import only `sound-slots.mjs`, `sound-pack-maps.mjs` and the `tools/lib` helpers. Do not touch the generated graph or `docs/dungeon-combat-clusters.md`.
- [ ] **Step 2: Run** all test files named in Tasks 1-4 and the ~31 whole-`scripts/` scan guards through the shared lock. Expected: PASS.
- [ ] **Step 3: Open the PR** for Tasks 1-6, with `--subject`/`--body` and "Refs #4403, stays open" (no closing keyword); do not move the ticket to `verification`.

### Task 7: The psfx run (owner-gated, a second PR)

**Files:** Modify `tools/lib/sound-proposal-tables.mjs` (`psfx` entry); Create `data/sound-overrides/psfx.json`; Modify `data/sound-overrides/index.json`.

- [ ] **Step 1: Write the `psfx` table.** Run `npm run sound-index -- --module psfx` (read-only, names only), list the folders, and write `PACK_TABLES.psfx` mapping slot keys to folder keywords. Start from the folders `SHORTLIST` already names for `psfx` (`scripts/sound-slots.mjs` ~153-200, `modules/psfx/library/<folder>`) and add keywords for slots the shortlist leaves empty. Add a test that every slot key in the table is in `SLOT_DEFAULTS` and every keyword is a non-empty string.
- [ ] **Step 2: Propose.** Run `npm run sounds:propose -- --module psfx` and `npm run sound-index`. Record the report line (files, proposed, untouched, slots with no proposal) on #4403.
- [ ] **Step 3: Owner review.** The ops-verifier asks the owner (his review is the quality gate; the worker never asks him directly) to review the `proposed:` marks in `local/sound-index/sound-index.md` and the sound preview, and to accept (`--accept psfx`, optionally per slot) or hand-tag. No commit of a mapping before his OK is recorded on the ticket.
- [ ] **Step 4: Export.** After his OK: `npm run sounds:export -- --module psfx`; the gate must pass, with the "N of M slots mapped" line copied into the PR body. Run `npm run sounds:coverage` and the CI guards (`tests/sound-override-files.test.mjs`, `tests/sound-override-loader.test.mjs`, the index-equals-folder test).
- [ ] **Step 5: Open the PR** with the file, the index entry and the table; "Refs #4403, stays open"; the ticket moves to `verification` for the owner's listen in the sound preview.

## Gate

- Targeted tests: the files in Tasks 1-4 and the `sound-override-*` tests; the ~31 whole-`scripts/` scan guards once before pushing.
- Live: the owner's review of the psfx file in the sound preview (ops-verifier asks; no live-world write by the worker).
- Deployment impact: `data/` and `tools/` change, so a world reload after the update; no restart. Architecture impact: Task 6 updates the prose of `docs/architecture.md` (the generated graph and `docs/dungeon-combat-clusters.md` are never edited by a PR).

## Self-review

- Spec coverage: proposer (Tasks 1, 3), review mark and `--accept` (Tasks 2, 3), exporter and gate (Task 4), tests on a made-up pack (all tasks), runbook (Task 5), psfx file (Task 7), tickets #4404-#4407 (their own plan).
- The spec says a "slot-key gate"; Task 4 also refuses a non-slot, non-free tag, so a typo cannot silently drop a mapping (an addition, not a departure).
- Departure for the specifier: the spec puts the `psfx` file in #4403; the plan ships it as a second PR after the tools, because it needs the owner's review before it can be committed and the tools should not wait on that.
- Types: proposals are `{ [rel]: string[] }` per pack everywhere; `buildOverrideFile` returns `{ file, problems, coverage }` in Task 4 and the CLI reads `problems` only.
- Proportion: bodies are signatures and assertions; the only prose algorithm is the proposal rule in Task 1.

## Review Focus

undefined
