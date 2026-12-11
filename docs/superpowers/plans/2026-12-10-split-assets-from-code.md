# Split Static Assets from Code Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A routine code update downloads about 50 MB instead of about 730 MB: creature art and its compiled packs move to a second module, `pf2e-dungeon-crawl-art`, released from this repo as its own GitHub release zip with its own rarely changing version.

**Architecture:** `modules/art/` holds the art module (own `module.json`, `assets/creature-art/`, `packs/generated-creature-art/`). A new pure `scripts/art-module.mjs` is the single owner of the art module id, its path prefix and the active check; `creatureArtPath` returns the full art-module path. A `ready` migration rewrites old-prefix paths on world documents once. A GitHub Actions workflow zips and releases each module when its own `module.json` version changes.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, GitHub Actions, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-split-assets-from-code-design.md` (#1992)

## Global Constraints

- Art module: id `pf2e-dungeon-crawl-art`, in `modules/art/module.json` with its own `version`; contains `assets/creature-art/` and `packs/generated-creature-art/` only (plus its manifest). The code module keeps `scripts/`, `data/`, `lang/`, `templates/`, `styles/` and the other assets (about 40 MB). The move is `git mv` (history stays; shrinking it is out of scope).
- Old art prefix: `modules/pf2e-dungeon-crawl/assets/creature-art/`. New: `modules/pf2e-dungeon-crawl-art/assets/creature-art/`.
- Releases: tag `v<version>` for the code module and `art-v<version>` for the art module; each `module.json` `manifest` stays on the raw `main` file; `download` is the version-specific release asset URL (`https://github.com/cory-johannsen/foundry-pf2e-dungeon-crawl/releases/download/<tag>/module.zip`), never `releases/latest` (the latest release can belong to the other module). A test enforces that each `download` contains its own version. The code zip excludes `tests/`, `docs/`, `tools/`, `node_modules`, `.claude`, `modules/`; the art zip has its `module.json` at the zip root and no code.
- The code module lists the art module in `relationships.requires` with its manifest URL (like `pf2e-auto-action-tracker`, `module.json:676`).
- Missing or inactive art module: creature art falls back to the system's art and the GM gets one warning naming the module.
- Migration: world setting `artModuleMigrated`; GM client only; rewrites only old-prefix paths; idempotent; failure leaves the flag unset; skipped with a warning when the art module is inactive.
- Versioning rule (CLAUDE.md): code changes bump the code module's `version`, art or pack changes the art module's, a change to both bumps both; docs-only merges still do not bump. The CLAUDE.md edit is part of Task 6 and is called out for the owner's review in the PR (CLAUDE.md governs every agent).
- Foundry 14 only. Deployment impact: an `ops` step (see the gate). Architecture impact: `docs/architecture.md` gains the two-module layout and release flow (Task 6).

## Planner findings

