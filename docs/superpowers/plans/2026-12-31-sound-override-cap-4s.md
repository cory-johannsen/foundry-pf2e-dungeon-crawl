# Sound override cap 3 s to 4 s Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Raise the one pool-sound length cap, `MAX_POOL_SOUND_SECONDS`, from 3 s to 4 s so the exporter, audit tool, bundled-pool CI check and Sound Preview marker all agree on 4 s (#4506).

**Architecture:** One constant in the leaf `scripts/sound-duration.mjs` changes; every reader derives from it, so no logic changes. Tests are updated first (they pin the number), then the constant, then each hard-coded "3 s" in comments and docs.

**Tech Stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-31-sound-override-cap-4s-design.md`

**Depends on:** nothing. It unblocks #4403 Task 7 (the psfx data PR).

## Global Constraints

- One cap everywhere (owner, 2026-12-31): "over" stays strictly greater; exactly 4 s passes, over 4 s refuses with `over 4 s: <slot>: <file> (N s)`.
- No change to the hit/miss rule, the pool size limit or the unreadable-length refusal.
- Older specs and plans for #4195, #4172 and the like are history and stay unchanged. The one plan that is edited is `2026-12-30-sound-override-pack-runs.md` (spec item 2).
- Fixtures and tests use made-up file names, never a real pack's files.
- Agents never bump `module.json`; the release job versions the merge (the constant is installed module code).
- Targeted tests only, plus the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Shape | How checked |
|---|---|---|
| `MAX_POOL_SOUND_SECONDS` | number constant in `scripts/sound-duration.mjs` line 8 | read the file |
| Sound length | seconds as a float, `null` when unreadable | `oggDurationSeconds`, `wavDuration` in `tools/lib/audio-duration.mjs`; the preview reads `Audio.duration` |
| Preview "long" marker | `seconds > MAX_POOL_SOUND_SECONDS` at `scripts/sound-duration.mjs` ~113 | read the file |

No Foundry document is read or written, so no live-shape fixture beyond the numbers above is needed.

## Review Focus

- A file of exactly 4.000 s passes; 4.001 s refuses (Task 1, the pool-duration test and the export test).
- A 3.5 s file (the 171 refused file-slot pairs are 3.50 s) now passes the exporter and the preview shows no long marker (Task 1).
- The default limit of `auditPools` follows the constant, and an explicit `limit` argument still wins (Task 1).
- The bundled default pools still pass, since all are at most 3 s today (Task 1, `sound-pool-durations`).
- The refusal text derives from the constant, so it reads `over 4 s` (Task 1, export test).

## File Structure

- Modify `scripts/sound-duration.mjs`: the constant (line 8).
- Modify `tests/sound-pool-durations.test.mjs`, `tests/sound-override-export.test.mjs`, `tests/export-sound-overrides-cli.test.mjs`, `tests/sound-duration-audit.test.mjs`, `tests/sound-override-files.test.mjs` (comment only).
- Modify comments and docs: `tools/export-sound-overrides.mjs` (header comment, line 3), `docs/sound-override-runbook.md` (lines ~41, ~51), `docs/superpowers/plans/2026-12-30-sound-override-pack-runs.md` (lines 19, 27, 79), `docs/architecture.md` (the sentences naming the constant's value: ~366 "3 s / hit-miss / slot-key gate" and "(the 3 s constant)", ~387 "the 3 s cap", and the #4195 sentence ~1744 "`MAX_POOL_SOUND_SECONDS` (3, still no imports)").

## Task 1: Raise the cap to 4 s

**Files:** the list under File Structure.

**Interfaces:**
- Produces: `export const MAX_POOL_SOUND_SECONDS = 4;` (same name and export, new value). No other signature changes.

- [ ] **Step 1: Update the tests first**
  - `tests/sound-pool-durations.test.mjs` "the limit": rename to "is 4 seconds, and 4.000 s is not over while 4.001 s is"; `expect(MAX_POOL_SOUND_SECONDS).toBe(4)`; the two granules become `176400` (44.1 kHz, exactly 4 s, not over) and `176401` (over).
  - `tests/sound-override-export.test.mjs` (~37): "a file over 4 s refuses and names its seconds; exactly 4 s passes". The long fixture becomes 5 s (`/strikeMiss.*a\/long\.wav.*5\.00 s/`), the edge fixture 4 s; add `lengths.set(`${M}/a/mid.wav`, 3.5)` and assert `build({ "a/mid.wav": ["strikeMiss"] }).problems` equals `[]`; assert the refusal text starts with `over 4 s: strikeMiss: `.
  - `tests/export-sound-overrides-cli.test.mjs` (~80): "a file over 4 s, ..."; `put("s/long.wav", wav(5))` and the regex `/5\.00 s/`.
  - `tests/sound-duration-audit.test.mjs`: ~16 "a 4.5 s file is long, exactly 4 s is not, a null length is unknown" (move the 3.5 and 3 fixtures to 4.5 and 4); ~32 "the limit is a parameter that defaults to 4 s" (default-limit assertions at 4, an explicit `limit: 3` still flags a 3.5 s file); ~86 preview: "marks a length over 4 s, not 4 s, not 1 s" with `fill(4.5)` (text `0:05`, marked) and `fill(4)` and `fill(3.5)` unmarked.
  - Comment in `tests/sound-override-files.test.mjs` line 3: "4 s cap".
- [ ] **Step 2: Run them to see them fail**
  Run: `npx vitest run tests/sound-pool-durations.test.mjs tests/sound-override-export.test.mjs tests/export-sound-overrides-cli.test.mjs tests/sound-duration-audit.test.mjs`
  Expected: FAIL on the pin, the 3.5 s file and the `over 4 s` text.
- [ ] **Step 3: Change `MAX_POOL_SOUND_SECONDS` to 4 in `scripts/sound-duration.mjs`**
  Nothing else in that file changes; `tools/lib/sound-override-export.mjs` and `tools/lib/sound-duration-audit.mjs` import the constant and need no edit.
- [ ] **Step 4: Update the hard-coded "3 s" wording** in the comment and docs files listed under File Structure. Leave the #4195 and #4172 specs and plans alone. Verify with `grep -rn "3 s" docs/sound-override-runbook.md tools/export-sound-overrides.mjs docs/superpowers/plans/2026-12-30-sound-override-pack-runs.md`: no cap mention left. For `docs/architecture.md` only the cap sentences change; it is prose, so no graph or `GROUPS` edit (the import graph is unchanged).
- [ ] **Step 5: Run the targeted tests and the scan guards**
  Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-pool-durations.test.mjs tests/sound-override-export.test.mjs tests/export-sound-overrides-cli.test.mjs tests/sound-duration-audit.test.mjs tests/sound-override-files.test.mjs $(grep -ln readdirSync tests/*.test.mjs)`
  Expected: all PASS, including the bundled default pools.
