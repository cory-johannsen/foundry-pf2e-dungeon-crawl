# The manifest Foundry reads comes from the release, not from `main` (#3149)

Refs #3149, #3139, #1574, #2386, #1992. Builds on `.github/workflows/release.yml`, `tools/package-module.mjs`, `tools/assign-version.mjs` and `tests/module-manifests.test.mjs`.

## Problem

`assign-version` pushes `chore(release): vX` to `main`, so the raw `module.json` (the manifest URL installed copies check) immediately says version X with `download` pointing at `releases/download/vX/module.zip`. Only after that do the `art` and `code` jobs package the zip and run `gh release create`, which uploads the asset to a draft and then publishes it. Until it finishes, the manifest on `main` names a zip that 404s (evidence on the ticket: v0.134.354 was a Draft with a 404 zip while 0.134.353 was latest). Merges land every few minutes, so the window is often open. Owner: "this happens too much, it's a bug in the release."

## Options considered

1. **Publish the zip before the manifest bump.** The release would be created before the `chore(release)` commit exists, so its tag has no commit to point at, and a rejected push (the job already retries and recomputes) can leave a published release for a version that never lands. Rejected.
2. **Draft first, push, then publish.** Shrinks the window to a few seconds but never to zero, and needs the same stale-draft handling when the push is retried. Rejected as a partial fix.
3. **Make Foundry read the release, not `main` (chosen, owner-approved 2026-12-20).** Change the code module's `manifest` URL to `https://github.com/cory-johannsen/foundry-pf2e-dungeon-crawl/releases/latest/download/module.json`. GitHub's "latest" moves only when a release is published, so while a new release is a draft (assets uploading) Foundry still reads the previous version's manifest and its zip. There is no window by construction, and nothing in the pipeline's ordering changes.

## Design

1. **Upload the manifest as a release asset.** The code release gets `module.json` (the file that is at the zip root) as a second asset next to `module.zip`, so the stable URL resolves. `release.yml`'s `gh release create` adds the file and passes `--latest` explicitly.
2. **The art release stops claiming "latest".** Its `gh release create` passes `--latest=false`, so `releases/latest` is always the code module. The art module's own manifest stays on `main` (see Left out).
3. **One-time manifest change.** `module.json`'s `manifest` field changes to the release URL. `assign-version` rewrites only `version` and `download`, and `check-version-bump` is unaffected. `tests/module-manifests.test.mjs` (its `RAW` constant) and the README install line are updated.
4. **Existing installs keep working.** An installed copy checks the raw `main` manifest until it updates once; that update installs a `module.json` carrying the new manifest URL, and from then on it reads the release. The raw `main` manifest keeps its current shape, so old installs behave as today (with the old window) until they update once.
5. **A completion signal.** The `code` job ends by posting a commit status `release` (success) on the `chore(release)` commit, so a verifier can see when the release is published (`gh api repos/.../commits/<sha>/status`) and knows when to ask the owner to update. The workflow's `permissions` gains `statuses: write` (a workflow-file edit, not a repository setting or secret).
6. **Verification before the ticket closes:** a dry run shows the previous release still "latest" while the next one is a draft, and a live update from a fresh Foundry install of the new URL works.

## Sequencing with #3139 and #1574

None of this touches `tools/assign-version.mjs`, `tools/lib/assign-version.mjs` or the label loop that #3139 and the #1574 `major` support change, so it needs no ordering with them. It touches `.github/workflows/release.yml`, `module.json` (the manifest field), `tests/module-manifests.test.mjs` and the README. The plans can be written and built in any order; the one shared file is `module.json`, and each changes a different field.

## Left out

The art module's own manifest stays on `main` and keeps the small window, because it releases only on art changes and GitHub has one "latest" per repository (a second stable pointer would need a moving tag with a non-atomic asset swap); to be ticketed separately if art releases become frequent. Making the release job faster.

## Owner-review points

The owner chose option 3. The cost is that each existing install must update once through the old URL to pick up the new one.

## Testing

`tests/module-manifests.test.mjs` asserts the manifest URL is the release URL, that `version` and `download` still agree, and that the art manifest is unchanged; a workflow check asserts the `--latest` and `--latest=false` flags and the extra asset. The live check is the dry run in point 6.

## Architecture impact

None.

## Deployment impact

`.github/` and `module.json` changes: each install updates once through the old URL; no world restart beyond that update. Not docs-only, so the job versions it as usual.