- **The spec's "callers need no change" does not hold.** `creatureArtPath` returns the relative `creature-art/<file>` and its three callers build `` `modules/${MODULE_ID}/assets/${creatureArtPath(f)}` `` themselves (`encounter-generator.mjs:131`, `dungeon-scene.mjs:1455`, `ostovite-chariot.mjs:373`). The plan makes `creatureArtPath` return the full art-module path and removes the prefix at those three sites (and their tests).
- **Where the old prefix and directory are hardcoded** (all move in Tasks 1-2): `tools/build-creature-art-pack.mjs:145` (art prefix), `:225-247` (pack paths, the `module.json` rewrite, `packOutDir`), `tools/check-creature-art-pack.mjs:15`, `tools/check-token-art.mjs:35` (asset dirs), `tools/migrate-creature-art-sources.mjs:21`, `tools/generate-token-art.mjs` (about 20 `dir: 'assets/creature-art/...'` entries and its writer), `tests/creature-art-assets.test.mjs:15`, `tests/creature-art-pack.test.mjs:6-27` (reads `module.json` `packs`), `tests/creature-art-layout.test.mjs`, `tests/build-creature-art-pack.test.mjs`, `tests/check-creature-art-pack.test.mjs`, README sections at lines 201-241, `data/schema/creature-art.schema.json`.
- **Nothing in `scripts/` reads the pack by id** (checked), so renaming pack ids with the module id is safe. `data/creature-art.json` stays in the code module (it maps creatures to filenames and is read by `data-loader.mjs:21`).
- **Bootstrap ordering is the real risk.** The code module's `requires` entry points at the art manifest; if the code module is released before the art module exists, installing it fails. Order: (1) merge the move with the art module's first release cut by hand (`art-v<ver>`, upload the zip built by the same packaging script), (2) then merge or release the code module whose manifest requires it. The packaging script is shared by the workflow and the manual bootstrap, so the hand-cut zip is byte-identical to a workflow zip.
- **Local dev checkouts:** the art module has to be installed beside the code module for live testing; `modules/art` is symlinked or copied into `<foundry data>/Data/modules/pf2e-dungeon-crawl-art` (documented in README, Task 6).
- **Other stored art paths:** besides actors, scene tokens and tiles, the worker greps world settings and flags written by the module (`dungeonRuns`, `module.mjs:261`, and scene flags) for the old prefix and includes any hit in the migration; none known yet.

## Review Focus

- Art module inactive or missing: no throw, creature art falls back, exactly one warning per session; the code module loads and a dungeon still generates.
- Migration on a world with the old prefix in actors, prototype tokens, scene tokens and tiles: all rewritten, other paths untouched; second run changes nothing; a failure midway leaves the flag unset and a retry finishes; a non-GM client never runs it; a world with no old paths just sets the flag.
- A world where the art module is installed but the migration never ran: old-prefix tokens would 404 until it runs (the migration runs at the first GM `ready`; the warning names it).
- The zip checks: the code zip has no `assets/creature-art`, no `tests/`, no `modules/`; the art zip has no `scripts/`; both `module.json` parse and the `requires` entry matches the art manifest id and URL; `download` contains the module's own version.
- A merge changing only the art module's files bumps only the art `version` (the release workflow skips the code release when `module.json` is unchanged).
- The pack build and `packs:check` pass on the new layout and `module.json` `packs` appear only in the art manifest.

---

### Task 1: Art module helper and path resolution

**Files:**
- Create: `scripts/art-module.mjs`
- Modify: `scripts/creature-art.mjs` (`creatureArtPath`), `scripts/encounter-generator.mjs:131`, `scripts/dungeon-scene.mjs:1455`, `scripts/ostovite-chariot.mjs:373`, `scripts/module.mjs` (register the setting)
- Test: `tests/art-module.test.mjs` (new), `tests/creature-art.test.mjs`, `tests/encounter-generator*.test.mjs`, `tests/dungeon-scene-trap-art.test.mjs`, ostovite chariot tests

**Interfaces:**
- Produces:
  - `ART_MODULE_ID = "pf2e-dungeon-crawl-art"`, `OLD_ART_PREFIX`, `ART_PREFIX = "modules/pf2e-dungeon-crawl-art/assets/creature-art/"`.
  - `isArtModuleActive(game): boolean` (`game.modules.get(ART_MODULE_ID)?.active === true`).
  - `creatureArtPath(filename): string` = `ART_PREFIX + filename`.
  - `creatureArtUrl(filename, game): string | null`: `null` when the art module is inactive, and then `warnArtModuleMissing(game, ui)` posts one `ui.notifications.warn` per session (module-level flag). The three callers use `creatureArtUrl` and keep their existing null handling (`encounter-generator.mjs:127` already returns null for no art).

- [x] **Step 1: Write failing tests:** `creatureArtPath("shared/x.webp")` returns the art-module path; `creatureArtUrl` returns null and warns exactly once across several calls when inactive and the path when active; each of the three callers produces the new prefix (update their existing expectations) and returns its null/fallback when inactive.
- [x] **Step 2: Run** `npx vitest run tests/art-module.test.mjs tests/creature-art.test.mjs tests/encounter-generator*.test.mjs tests/dungeon-scene-trap-art.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the helper and the three call-site changes.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1992: art module path helper`.