- [ ] **Step 6: Commit** `fix(#4506): raise the sound override cap from 3 s to 4 s` with "Refs #4506, stays open" (no closing keyword). The PR is not docs-only (it changes `scripts/`), so the release job assigns the version.

## Gate

- **Deployment impact:** `scripts/sound-duration.mjs` is installed module code, so the release job assigns a version on merge. Nothing needs a container restart; the owner's Foundry picks it up on update.
- **Architecture impact:** prose only: the `docs/architecture.md` sentences that give the constant's value change (Step 4). No import changes, so no `GROUPS` or graph edit, and no `update-architecture-docs` rewiring.
- **Check:** the targeted run above passes. After merge the ops-verifier re-runs `tools/export-sound-overrides.mjs` for the psfx pack: the 171 file-slot pairs of 3.50 s no longer refuse (read-only on the live world).

## Self-review

- Spec coverage: item 1 (constant, strict "over") Step 3; item 2 (every hard-coded 3 s) Step 4; item 3 (tests first) Steps 1-2; item 4 (history unchanged) Global Constraints. Gaps: none.
- No departure from the spec. The file list adds `docs/architecture.md` lines ~387 and ~1744 beside the ~366 sentence the spec names.
- Type consistency: the one name `MAX_POOL_SOUND_SECONDS` is unchanged everywhere.
- Proportion: one task, no code blocks beyond values.
