# Hash-Pin Data Check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One generic test fails whenever any `descriptionHash` row in any `data/*.json` no longer matches a real item of the pinned pf2e packs, with a reviewed allowlist for deliberate older-text pins.

**Architecture:** A shared helper `tools/lib/pf2e-description-hashes.mjs` reads the pinned packs once and returns `name -> Set(hash)` plus a set of all hashes; `tests/hash-pins-match-pf2e.test.mjs` walks every `data/*.json` row generically and checks it against the helper, with a `KNOWN_LEGACY_PINS` allowlist and a CI-fails-when-missing rule.

**Tech Stack:** Node ESM, Vitest, `tools/lib/pf2e-data-dir.mjs` (`checkPf2eDataDir`), `tools/lib/pf2e-pack-docs.mjs` (`walkJson`), `scripts/npc-prose-table.mjs` (`descriptionHash`).

**Spec:** `docs/superpowers/specs/2026-12-19-hash-pin-data-check-design.md` (#2197)

## Global Constraints

- Tests and tools only: no file under `scripts/` or `data/` changes. Deployment impact: none (no world reload); still a tooling/test change that gets a version from the release job.
- Measured by the specifier against pf2e 8.7.2: 56 files, 1,077 `descriptionHash` rows, 1,067 match a real item of the same name; 9 rows have no `name` (seven hazard-reaction rows named by `reaction`, the Vool stake row by `actionName`, one nested `fixture` copy of a row); 1 row is deliberately stale: Goblin Song's second entry in `data/npc-check-abilities.json`, hash `1c98fb1a00239a` (pf2e 8.5.0 text; the 8.7.2 Goblin War Chanter's is `098abc6aaace61`). The test must be green on today's data; re-measure these numbers in Task 2 and stop and message the planner if they differ.
- Name resolution for a row: `name`, else `reaction`, else `actionName`; a row with none of them must match some real item by hash alone. A nested `fixture` object is skipped (its parent row is the pin).
- Hash is `descriptionHash(item.system.description.value)` over every top-level document's and every embedded actor item's description.
- Pack resolution and version check: `checkPf2eDataDir()` (`PF2E_DATA_PACKS_DIR`, else `~/pf2e-data/packs/pf2e`, version must equal `EXPECTED_PF2E_VERSION`). Without a checkout the test skips locally; with `process.env.CI` set it fails with the `reason` text.
- `KNOWN_LEGACY_PINS`: `{ file, hash, reason }`; the test also fails when an allowlisted pin now matches a real item (so the list cannot rot) or no longer exists in its file. Seed: `{ file: "data/npc-check-abilities.json", hash: "1c98fb1a00239a", reason: <Goblin Song keeps the pf2e 8.5.0 text of the shared self-ability slice; the words match 8.7.2 but the @Check markup differs; re-reviewing it is a separate decision> }`.
- Failure message names the file, the row (`key` and name) and the hash, and says: pf2e changed or renamed that item, so re-read its current text, re-review the row against it (the completeness rule), update `descriptionHash` and the reviewer note; or, for a deliberate older-text pin, add it to `KNOWN_LEGACY_PINS` with its reason.
- The Rage test (`tests/npc-rage-table.test.mjs`) keeps its own tighter per-name check; migrating it is a later cleanup, not this plan.
- Left out: pins whose hash is not in `data/` JSON (constants in `scripts/`); re-reviewing the Goblin Song row.
- Locally the full generic test reads every pack once; it is run on its own (not in a batch) and takes a few seconds.

## Live data shape

| Field | Shape | How checked |
|---|---|---|
| pack documents | top-level actor/item JSON documents; actors carry `items[]`, each with `name` and `system.description.value` (HTML string) | `walkJson` over `packsDir` in the checkout layout; the live install is LevelDB (`readPackDocs`), which this test does not need: the checkout is the pinned source, as in the Rage test |
| a row | an object with `descriptionHash` (14 hex) and usually `name`; some carry `reaction` or `actionName`; some nest a `fixture` that repeats the row | Task 2 Step 1 prints the counts |

The helper's unit tests build both an actor-embedded item and a top-level item document in the real JSON shape (`system.description.value`), not only one of them.

## Review Focus

- A doctored hash in a temporary copy of a data file fails with the message naming file, row and hash. Task 2.
- An allowlisted pin that starts matching a real item fails (the list cannot rot); one that no longer exists fails. Task 2.
- A missing checkout skips locally and fails when `CI` is set. Task 2.
- A document whose items lack `system.description` does not crash the helper. Task 1.
- Rows without `name` are matched by `reaction`/`actionName`/any-item, never silently skipped. Task 2.

---

### Task 1: The shared helper

**Files:**
- Create: `tools/lib/pf2e-description-hashes.mjs`
- Test: `tests/pf2e-description-hashes.test.mjs`

