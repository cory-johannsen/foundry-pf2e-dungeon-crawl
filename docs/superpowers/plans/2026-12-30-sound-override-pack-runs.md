# Sound override pack files: the four gAudioBundle runs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each of `gAudioBundle-1` to `gAudioBundle-4` gets a reviewed project sound override file, made by running #4403's runbook once per pack.

**Architecture:** No new code beyond one data table entry per pack. Each ticket runs the #4403 tools (`npm run sounds:propose`, `--accept`, `npm run sounds:export`) for its pack and commits `data/sound-overrides/<id>.json`, its `index.json` entry and its `PACK_TABLES` entry. The owner's review is the quality gate; his OK precedes every commit of a mapping.

**Tech Stack:** The #4403 tools, JSON under `data/sound-overrides/`.

**Spec:** `docs/superpowers/specs/2026-12-30-sound-override-pack-files-design.md` (issues #4404, #4405, #4406, #4407; each refs #4282 and #4403, stays open as the tracker)

## Depends on

**Depends on: #4403** (the proposer, exporter, gate and `docs/sound-override-runbook.md`). Until its tools PR is merged these four tickets carry `blocked`; the dispatcher unblocks them when it merges. The `psfx` file of #4403 is NOT needed first.

## Global Constraints

- Everything in #4403's plan Global Constraints applies unchanged: the exporter gate (3 s, hit/miss, slot keys, no unknown tag), the output shape, `unmapped` for slots left to the shortlist, no auto-accept, `local/` never committed, file names of these packs may appear in `data/sound-overrides/<id>.json` but never in tests, agents never bump `module.json`.
- These four packs are name-gated by the module (`shortlistFileMatches` only passes a `modules/gAudioBundle-*` file whose name matches the slot's `SHORTLIST_NAME_PATTERNS`): a proposal is a folder keyword AND a name match, so a slot with no pattern is never proposed for a bundle file.
- One pack per ticket and one PR per ticket. They all edit `tools/lib/sound-proposal-tables.mjs` and `data/sound-overrides/index.json`, so run them one at a time, not in parallel (or rebase the later ones; the index stays sorted).
- Deployment impact: `data/` and `tools/` change, so a world reload after the update; no restart. Architecture impact: none.

## Review Focus

1. A proposal the owner rejects is never exported: only tags in `sound-tags.json` reach the file (the gate reads tags, not proposals).
2. A pack's file the gate refuses (over 3 s, unreadable, overlap) is fixed by re-tagging, never by loosening the gate.
3. The exported file for a pack lists only paths inside that pack's folder (the id in the file name is the pack's own).

## File Structure

- Modify `tools/lib/sound-proposal-tables.mjs`: one `PACK_TABLES["<id>"]` entry per ticket.
- Create `data/sound-overrides/<id>.json`; Modify `data/sound-overrides/index.json`.

---

### Task 1: #4404, the `gAudioBundle-1` run

**Files:** Modify `tools/lib/sound-proposal-tables.mjs`, `data/sound-overrides/index.json`; Create `data/sound-overrides/gAudioBundle-1.json`.

- [ ] **Step 1: Add the folder table.** `npm run sound-index -- --module gAudioBundle-1` (names only), read the folders, and write `PACK_TABLES["gAudioBundle-1"]` (slot key to folder keywords) starting from the folders `SHORTLIST` already names under `gAudioBundle-1` (`BUNDLE_FOLDERS` in `scripts/sound-slots.mjs`). Add a test case that each slot key in it is in `SLOT_DEFAULTS` (the #4403 table test covers every entry of `PACK_TABLES` once Task 7 of #4403 lands it; add it here if it did not).
- [ ] **Step 2: Propose.** `npm run sounds:propose -- --module gAudioBundle-1`, then `npm run sound-index`; record the report line on #4404.
- [ ] **Step 3: Owner review.** The ops-verifier asks the owner to review the `proposed:` marks and accept (`--accept gAudioBundle-1`, optionally `--slot <key>`) or tag by hand; no commit of a mapping before his OK is on the ticket.
- [ ] **Step 4: Export.** `npm run sounds:export -- --module gAudioBundle-1`; the gate passes; run `npm run sounds:coverage` and `npx vitest run tests/sound-override-files.test.mjs tests/sound-override-loader.test.mjs` (the CI static gate and the index-equals-folder test).
- [ ] **Step 5: Open the PR** with the table, the file and the index entry; the body carries the "N of M slots mapped" line; "Refs #4404, stays open"; the ticket moves to `verification` for the owner's listen in the sound preview.

### Task 2: #4405, the `gAudioBundle-2` run

**Files:** Modify `tools/lib/sound-proposal-tables.mjs`, `data/sound-overrides/index.json`; Create `data/sound-overrides/gAudioBundle-2.json`.

- [ ] **Step 1: Add the folder table.** `npm run sound-index -- --module gAudioBundle-2` (names only), read the folders, and write `PACK_TABLES["gAudioBundle-2"]` (slot key to folder keywords) starting from the folders `SHORTLIST` already names under `gAudioBundle-2` (`BUNDLE_FOLDERS` in `scripts/sound-slots.mjs`). Add a test case that each slot key in it is in `SLOT_DEFAULTS` (the #4403 table test covers every entry of `PACK_TABLES` once Task 7 of #4403 lands it; add it here if it did not).
- [ ] **Step 2: Propose.** `npm run sounds:propose -- --module gAudioBundle-2`, then `npm run sound-index`; record the report line on #4405.
- [ ] **Step 3: Owner review.** The ops-verifier asks the owner to review the `proposed:` marks and accept (`--accept gAudioBundle-2`, optionally `--slot <key>`) or tag by hand; no commit of a mapping before his OK is on the ticket.
- [ ] **Step 4: Export.** `npm run sounds:export -- --module gAudioBundle-2`; the gate passes; run `npm run sounds:coverage` and `npx vitest run tests/sound-override-files.test.mjs tests/sound-override-loader.test.mjs` (the CI static gate and the index-equals-folder test).
- [ ] **Step 5: Open the PR** with the table, the file and the index entry; the body carries the "N of M slots mapped" line; "Refs #4405, stays open"; the ticket moves to `verification` for the owner's listen in the sound preview.

### Task 3: #4406, the `gAudioBundle-3` run

**Files:** Modify `tools/lib/sound-proposal-tables.mjs`, `data/sound-overrides/index.json`; Create `data/sound-overrides/gAudioBundle-3.json`.

- [ ] **Step 1: Add the folder table.** `npm run sound-index -- --module gAudioBundle-3` (names only), read the folders, and write `PACK_TABLES["gAudioBundle-3"]` (slot key to folder keywords) starting from the folders `SHORTLIST` already names under `gAudioBundle-3` (`BUNDLE_FOLDERS` in `scripts/sound-slots.mjs`). Add a test case that each slot key in it is in `SLOT_DEFAULTS` (the #4403 table test covers every entry of `PACK_TABLES` once Task 7 of #4403 lands it; add it here if it did not).
- [ ] **Step 2: Propose.** `npm run sounds:propose -- --module gAudioBundle-3`, then `npm run sound-index`; record the report line on #4406.
- [ ] **Step 3: Owner review.** The ops-verifier asks the owner to review the `proposed:` marks and accept (`--accept gAudioBundle-3`, optionally `--slot <key>`) or tag by hand; no commit of a mapping before his OK is on the ticket.
- [ ] **Step 4: Export.** `npm run sounds:export -- --module gAudioBundle-3`; the gate passes; run `npm run sounds:coverage` and `npx vitest run tests/sound-override-files.test.mjs tests/sound-override-loader.test.mjs` (the CI static gate and the index-equals-folder test).
- [ ] **Step 5: Open the PR** with the table, the file and the index entry; the body carries the "N of M slots mapped" line; "Refs #4406, stays open"; the ticket moves to `verification` for the owner's listen in the sound preview.

### Task 4: #4407, the `gAudioBundle-4` run

**Files:** Modify `tools/lib/sound-proposal-tables.mjs`, `data/sound-overrides/index.json`; Create `data/sound-overrides/gAudioBundle-4.json`.

- [ ] **Step 1: Add the folder table.** `npm run sound-index -- --module gAudioBundle-4` (names only), read the folders, and write `PACK_TABLES["gAudioBundle-4"]` (slot key to folder keywords) starting from the folders `SHORTLIST` already names under `gAudioBundle-4` (`BUNDLE_FOLDERS` in `scripts/sound-slots.mjs`). Add a test case that each slot key in it is in `SLOT_DEFAULTS` (the #4403 table test covers every entry of `PACK_TABLES` once Task 7 of #4403 lands it; add it here if it did not).
- [ ] **Step 2: Propose.** `npm run sounds:propose -- --module gAudioBundle-4`, then `npm run sound-index`; record the report line on #4407.
- [ ] **Step 3: Owner review.** The ops-verifier asks the owner to review the `proposed:` marks and accept (`--accept gAudioBundle-4`, optionally `--slot <key>`) or tag by hand; no commit of a mapping before his OK is on the ticket.
- [ ] **Step 4: Export.** `npm run sounds:export -- --module gAudioBundle-4`; the gate passes; run `npm run sounds:coverage` and `npx vitest run tests/sound-override-files.test.mjs tests/sound-override-loader.test.mjs` (the CI static gate and the index-equals-folder test).
- [ ] **Step 5: Open the PR** with the table, the file and the index entry; the body carries the "N of M slots mapped" line; "Refs #4407, stays open"; the ticket moves to `verification` for the owner's listen in the sound preview.

## Gate

- The CI static gate (`tests/sound-override-files.test.mjs`) and the loader tests pass for each file; the exporter's gate passed locally (the 3 s cap cannot run in CI).
- Live: the owner's review of each file in the sound preview, asked by the ops-verifier.
- Deployment impact: a world reload after the update; no restart. Architecture impact: none.

## Self-review

- Spec coverage: one run of the runbook per pack (Tasks 1-4), the owner's review as the gate, the dependency on #4403 (above).
- The spec said the four tickets "need only a short plan or none"; this is one short plan for all four so each ticket can reach `planned`.
- Proportion: the four tasks are the same five steps; nothing else to decide.
