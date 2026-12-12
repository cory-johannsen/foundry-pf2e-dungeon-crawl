# The Seven Remaining pf2e-data Readers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Seven more files that read the pf2e packs (four audit tools, the art-pack build, two tests) resolve and version-check the data directory through `tools/lib/pf2e-data-dir.mjs`, like the six tools and eight tests of #1909.

**Architecture:** The helper gains `PF2E_SYSTEM_PACKS_DIR` as an additive alias. A new `tools/lib/pf2e-pack-docs.mjs` reads a pack's documents from either layout (the `~/pf2e-data` git checkout's JSON source files, or a live install's LevelDB), because the four tools and the build only know the live-install layout today. Each tool swaps its own directory check for `pf2eDataDirOrExit`; each test uses `checkPf2eDataDir` / `requirePf2eDataDir`.

**Tech Stack:** Node ESM tools, vitest, `@foundryvtt/foundryvtt-cli` (`extractPack`, `compilePack`).

**Spec:** `docs/superpowers/specs/2026-12-12-pf2e-data-readers-design.md`; follows `docs/superpowers/specs/2026-12-10-pf2e-data-dir-version-check-design.md` (#1909).

## Global Constraints

- Expected version `8.7.2` (`EXPECTED_PF2E_VERSION`). Precedence: `PF2E_DATA_PACKS_DIR`, then `PF2E_SYSTEM_PACKS_DIR` (alias), then `~/pf2e-data/packs/pf2e`. `PF2E_DATA_ALLOW_VERSION=<x>` is the only override.
- Each tool prints the version read to stderr and exits 1 on a mismatch or a missing directory; each test skips only when the directory is missing and fails on a mismatch.
- The art-pack build loses its `/srv/foundry/data/Data/systems/pf2e/packs` default. The art module's `modules/art/` files are not touched, so only the code module's `version` bumps.
- Tooling and tests only: no runtime change, no deployment impact. It is not docs-only, so the worker bumps `module.json` (fetch first; never reuse a number; update the `download` URL).
- "Refs #1922, stays open" in the PR; the ticket closes at merge per the spec (no closing keyword in the plan PR, which is docs-only).

## Review Focus

- A `~/pf2e-data` checkout has no `system.json` and no LevelDB, so the four tools and the build, which read `<packs>/../system.json` and call `extractPack`, would fail on the very directory the helper resolves. Task 1's reader must work on both layouts (Tasks 2 and 3 pin it).
- `PF2E_SYSTEM_PACKS_DIR` set to a live install still works but is version-checked; the pointed-at install has `system.json` (version) beside `packs`, not `package.json` at the root: the helper reads the version from `<root>/package.json` and `system.json`, so Task 1 pins a live-install-shaped fake.
- The 8.7.2 checkout lacks the pack directory `fall-of-plaguestone-bestiary` that `data/creature-art.json` names; the build must report it by name, not crash with a stack trace (Task 3).
- The committed audit reports embed the "Regenerate:" line, so changing the wording makes `tests/feat-audit-report.test.mjs` fail until the reports are regenerated (Task 4).
- A future data-reading tool that is not added to the tool list must fail a test (Task 5).

## Planner findings

- **Layout gap (spec drift).** The spec treats this as a helper swap. The seven files do not read the same layout as the helper's directory: `audit-archetype-feats.mjs` (`readPackDocs`), `audit-creature-environments.mjs` (`readSourcePacks`) and `build-creature-art-pack.mjs` (`readPackDirectories`, line 38) read `<packsDir>/../system.json` and extract LevelDB; `audit-toggle-marked-effects.mjs` extracts `feat-effects`; `audit-character-reactions.mjs` handles both. `~/pf2e-data/packs/pf2e/<pack>/` holds JSON source files (nested for `feats`) and there is no `system.json`. So Task 1 adds one shared reader and the tools use it; without it they fail at the new default.
- **Pack names.** Pack `pf2e.<name>` is the directory `<packsDir>/<name>` in the checkout (57 of the 58 packs in `data/creature-art.json` resolve; `fall-of-plaguestone-bestiary` does not exist in 8.7.2). A live install maps names to paths through `system.json`; the reader uses it when present.
- **`tests/scouts-charge-feint-text.test.mjs`** already reads `PF2E_SYSTEM_PACKS_DIR` as a fallback and is not one of the seven; it moves onto the helper's resolution in Task 4 so the alias has one definition.
- **Reports.** The five `docs/audits/*-feat-audit.md` files contain the old line; they are rendered from committed fixtures (`renderAuditReport`), so regeneration is offline and needs no pf2e data.

---

### Task 1: Alias and the layout-aware pack reader

**Files:**
- Modify: `tools/lib/pf2e-data-dir.mjs` (`resolvePf2eDataDir`, header comment)
- Create: `tools/lib/pf2e-pack-docs.mjs`
- Test: `tests/pf2e-data-dir.test.mjs`, `tests/pf2e-pack-docs.test.mjs` (new)

**Interfaces:**
- Produces: `resolvePf2eDataDir` reading `env.PF2E_DATA_PACKS_DIR || env.PF2E_SYSTEM_PACKS_DIR || ~/pf2e-data/packs/pf2e`; `readPackDocs(packsDir, packName, { scratchDir, fs? }) => Promise<object[]>` (every document of the pack: JSON source files found recursively under `<packsDir>/<packName>`, or, when that directory holds LevelDB files (`CURRENT` or `.ldb`), the documents extracted from a LOCK-free copy in `scratchDir`; a pack missing from the directory throws `pack <packName> not found in <packsDir>`); `packNamesIn(packsDir)` is not needed.

- [ ] **Step 1: Write the failing tests.** Precedence: `PF2E_DATA_PACKS_DIR` wins over `PF2E_SYSTEM_PACKS_DIR`, which wins over the default; with only `PF2E_DATA_PACKS_DIR` set the six existing tools resolve as before (the existing tests stay green). `readPackDocs` over a fake JSON-source pack (nested folders, a non-document `.json` array ignored) returns the documents; over a missing pack throws the named error; a LevelDB-shaped dir is passed to a stubbed extractor (inject `extract` for the test) and its LOCK is not copied.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/pf2e-data-dir.test.mjs tests/pf2e-pack-docs.test.mjs` FAIL.
- [ ] **Step 3: Implement** the alias and `readPackDocs` (the JSON walk is the one `audit-character-reactions.mjs` has in `walkJson`; move it here and have that tool import it in Task 2).
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#1922): PF2E_SYSTEM_PACKS_DIR alias and a layout-aware pack reader`.

---

### Task 2: The four audit tools

**Files:**
- Modify: `tools/audit-archetype-feats.mjs` (header line 25, `readPackDocs` ~221, main ~255, Regenerate line 187), `tools/audit-character-reactions.mjs` (header line 5, `loadFeats`, main 94), `tools/audit-creature-environments.mjs` (header line 4, `readSourcePacks` 22, main 158), `tools/audit-toggle-marked-effects.mjs` (header line 6, main 72)
- Test: `tests/pf2e-data-dir-tools.test.mjs`

**Interfaces:**
- Consumes: Task 1's `readPackDocs` and `pf2eDataDirOrExit`.
- Produces: the four tools take their directory from `pf2eDataDirOrExit()`, read packs with `readPackDocs`, and keep their output unchanged. `audit-creature-environments.mjs` keeps its exported `readSourcePacks(packsDir, packNames, scratchDir)` signature (its tests use it).

- [ ] **Step 1: Write the failing tests.** Add the four tools to the `TOOLS` list of `tests/pf2e-data-dir-tools.test.mjs` (the file's loop already asserts: no inline fallback, helper imported, wrong version exits non-zero naming directory/found/expected, missing directory exits non-zero with a `PF2E_DATA_PACKS_DIR` hint). The tool path pattern is `tools/audit-<name>.mjs`; the four names are `archetype-feats`, `character-reactions`, `creature-environments`, `toggle-marked-effects`. Add a happy-path case for `audit-toggle-marked-effects` against a fake 8.7.2 directory holding a `feat-effects` pack: stderr's first line is `pf2e data 8.7.2 at <dir>` (it writes a data file, so run it with its output path redirected if it has one; otherwise assert on a fake directory with `--check`-style dry run and note which tool allowed it).
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement** the swaps: delete each tool's own `existsSync`/"Set PF2E_SYSTEM_PACKS_DIR" check; header and "does not exist" wording name `PF2E_DATA_PACKS_DIR`; the version line goes to stderr as for the six.
- [ ] **Step 4: Run to verify they pass,** then `npx vitest run tests/pf2e-data-dir-tools.test.mjs tests/creature-environment-patterns.test.mjs tests/creature-environments-data.test.mjs`. PASS.
- [ ] **Step 5: Commit** `feat(#1922): four audit tools use the shared pf2e data directory check`.

---

### Task 3: The art-pack build

**Files:**
- Modify: `tools/build-creature-art-pack.mjs` (`readPackDirectories` 37, `buildCreatureArtPack` ~86–125, the main block ~239–252)
- Test: `tests/build-creature-art-pack.test.mjs`, `tests/pf2e-data-dir-tools.test.mjs`

**Interfaces:**
- Consumes: Task 1's `readPackDocs`; `pf2eDataDirOrExit`.
- Produces: `buildCreatureArtPack({ systemPacksDir, ... })` keeps its signature but reads each source pack through `readPackDocs` (the `system.json` lookup survives only inside the reader for live installs); a pack the directory lacks throws `Pack "<pack>" is not in <packsDir>` naming it; the main block takes `systemPacksDir` from `pf2eDataDirOrExit()` with no `/srv/foundry` default; `assertSafeOutputDirs` is unchanged.

- [ ] **Step 1: Write the failing tests.** The existing build tests stay green on their JSON-pack fakes (`tests/build-creature-art-pack.test.mjs:61` builds a fake `sys/packs`; keep both a `system.json` fake and add a JSON-source fake). New: a pack missing from the directory throws the named error, not a stack of `ENOENT`; `readFileSync(tools/build-creature-art-pack.mjs)` contains no `/srv/foundry`; add `build-creature-art-pack` to the tool list in `pf2e-data-dir-tools.test.mjs` with its own path pattern (`tools/build-creature-art-pack.mjs`) and a wrong-version case.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement.** `readPackDirectories` stays exported (tests use it) but is only called by the reader on a live install.
- [ ] **Step 4: Run to verify they pass.** `npx vitest run tests/build-creature-art-pack.test.mjs tests/pf2e-data-dir-tools.test.mjs` PASS.
- [ ] **Step 5: Commit** `feat(#1922): the art-pack build reads a version-checked pf2e directory`.

---

### Task 4: The two tests, the Regenerate lines and the reports

**Files:**
- Modify: `tests/feat-audit-report.test.mjs` (lines 26 and 85), `tests/character-reaction-coverage.test.mjs` (header lines 8–9 and a data check), `tests/scouts-charge-feint-text.test.mjs` (line 9: resolve through the helper), `tools/audit-archetype-feats.mjs` (line 187's Regenerate text), `docs/audits/*-feat-audit.md` (regenerated)
- Test: the same two test files

**Interfaces:**
- Produces: the Regenerate line reads `` Regenerate: `PF2E_DATA_PACKS_DIR=... node tools/audit-archetype-feats.mjs <group>` ``; the test messages say `PF2E_DATA_PACKS_DIR=<path>`. The two tests call `checkPf2eDataDir()` once at the top, add a case `it.skipIf(data.missing)("the pf2e data directory is the expected version", () => { requirePf2eDataDir(); })` (these two tests otherwise read only committed fixtures and reports, so this one case is where the version check lives), and nothing else changes.

- [ ] **Step 1: Write the failing tests.** In `feat-audit-report.test.mjs`, change the expected substring on line 26 to the new Regenerate text; add the version case to both tests.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/feat-audit-report.test.mjs tests/character-reaction-coverage.test.mjs` FAIL (the committed reports still carry the old line).
- [ ] **Step 3: Implement** the wording change in the tool and the two tests, then regenerate the five reports offline from their fixtures with the repo's own renderer (`renderAuditReport(fixture, group)` over `tests/fixtures/<GROUPS[group].fixture>`, written to `docs/audits/<reportFileFor(group)>`; a small one-off script in the scratchpad), and confirm the diff is the one line per report.
- [ ] **Step 4: Run to verify they pass.** PASS, including the "committed reports are current" cases.
- [ ] **Step 5: Commit** `feat(#1922): the two pf2e-reading tests use the shared check; reports say PF2E_DATA_PACKS_DIR`.

---

### Task 5: The coverage test, README and version bump

**Files:**
- Modify: `tests/pf2e-data-dir-tools.test.mjs` (final tool list), `README.md` (lines ~131 and ~344–345), `module.json` (`version`, `download`)
- Test: `tests/pf2e-data-dir-tools.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: a test that lists every file under `tools/` and `tests/` that mentions the pf2e packs by `PF2E_DATA_PACKS_DIR`, `PF2E_SYSTEM_PACKS_DIR` or `pf2e-data/packs`, and fails when one is not in the data-reading list (the helper itself, `tests/pf2e-data-dir*.test.mjs` and a short named allowlist of tests that only look up one file are the exceptions; the allowlist names each file with a one-line reason). Today that allowlist is the fourteen tests that read one file through `process.env.PF2E_DATA_PACKS_DIR ?? ...` (`grep -ln "pf2e-data" tests/*.mjs`), so the test also keeps a future tool from being missed.

- [ ] **Step 1: Write the failing test** (the scan above) and run it: FAIL naming the files not yet listed or allowlisted.
- [ ] **Step 2: Implement** the list/allowlist so it passes, with the seven files and the six existing tools in the list.
- [ ] **Step 3: README.** Line ~131: `npm run audit:environments` points at `PF2E_DATA_PACKS_DIR` (or the alias) and the version check; lines ~344–345: `packs:build` reads the packs from the version-checked pf2e directory (`PF2E_DATA_PACKS_DIR`, alias `PF2E_SYSTEM_PACKS_DIR`, default `~/pf2e-data/packs/pf2e`), no live-install default, `PF2E_DATA_ALLOW_VERSION` for a deliberate other version.
- [ ] **Step 4: Bump the version.** `git fetch`; next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL. `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 5: Run the neighbours.** `npx vitest run tests/pf2e-data-dir.test.mjs tests/pf2e-pack-docs.test.mjs tests/pf2e-data-dir-tools.test.mjs tests/feat-audit-report.test.mjs tests/character-reaction-coverage.test.mjs tests/build-creature-art-pack.test.mjs tests/creature-environment-patterns.test.mjs tests/creature-environments-data.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [ ] **Step 6: Commit** `feat(#1922): every pf2e-data reader is listed and version-checked (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body`; the spec says the ticket closes at merge since the tests cover the work, so the worker may use a closing keyword in that PR.

---

## Gate

- **Architecture impact:** a new `tools/lib/pf2e-pack-docs.mjs` imported by four tools and the build; `docs/architecture.md` covers `scripts/` and `tools/agent-service/`, so no refresh is expected (confirm with `update-architecture-docs` and note the result in the PR).
- **Deployment impact:** none (tooling and tests); bumps `module.json`.
- **Verification:** each of the seven prints `pf2e data 8.7.2 at <dir>` and exits 1 on a wrong version (fake directories in `tests/pf2e-data-dir-tools.test.mjs`); one real run of `npm run audit:character-reactions -- --check` and `npm run packs:check` against `~/pf2e-data` before the PR.
- **Owner review points:** (1) the layout gap: the four tools and the build gain a second reading path (JSON source), so `packs:build` now builds from the checkout instead of the live install; (2) 8.7.2's checkout lacks `fall-of-plaguestone-bestiary`, so a full `packs:build` may need that creature-art row re-pointed or skipped (a separate ticket); (3) `scouts-charge-feint-text.test.mjs` moves to the helper's resolution.