**Interfaces:**
- Produces: `collectDescriptionHashes(docs: object[]): { byName: Map<string, Set<string>>, all: Set<string> }` (pure: every document's and every embedded item's `system.description.value` hashed with `descriptionHash`; a document's own `name` is keyed too); `loadPf2eDescriptionHashes({ env? }): { ok: boolean, missing?: boolean, reason?: string, byName, all }` (resolves with `checkPf2eDataDir`, walks each pack directory under `packsDir` with `walkJson`, collects once, memoises per process).

- [x] **Step 1: Write the failing tests** (`tests/pf2e-description-hashes.test.mjs`): `collectDescriptionHashes` over a top-level item doc and an actor with two embedded items returns both names with the right hashes (compute expected with `descriptionHash` of the same HTML); a document with items lacking `system.description` and one with a null description do not throw and contribute nothing; two items of one name with different texts yield a two-element set; `loadPf2eDescriptionHashes` with `env` pointing at a nonexistent directory returns `{ ok: false, missing: true }` with the `reason`.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/pf2e-description-hashes.test.mjs`, FAIL (module missing).
- [x] **Step 3: Implement** the two functions in `tools/lib/pf2e-description-hashes.mjs`; reuse `walkJson` and `checkPf2eDataDir`; the hash import is `../../scripts/npc-prose-table.mjs` (`descriptionHash`), a tools-to-scripts import that `tools/check-version-bump`-style scan guards accept (run `tests/dungeon-combat-reexports.test.mjs` and the whole-`scripts/` guards to confirm).
- [x] **Step 4: Run** the test file, PASS. **Commit** `feat(#2197): a shared pf2e description-hash helper`.

### Task 2: The generic test and the allowlist

**Files:**
- Create: `tests/hash-pins-match-pf2e.test.mjs`
- Test seam: export pure `findHashRows(json): Array<{ path, row }>` and `checkRows(rows, hashes, legacy): string[]` (the problems) from a small module `tools/lib/hash-pin-rows.mjs` (create) so the doctored-hash and allowlist cases are unit-testable without touching `data/`

**Interfaces:**
- Produces: `findHashRows(json): Array<{ pointer: string, row: object }>` walking the whole JSON value, treating any object with a string `descriptionHash` as a row and not descending into its `fixture` property; `checkRows({ file, rows, byName, all, legacy }): string[]` returning one message per bad row, per rotted allowlist entry (matches now) and per missing allowlist entry.

- [x] **Step 1: Write the failing tests** (`tests/hash-pin-rows.test.mjs`): `findHashRows` finds rows at any depth, skips the `fixture` copy, returns a pointer like `entries[3]`; `checkRows` returns no message for a row whose hash is in `byName` for its name, for a `reaction`-named row, for an `actionName` row and for a nameless row whose hash is in `all`; returns a message naming file, key, name and hash for a doctored hash, containing the re-review instruction; an allowlisted pin whose hash is in `all` produces a "now matches, remove from KNOWN_LEGACY_PINS" message; an allowlisted pin absent from the rows produces a "no longer exists" message; an allowlisted pin that does not match produces nothing.
- [x] **Step 2: Run to verify failure. Step 3: Implement** `tools/lib/hash-pin-rows.mjs` and the generic test: `tests/hash-pins-match-pf2e.test.mjs` loads `loadPf2eDescriptionHashes()`; if missing or not ok: skip locally and `throw`/fail when `process.env.CI`; otherwise reads every `data/*.json` (non-recursive plus any subdirectory with JSON, check `ls data`), runs `checkRows` per file with the seeded `KNOWN_LEGACY_PINS` and expects no problems. Step 4 (measure): temporarily log the totals and confirm 56 files, 1,077 rows, 1,067 name matches, 9 name-less, 1 legacy; stop and message the planner if not; remove the logging.
- [x] **Step 5: Run** `npx vitest run tests/hash-pin-rows.test.mjs tests/hash-pins-match-pf2e.test.mjs tests/pf2e-description-hashes.test.mjs`, PASS on today's data; then doctor one hash in a scratch copy (not in the repo) inside the unit test only, as above. **Commit** `feat(#2197): every hash-pinned data row must match a real pf2e item`.

### Task 3: Gate and PR

- [x] **Step 1:** Run the three new files plus `tests/pf2e-data-dir.test.mjs tests/pf2e-data-dir-tools.test.mjs tests/npc-rage-table.test.mjs` and the ~31 whole-`scripts/` scan guards through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`; green. Confirm CI fetches the pf2e tag for the `test` job (`grep -n "pf2e" .github/workflows/*.yml`): the CI-fails-when-missing rule depends on it; if CI does not fetch it, stop and message the planner.
- [x] **Step 2:** PR "Refs #2197, stays open" (no closing keyword), automerge with explicit `--subject/--body`; #2197 to `in review`, then `verification` (the ops-verifier confirms the test is green on main; no live check). Deployment impact: none. (skipped: PR left to the worker; live gate left to the ops-verifier; versions are assigned at merge)

## Self-review

Spec design 1 Task 1; 2 and 3 Task 2; 4 Global Constraints and Task 3 Step 1; 5 Task 2; 6 and Left out Global Constraints. Testing paragraph: green on today's data (Task 2 Step 5), doctored hash and rotted allowlist (Task 2 Step 1), missing checkout locally and under CI (Task 1 and Task 2). Architecture impact none.

## Review notes

- The pure `findHashRows`/`checkRows` split is the plan's choice so the failure cases are testable without editing real data files.
- The 56/1,077/1,067/9/1 numbers are the specifier's measurements; Task 2 re-measures them before relying on them.