### Task 2: Move the art and relocate the tooling

**Files:**
- Move (`git mv`): `assets/creature-art` -> `modules/art/assets/creature-art`; `packs/generated-creature-art` -> `modules/art/packs/generated-creature-art`
- Create: `modules/art/module.json` (id, title, description, `version` set to the code module's current minor-free starting value `1.0.0`, `compatibility` 14, `relationships.systems` pf2e, `manifest` `https://raw.githubusercontent.com/cory-johannsen/foundry-pf2e-dungeon-crawl/main/modules/art/module.json`, `download` for `art-v1.0.0`, and the `packs` array moved from the code manifest)
- Modify: `module.json` (remove `packs`; add the `requires` entry for the art module), `tools/build-creature-art-pack.mjs`, `tools/check-creature-art-pack.mjs`, `tools/check-token-art.mjs`, `tools/migrate-creature-art-sources.mjs`, `tools/generate-token-art.mjs`, `package.json` (script paths if any), `.gitignore`
- Test: `tests/creature-art-assets.test.mjs`, `tests/creature-art-pack.test.mjs`, `tests/creature-art-layout.test.mjs`, `tests/build-creature-art-pack.test.mjs`, `tests/check-creature-art-pack.test.mjs`, `tests/migrate-creature-art-sources.test.mjs`

**Interfaces:**
- Produces: a shared constant module for tools, `tools/lib/art-paths.mjs`, exporting `ART_ROOT = "modules/art"`, `ART_DIR`, `PACK_DIR` and the art module id, imported by the build, check, token-art and migrate tools instead of their local strings; the build writes the packs array into `modules/art/module.json`; the actor art prefix is `ART_PREFIX`.

- [x] **Step 1: Write failing tests:** repoint each existing test at the new layout (ART_DIR, pack dir, the art `module.json` `packs`); a new `tests/module-manifests.test.mjs` asserts both manifests parse, the code manifest has no `packs`, the `requires` entry id and manifest URL match the art manifest, each `download` contains its own version and tag form, and the code `version` and art `version` are semver.
- [x] **Step 2: Run** `npx vitest run tests/creature-art*.test.mjs tests/*creature-art-pack.test.mjs tests/module-manifests.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement:** `git mv` both trees, write the art manifest, move the pack list, add the shared constants and switch every tool's paths; run `npm run packs:build` once (needs `PF2E_SYSTEM_PACKS_DIR`) so the compiled packs carry the new actor art prefix, and commit the regenerated art module packs in this same task (a minor-scope exception to "only at batch boundaries": the prefix changes for every actor).
- [x] **Step 4: Run** the same command plus `npm run packs:check -- --strict`. Expected: PASS.
- [x] **Step 5: Commit** `#1992: move creature art and packs into the art module`.

### Task 3: World migration of stored art paths

**Files:**
- Create: `scripts/art-module-migration.mjs`
- Modify: `scripts/module.mjs` (a `Hooks.once("ready", ...)` beside the existing ready hooks at `module.mjs:484` and `:702`, plus the `artModuleMigrated` world setting, `config: false`)
- Test: `tests/art-module-migration.test.mjs` (new)

**Interfaces:**
- Produces: `rewriteArtPath(path): string` (replaces only the old prefix; anything else, including non-strings, returned unchanged); `planArtMigration({ actors, scenes }): { actorUpdates, sceneUpdates, count }` (pure; for each world actor `img` and `prototypeToken.texture.src`, and per scene its tokens' `texture.src` and tiles' `texture.src`); `runArtMigration(game, deps): Promise<"migrated" | "skipped" | "failed" | "done">` (`"done"` when the setting is already true; GM only; `"skipped"` plus one warning when the art module is inactive; batches of 100 through `updateEmbeddedDocuments`/`Actor.updateDocuments`; sets the setting only after all batches succeed; logs counts).

- [x] **Step 1: Write failing tests:** `rewriteArtPath` for old, new, foreign and non-string values; `planArtMigration` finds each of the four path kinds and leaves other paths; `runArtMigration` for done, non-GM, art inactive (warns, flag unset), success (flag set, counts logged), a failing batch (flag unset, second run finishes it), idempotent second run with nothing to change.
- [x] **Step 2: Run** `npx vitest run tests/art-module-migration.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** and register the hook and setting.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1992: migrate stored art paths to the art module`.

### Task 4: Packaging script and release workflow

**Files:**
- Create: `tools/package-module.mjs`, `.github/workflows/release.yml`
- Test: `tests/package-module.test.mjs` (new)

**Interfaces:**
- Produces: `listModuleFiles(kind: "code" | "art", root): string[]` (code: everything except the excluded paths in the Global Constraints; art: everything under `modules/art` re-rooted so `module.json` is at the zip root) and a CLI `node tools/package-module.mjs <code|art> <outFile>` using the system `zip`; the workflow runs on push to `main`, `permissions: contents: write`, and for each module: read the `version` from its manifest, skip when the release tag already exists (`gh release view`), otherwise package and `gh release create <tag> <zip>#module.zip`.

- [ ] **Step 1: Write failing tests:** `listModuleFiles("code")` contains `scripts/module.mjs`, `data/creature-art.json`, `module.json`, and none of `tests/`, `docs/`, `tools/`, `modules/`, `.claude`, `node_modules`, creature-art files; `("art")` has the art manifest, assets and packs, re-rooted, and no `scripts/`; the manifests test from Task 2 still passes; a workflow file test asserts both tag forms and `contents: write` are present.
- [ ] **Step 2: Run** `npx vitest run tests/package-module.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the script and workflow (the workflow only calls the script, so the hand-cut bootstrap zip is identical).
- [ ] **Step 4: Run** the same command plus `npm run -s package:code -- /tmp/x.zip` if a package script alias is added; confirm the code zip is under 60 MB. Expected: PASS.
- [ ] **Step 5: Commit** `#1992: release packaging and workflow`.

### Task 5: Rules, docs, architecture and release

**Files:**
- Modify: `CLAUDE.md` (the Versioning section: code changes bump the code module's `version`, art or pack changes the art module's, both bump both; docs-only unchanged; the creature-art pack section now points at `modules/art/`), `README.md` (lines 196-241: art location, install order, dev symlink, release flow), `docs/architecture.md` (two-module layout and release flow; run `update-architecture-docs` for the new `art-module.mjs` and `art-module-migration.mjs` imports), `module.json` (bump the code version) and `modules/art/module.json` (version `1.0.0`)

- [ ] **Step 1:** Edit the docs and CLAUDE.md; call out the CLAUDE.md change in the PR body for the owner.
- [ ] **Step 2: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 3:** Fetch `origin/main`; bump the code `module.json` (minor: architecture-level) and set the art manifest; commit `#1992: split creature art into its own module (vX.Y.0)`.

### Gate

- `npx vitest run` green and `npm run packs:check -- --strict` clean.
- Bootstrap, in order: merge the PR; cut the first art release by hand (`node tools/package-module.mjs art /tmp/art.zip`, `gh release create art-v1.0.0 /tmp/art.zip#module.zip`) BEFORE the code release is installed anywhere, then let the workflow (or the same commands) release the code module. The workflow needs repository permission to create releases (an open item for the owner).
- **Ops ticket** (the worker files it right after merge; kind `ops`, `fast-track`, no closing keyword on the PR): on the live Foundry at `/srv/foundry`, install the art module (manifest `.../main/modules/art/module.json`), update the code module to the new release, restart or reload the world so the migration runs (GM client, once), then confirm in the console that `game.modules.get("pf2e-dungeon-crawl-art").active` is true, `game.settings.get("pf2e-dungeon-crawl", "artModuleMigrated")` is true and a generated dungeon shows creature art. The original ticket moves to `verification` until then.
- Merge with `Refs #1992`, no closing keyword.
