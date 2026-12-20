# The 1.0 release criteria and how to cut it (#1574)

Refs #1574, #2386, #1992. Builds on `docs/superpowers/specs/2026-12-12-merge-time-version-assignment-design.md`, `tools/assign-version.mjs`, `.github/workflows/release.yml` and the "Versioning" section of CLAUDE.md.

## Problem

#1574 says "Cut the 1.0 release tag", with three open questions: what the 1.0 criteria are, whether the tag needs a `module.json` bump to 1.0.0 and a GitHub release with notes, and whether the manifest and download URLs need to point at the tagged release.

## What was found

- The ticket's context is out of date ("the repo has no git tags yet"). There are 310 tags: the release workflow cuts a `v<version>` release on every merge to `main` that changes runtime files. The code module is at 0.134.351; the art module `pf2e-dungeon-crawl-art` is already at 1.0.0 (tag `art-v1.0.0`).
- The manifest and download URLs already follow the tag: `module.json` points `download` at `releases/download/v<version>/module.zip`, and the `assign-version` job rewrites it with each release. Nothing extra is needed for the manifest.
- The tooling cannot reach 1.0.0. `tools/assign-version.mjs` knows patch and the `minor` label only, and CLAUDE.md says never to encode release size by editing the version.

## Decisions (the owner, 2026-12-19)

1. **Criteria.** The 1.0 release is cut when every open issue labelled `1.0.0` is closed and none is left at `verification` (each live check passed). The #1574 dependency list is re-read against the label once more at that point; #1194 stays excluded. The `1.0.0` label already marks the whole set, so the label is the checklist.
2. **How to reach 1.0.0.** A `major` label read by `tools/assign-version.mjs`, mirroring `minor`: a merged PR carrying it makes the next code version `1.0.0` (a later `major` would be `2.0.0`). A small PR adds the label support and its tests. The cut itself is then one merge carrying `major`. The art module stays at 1.0.0 and is untouched. The CLAUDE.md "Versioning" section is amended in the same PR to name the `major` label (the owner approved this).
3. **Release notes.** The workflow's fixed note stays. After the 1.0.0 release exists, the owner or the dispatcher edits it once with `gh release edit v1.0.0 --notes ...`; no workflow change.

## Design

1. `tools/assign-version.mjs` reads the `major` label across the PRs merged since the module's last tag, as it reads `minor`; `major` wins over `minor`. A major bump on a `0.x.y` code version yields `1.0.0`; on `1.x.y` it yields `2.0.0`.
2. The `major` label is created in the repository; the CLAUDE.md "Versioning" section names it next to `minor`.
3. The cut: when the criteria hold, a single PR (any small runtime change, or a version-neutral one the owner chooses) carries `major` and merges; the job commits `chore(release): v1.0.0` and the release workflow publishes it. #1574 closes after the release exists.

## Left out

A changelog file, marketing text, and the `modules/art` version policy.

## Owner-review points

None open; the three decisions above are the owner's.

## Testing

The plan's tests for `tools/assign-version.mjs`: patch, `minor` and `major` each pick the right next version; `major` beats `minor`; a code `0.134.351` with `major` becomes `1.0.0`; the art module is unaffected by a `major` on a code PR and vice versa; no label means a patch. `tools/check-version-bump.mjs` still rejects a hand edit of `version`.

## Architecture impact

None.

## Deployment impact

`tools/` and `.github/` changes (CI only): no world reload.
