# Art Pack Build Against the Pinned pf2e 8.7.2 Data Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A real `npm run packs:build` and `npm run audit:environments` complete against the `~/pf2e-data` 8.7.2 checkout: the pack resolver finds `fall-of-plaguestone-bestiary`, the 40 moved docIds are re-pointed, and a test catches a future mismatch.

**Architecture:** Three independent fixes. `locate` in `tools/lib/pf2e-pack-docs.mjs` also resolves a declared pack through the checkout's `system.pf2e.json`. `data/creature-art.json` entries whose `pack` moved in 8.7.2 are re-pointed (Erinys gets a new `docId` as well). A new guard test checks every entry resolves in its named pack. The committed compiled pack is not rebuilt (CLAUDE.md: only at the end of an art batch).

**Tech Stack:** Node 20 ESM tools, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-art-pack-data-source-design.md` (#2676; refs #1922, #2700)

## Global Constraints

- Never hand-edit `modules/art/packs/generated-creature-art/`; do not run `packs:build` against it. The real build in Task 3 writes to a scratch directory only.
- Entries keep their `id`, `name`, `level` and `art`; only `pack` (form `pf2e.<pack-name>`) and, for Erinys, `docId` change. Art files are not touched.
- The resolver changes only add a lookup; the live-install (`../system.json`) and direct-directory resolution keep working and a pack no source declares still resolves to `null`.
- Reads `~/pf2e-data` (tag `pf2e-8.7.2`) only; the guard test skips when the data is absent, as the other pf2e-data tests do (`resolvePf2eDataDir` / the skip pattern in `tests/pf2e-data-dir-tools.test.mjs`).
- Docs-only is not the case here: `tools/`, `tests/` and `data/` change, so the merge job versions it (agents do not bump). Targeted tests only.

## Live data shape (per field)

| Field | Live shape | Checkout shape | How checked |
|---|---|---|---|
| pack declaration | a live install: `<packsDir>/../system.json` `packs: [{ name, path, label }]` with `path` like `packs/fall-of-plaguestone` | the checkout: `<packsDir>/../../system.pf2e.json` with the same `packs` entries (`name: "fall-of-plaguestone-bestiary"`, `path: "packs/fall-of-plaguestone"`) | the file at `~/pf2e-data/system.pf2e.json`; `readPackLabels` reads both |
| pack directory | LevelDB (`CURRENT`, `*.ldb`) | JSON files under `packs/pf2e/<dir>` (e.g. `fall-of-plaguestone/`) | `isLevelDb` |
| art entry | `{ id, pack: "pf2e.<name>", docId, name, level, art }` in `data/creature-art.json` (5,928 entries) | same | the file |

Fixtures in Task 1 write both declaration files with this shape into a temp tree.

## Review Focus

- A pack declared only in the checkout's `system.pf2e.json` resolves; one declared in neither returns `null`/throws as before. Task 1.
- The `path` in a declaration may be `packs/<dir>`; the resolver takes the last segment inside `packsDir`, so `packs/pf2e/<dir>` and `packs/<dir>` both land on the same directory. Task 1.
- Re-pointed entries still resolve to the same creature by name. Task 2.
- A future mismatch (an entry whose docId is in another pack or absent) fails the guard with the entry's name and pack. Task 3.

---

### Task 1: The resolver finds checkout-declared packs

**Files:**
- Modify: `tools/lib/pf2e-pack-docs.mjs` (`declaredPath` / `locate`)
- Test: `tests/pf2e-pack-docs.test.mjs` (extend)

**Interfaces:**
- Produces: `locate(packsDir, packName)` additionally tries `<packsDir>/../../system.pf2e.json`: when it declares `packName` with a `path`, the candidate is `join(packsDir, basename(decl.path))`, taken when it exists. Order: live `../system.json` first, then the checkout declaration, then the directory named `packName`. `hasPack` and `readPackDocs` inherit it (no signature changes).

- [x] **Step 1: Write the failing tests** in a temp tree: (a) a checkout layout (`root/system.pf2e.json` declaring `fall-of-plaguestone-bestiary` at `packs/fall-of-plaguestone`, JSON docs under `root/packs/pf2e/fall-of-plaguestone`): `hasPack` is true and `readPackDocs` returns the documents; (b) a live layout (`../system.json`) still resolves; (c) a pack whose directory name equals its pack name still resolves; (d) a name declared nowhere and with no directory is `hasPack` false and `readPackDocs` throws `pack ... not found`; (e) a malformed `system.pf2e.json` falls through to the direct directory. Test (a) must fail first.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/pf2e-pack-docs.test.mjs`.
- [x] **Step 3: Implement** in `declaredPath`/`locate`. **Step 4: Run** the file plus `tests/pf2e-data-dir.test.mjs tests/pf2e-data-dir-tools.test.mjs tests/build-creature-art-pack.test.mjs tests/check-creature-art-pack.test.mjs`, PASS.
- [x] **Step 5: Commit** `fix(#2676): resolve declared packs through the checkout's system.pf2e.json`.

