# Split static assets from code (#1992)

Refs #1992, stays open as the tracker.

## Problem

Updating the module downloads the whole repo: about 730 MB, 13,406 tracked files. `assets/creature-art` is 499 MB and the compiled `packs/generated-creature-art` is 190 MB across 59 per-book packs (11,856 actor entries referencing `modules/pf2e-dungeon-crawl/assets/creature-art/...`). Other assets total about 40 MB (room features 27 MB, encounter maps 7.6 MB, dungeon rooms 2.6 MB, cover 2.1 MB, sounds 1.4 MB, icons). Code, data, lang, templates and styles are under 10 MB. `module.json` `download` is `archive/refs/heads/main.zip`, which also carries `tests/` (13 MB) and `docs/` (10 MB). There are no release workflows or releases today.

Foundry re-downloads a module's whole zip whenever its manifest version changes, so the only way to stop re-downloading the art is a separate module with its own, rarer, version. A trimmed zip alone leaves about 700 MB per update.

## Approaches

1. **Two modules from this repo, each released as its own GitHub release zip (chosen).** Keeps art, data and the pack build in one repo (`data/creature-art.json` is the pack's source).
2. Separate repositories. Splits the build tooling and history for no gain. Rejected.
3. One module with a trimmed release zip. Removes 23 MB but still downloads about 700 MB per update. Rejected.
4. Also split the 40 MB of small assets into a third module. Little gain for a third module; recorded as a later option.

## Design

1. **Repo layout.** The art module lives in `modules/art/`: its own `module.json` (id `pf2e-dungeon-crawl-art`, own `version`), `assets/creature-art/` and `packs/generated-creature-art/`. The code module keeps `scripts/`, `data/`, `lang/`, `templates/`, `styles/` and the other assets. The move is a `git mv`.
2. **Releases.** A GitHub Actions workflow runs on `main`. When `module.json` changes it zips the runtime files (not `tests/`, `docs/`, `tools/`, `node_modules`, `.claude`) and attaches the zip to release `v<version>`; `download` points at that asset, `manifest` stays on the raw `module.json`. When `modules/art/module.json` changes it does the same for the art module under tag `art-v<version>`. The code module lists the art module in `relationships.requires` with its manifest URL, as it does for `pf2e-auto-action-tracker`. A routine code update downloads about 50 MB.
3. **Path resolution.** `creatureArtPath` returns paths under the art module, so its callers (`scripts/creature-art.mjs`, `dungeon-scene.mjs`, `encounter-generator.mjs`) need no change. If the art module is missing or inactive, creature art falls back to the system's token art and the GM gets one warning naming the module.
4. **Build tooling.** `npm run packs:build` writes into `modules/art/`, with pack paths and the actor art prefix under the art module's id, and regenerates the art module's `packs` array instead of the code module's. `packs:check` reads the new location. Pack ids change with the module id; nothing in `scripts/` reads the pack by id. Art tooling that writes into `assets/creature-art` follows the move.
5. **Migration.** On `ready`, the GM client checks the world setting `artModuleMigrated`. If it is unset and the art module is active, it rewrites the old prefix on world actors (`img`, `prototypeToken.texture.src`), scene tokens and tiles in batches, logs counts and sets the flag. A failure leaves the flag unset so it retries. If the art module is not active nothing is rewritten and the GM sees a warning. Compendium entries are rebuilt with the new prefix by `packs:build` and need no migration.
6. **Versioning rule.** CLAUDE.md gains the split: code changes bump the code module's `version`, art or pack changes bump the art module's, a change to both bumps both. Docs-only merges still do not bump. Pack rebuilds still happen at batch boundaries, now in the art module's folder.
7. **History.** The 690 MB stays in git history; shrinking it is not part of this.

## Testing

The path helper returns the art module's path and falls back when the module is inactive; the migration rewrites only old-prefix paths, is idempotent, skips with a warning when the art module is missing and leaves the flag unset on failure; the pack build and `packs:check` pass on the new layout; a manifest check confirms both `module.json` files are valid and the `requires` entry matches; a script check that the code zip has no art and no `tests/`, and the art zip has no code.

## Open items

The release workflow needs repo permission to create releases, and the first release of each module is cut by hand to bootstrap the manifest URLs.

## Architecture impact

`docs/architecture.md` gains the two-module layout and release flow; the plan refreshes it.

## Deployment impact

A runtime change with an ops step: the live Foundry at `/srv/foundry` must install the art module and update the code module, and the world needs a reload so the migration runs. The plan files an `ops` ticket.
