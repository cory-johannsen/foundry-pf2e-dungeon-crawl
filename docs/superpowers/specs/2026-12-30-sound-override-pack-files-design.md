# Project sound override files for the five installed third-party packs

**Issues:** #4403 (psfx), #4404 (gAudioBundle-1), #4405 (gAudioBundle-2), #4406 (gAudioBundle-3), #4407 (gAudioBundle-4). All Refs #4282, stays open as the tracker. #4403 carries the tools; the other four are one pack's run each.
**Builds on:** `docs/superpowers/specs/2026-12-29-third-party-sound-override-files-design.md` (#4282: the file location, loader, index, precedence), `tools/sound-index.mjs` and `tools/lib/sound-index.mjs` (#2474, owner tags), `tools/lib/sound-duration-audit.mjs` (`auditPools`, `overrideCoverage`), `scripts/sound-slots.mjs` (`SHORTLIST_NAME_PATTERNS`).
**Status:** Design approved by the owner on 2026-12-30 (mapping source: option 1, draft then review).

## Facts checked

- Five active third-party sound modules in the live world (read-only): `psfx` 0.20.0, `gAudioBundle-1` to `-4` 3.8; file counts on disk 456, 595, 1201, 774, 940 (3,966 in all). `pf2e-dungeon-crawl-sounds` is the owner's own and excluded.
- The loader and format exist (#4282). `data/sound-overrides/index.json` is `{ "version": 1, "modules": [] }`.
- The owner's tags file `local/sound-index/sound-tags.json` has no tagged packs yet; the preview's "Export overrides" exports saved `soundOverrides`, not tags, so it is not the source.
- Third-party sound pack file names may appear in this repository (owner's decision; the packs are open source).

## Problem

3,966 files cannot be mapped by hand, and a project file only beats the default shortlists if it is more precise. Someone has to decide which file serves which slot.

## Design

1. **Proposer `tools/propose-sound-tags.mjs`.** Reads the installed pack and writes slot proposals per file to `local/sound-index/sound-tag-proposals.json` (gitignored). Proposals come from the folder and file name through the module's own `SHORTLIST_NAME_PATTERNS` plus a per-pack folder-keyword table kept in the tool. It never writes the owner's tags. It reports per pack: files proposed, files untouched, slots with no proposal.
2. **Review.** The sound index markdown gains a derived mark `· proposed: slot` on each proposed file (rewritten each run, never read back, like `shortlist:`). The owner either runs `--accept <pack> [--slot <key>]`, which copies proposals into his tags, or types tags by hand. His tags always win over a proposal; nothing is accepted without the command.
3. **Exporter `tools/export-sound-overrides.mjs --module <id>`.** Reads the owner's tags for that pack and writes `data/sound-overrides/<id>.json` as `{ version: 1, slots }` with paths relative to the pack's module root, sorted for a stable diff, and adds the id to `index.json`. An optional `unmapped` list holds slots deliberately left to the shortlist.
4. **Gate.** The exporter refuses to write, naming why, unless: no mapped file runs over 3 seconds (`auditPools`, against the installed audio); no file is on both a hit and a miss slot (#4195); every slot key is valid. It prints "N of M slots mapped" (`overrideCoverage`).
5. **The tickets.** #4403 ships the two tools, their tests, and a runbook (propose, review, accept, export, commit), and also runs it for `psfx`. #4404 to #4407 are each the same run for one pack, after #4403's tools merge; the review and the commit of each pack's file is the owner's work. The reporter marks #4404 to #4407 as depending on #4403.
6. **Precedence** is as #4282: shortlist, then the pack's own map, then the project file, then the owner's saved overrides.

## Goals / non-goals

- Goals: five reviewed project files; a repeatable, gated way to make them.
- Non-goals: audio analysis; changing the loader or the owner's saved overrides; mapping `pf2e-dungeon-crawl-sounds`; auto-accepting proposals.

## Calls of mine (owner may overrule)

- Proposals are keyword matches only, so their quality is bounded by the file names; the owner's review is the quality gate.
- A slot with no proposal and no tag stays on the shortlist and goes in `unmapped`; no padding with weak guesses.
- `--accept` works one pack at a time.

## Tests

On a made-up fixture pack with made-up names (no real pack file names in tests): the proposer proposes by pattern and folder, reports counts, never writes the owner's tags; `--accept` copies proposals and leaves existing tags alone; the markdown shows `proposed:` and does not read it back; the exporter writes the expected sorted file and index entry; it refuses on a file over 3 s, a hit/miss overlap and an invalid slot key; coverage and `unmapped` print. A loader test loads an exported fixture file. Live: the owner's review of the `psfx` file in the sound preview.

## Architecture impact

Two new tools under `tools/` and a small addition to `tools/lib/sound-index.mjs`; the plan checks `docs/architecture.md`.

## Deployment impact

`data/` and `tools/` change: a world reload after the update, no restart.
