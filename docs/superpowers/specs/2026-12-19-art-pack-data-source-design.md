# Fixing the art pack build against the pinned pf2e 8.7.2 data (#2676)

Refs #2676, #1922, #2700, #1574. Builds on `tools/lib/pf2e-pack-docs.mjs` (`locate`, `declaredPath`, `readPackLabels`, `readPackDocs`), `tools/lib/pf2e-data-dir.mjs`, `tools/build-creature-art-pack.mjs`, `tools/audit-creature-environments.mjs`, `tools/check-creature-art-pack.mjs` and `data/creature-art.json`.

## Problem

A real `npm run packs:build` or `npm run audit:environments` stops at the pack `fall-of-plaguestone-bestiary` and at docIds named in `data/creature-art.json`. The ticket offers: another pf2e tag, a second data root, or removing rows. Reading `data/creature-art.json` (5,928 entries) against the `~/pf2e-data` 8.7.2 checkout shows none of those is needed.

## Findings

- **The Plaguestone mismatch is a tool bug.** The system declares the pack as `fall-of-plaguestone-bestiary` with path `packs/fall-of-plaguestone`, and all 20 of its docIds are in that folder. `declaredPath` follows the declared path through `<packsDir>/../system.json`, which a live install has. The git checkout has no such file there (its declaration is `system.pf2e.json`, two levels up, which `readPackLabels` already reads), so the pack looks missing.
- **40 docIds sit in a different pack than the entry names.** 39 of them still exist in 8.7.2, moved by the remaster, most into `feybound-bestiary` (for example Nyktera, Melixie, Gathlain Wanderer, Vexgit, the Kingmaker Wild Hunt creatures, Cat Sith, Cu Sith, Bogeyman) and some into `lost-omens-bestiary` (for example Yzobu). The art files are still right.
- **One docId is gone.** Erinys (`ETNlci6VnSthx5V6`) no longer exists; 8.7.2 has an Erinys in `lost-omens-bestiary` with a new id (`KrxJlsL2iG1cuaYq`).
- **`packs:check` passes today** because it compares the committed pack to the JSON offline and never reads the pf2e data.

## Design

1. **Tool fix.** `locate` in `tools/lib/pf2e-pack-docs.mjs` also resolves a declared pack name through the checkout's `system.pf2e.json` (`<packsDir>/../../system.pf2e.json`), taking the last path segment inside `packsDir`. The seven readers that use it, including `packs:build` and `audit:environments`, then find Plaguestone.
2. **Data fix.** The 40 entries' `pack` (and, for Erinys, `docId`) in `data/creature-art.json` are re-pointed to where 8.7.2 holds the creature. Each entry's `id`, `name`, `art` and image file stay as they are, so token wiring and art files are untouched. That pack is the one pf2e's compendium-art lookup keys on, so the art maps to the live actors again.
3. **The guard.** A new test checks that every entry resolves to a document in its named pack under the pinned data directory, skipped when the data is missing (like the other pf2e-data tests). It reads the declared pack list so the Plaguestone case stays covered, and fails naming the entry and pack.
4. **Verification.** The plan runs a real `packs:build` into a scratch directory (never the committed pack) to prove it completes with no skipped entries, and `audit:environments` into its report only. The committed compiled pack is regenerated at the next art batch end, as CLAUDE.md says. Until then `packs:check` reports 40 stale entries, which is expected.
5. **Left out.** The 37 allowlisted test readers without a version check and the 8.5.0 audit fixtures (#2700).

## Owner-review points

Re-pointing 40 entries keeps their art but changes which pack each belongs to, so the next compiled-pack rebuild moves them between per-book packs. Erinys is mapped to the new lost-omens creature by name only, which the plan reviews against the art file before merging.

## Testing

The resolver finds `fall-of-plaguestone-bestiary` through the checkout declaration, still finds a live install through `../system.json` and a pack whose directory name matches, and fails closed when neither declares it. Every entry resolves, and a fixture with a moved docId (stale `pack`) fails the guard with the entry's name. Fixtures carry the real shape of `system.pf2e.json` and of a live install's `system.json`.

## Architecture impact

None.

## Deployment impact

`tools/` and `data/` changes: no restart; a code version applies.