### Task 2: Re-point the 40 entries

**Files:**
- Modify: `data/creature-art.json`
- Test: `tests/creature-art.test.mjs`, `tests/creature-art-layout.test.mjs`, `tests/creature-art-assets.test.mjs` (existing; must still pass)

- [x] **Step 1:** With a throwaway script in the scratchpad (not committed): for each entry whose `docId` is absent from its named pack under `~/pf2e-data/packs/pf2e`, find the same `docId` in the other packs and print `id | old pack | new pack`; for a docId found nowhere (expected: Erinys `ETNlci6VnSthx5V6`), find the creature by exact `name` in all packs and print it. Expected: 39 moved (most to `feybound-bestiary`, some to `lost-omens-bestiary`) and one missing. Paste the table on #2676.
- [x] **Step 2:** Apply it: set each moved entry's `pack` to `pf2e.<new pack>`; Erinys gets `pack: "pf2e.lost-omens-bestiary"` and `docId: "KrxJlsL2iG1cuaYq"` after confirming the 8.7.2 document's name is `Erinys` and its level matches the entry's. Anything the table cannot place (name found in several packs, or none) stops the task and goes to the dispatcher; do not guess. Keep the file's formatting (diff touches only those lines).
- [x] **Step 3:** Run `git diff --stat data/creature-art.json` (expected 40 entries changed, about 41 changed lines for the docId), then the three existing creature-art tests and `node tools/check-creature-art-pack.mjs` (expected: reports the pack lagging, 40 stale entries; exit 0 without `--strict`).
- [x] **Step 4: Commit** `fix(#2676): re-point 40 creature-art entries to their 8.7.2 packs`.

### Task 3: The guard test and the real-build proof

**Files:**
- Create: `tests/creature-art-data-source.test.mjs`

**Interfaces:**
- Consumes: `resolvePf2eDataDir`, `readPackDocs` / `hasPack`.
- The test: for each pack named in `data/creature-art.json` (`pf2e.<name>` stripped), read the pack once (cached) and assert every entry's `docId` is a document `_id` in it; failures list `<entry id> (<name>): <docId> not in <pack>`. Skipped (`describe.skipIf`) when the data directory is missing or its version is not the pinned one, as the other pf2e-data tests do.

- [x] **Step 1: Write the test** and a small unit part that runs the check function on a fixture with a stale `pack` (a docId in pack B named as pack A) and asserts the failure names the entry; a fixture whose pack is missing entirely fails with the pack name. **Step 2: Run** `npx vitest run tests/creature-art-data-source.test.mjs`: with Task 2 reverted it fails listing the 40, with it applied it passes (run once each to prove it bites).
- [x] **Step 3 (real-build proof, read-only to the repo):** run `PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e npm run packs:build -- --out <scratchpad dir>` (check `tools/build-creature-art-pack.mjs` for its output option; if it has none, copy the repo to the scratchpad first and run it there) and `npm run audit:environments` with its report redirected the same way; both must exit 0 with no skipped or missing entries. Paste the tail of each on #2676. If the build offers no way to avoid writing `modules/art/packs/`, stop and tell the dispatcher rather than rebuilding the committed pack.
- [x] **Step 4: Commit** `test(#2676): every creature-art entry resolves in its named 8.7.2 pack`.

### Task 4: Gate and PR

- [x] **Step 1:** Run `tests/pf2e-pack-docs.test.mjs tests/creature-art-data-source.test.mjs tests/creature-art.test.mjs tests/creature-art-layout.test.mjs tests/creature-art-assets.test.mjs tests/creature-art-pack.test.mjs tests/build-creature-art-pack.test.mjs tests/check-creature-art-pack.test.mjs tests/pf2e-data-dir.test.mjs tests/pf2e-data-dir-tools.test.mjs tests/module-manifests.test.mjs` through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run ...`; green.
- [ ] **Step 2:** PR `Refs #2676, stays open` (no closing keyword), automerge with explicit `--subject/--body`; the ticket goes to `in review` then `verification` (the owner or ops-verifier confirms a real `packs:build` on the host). Deployment impact: `tools/` and `data/` only, no restart; the merge job gives a code version. The compiled pack is rebuilt at the next art batch end; until then `packs:check` shows 40 stale entries (expected).

## Self-review

Spec design 1 Task 1; 2 Task 2; 3 Task 3; 4 Task 3 Step 3; 5 left out (#2700). Testing paragraph: resolver cases Task 1, guard and stale-pack fixture Task 3, real-shape fixtures Task 1.

## Review notes

- Erinys is mapped by name; Step 2 of Task 2 checks the new document's name and level against the entry before applying (spec owner-review point).
- Re-pointing changes which per-book pack each entry compiles into at the next rebuild (spec owner-review point).
