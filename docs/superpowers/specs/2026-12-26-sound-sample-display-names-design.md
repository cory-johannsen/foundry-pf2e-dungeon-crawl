# Readable sample names in the sound dialog (#3941)

Refs #3941, #3857, #3920, #3922. Date 2026-12-26.

## Today

`fileName(path)` in `scripts/ui/sound-preview-app.mjs` takes the last path segment and URI-decodes it, so a row reads like `Some_Sample_03.ogg`. It names samples in the pool rows, the candidate rows and (with #3920) the library rows.

## File-name shapes the rules must handle

Title_Case_With_Underscores (sometimes a trailing or double underscore); all-lowercase-with-hyphens, often ending in two index groups; a bare index suffix; short codes that must not be mangled (letter-and-digit tokens, unit-like tokens such as `5.1`); very long names. This spec and its tests use made-up names only (the repository is public).

## Design (owner approved 2026-12-26)

A pure function `sampleDisplayName(path)` in a new leaf `scripts/sound-names.mjs`:

1. **Take** the last path segment, URI-decode it safely (a malformed escape keeps the raw text) and drop the extension (`ogg`, `mp3`, `wav`, `flac`, `webm`, `m4a`).
2. **Split** on `_` and runs of `-`, collapse spaces, trim stray separators.
3. **Trailing index:** the final run of 1 to 4 digit tokens becomes a variant label with leading zeros dropped and groups joined by a hyphen: `Fake Door Creak 012` reads `Fake Door Creak #12`; `fake-sample-001-04` reads `Fake Sample #1-4`. The number stays visible because it tells near-identical sounds apart.
4. **Case:** all-lowercase words become Title Case; words already in mixed case are kept; an ALL-CAPS word of 5 or more letters becomes Title Case; a short ALL-CAPS word (4 or fewer) stays as written. A token mixing letters and digits is kept as written with its first letter capitalised; a decimal such as `5.1` is kept intact.
5. **A name with too little to read** (fewer than 3 letters left after the index is removed) is prefixed with its parent folder's readable name: `Qz018.ogg` in folder `fake-impacts` reads `Fake Impacts · Qz #18`.
6. **Long names** are cut at 60 characters with an ellipsis in the visible text; the full text is in the tooltip.
7. **The full path stays available:** each name is `<span class="pf2edc-sound-name" title="...">` whose title is the decoded game path.
8. **Two rows in one list with the same display name** get their parent folder appended in a muted style.
9. **Used by** the pool rows, candidate rows, the #3920 library rows and the #3922 layer rows, through the shared sample-row partial from #3857. The library search matches both the readable name and the path. Sort order stays by file name. `fileName` stays for places that need the raw name (the Remove button's path data).

## My calls (flagged for the owner)

The `#12` variant style; short all-caps words kept as written; the 60-character cut.

## Left out

Renaming files, owner-editable display names, translating words, and any change to the exported overrides or the index file (they keep paths).

## Tests (made-up `modules/fake-pack` names only)

A table of about 25 invented names covering each rule: underscores, hyphens, a double trailing index, a malformed percent escape, a code token, a decimal token, a too-short name with a folder prefix, a 100-character name, and two same-name rows in one list getting the folder hint. A source test pins that no test file or spec contains a name from a real pack folder prefix.

## Architecture impact

A new leaf `scripts/sound-names.mjs` imported by `scripts/ui/sound-preview-app.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (client code under `scripts/`, a template and `lang/` if any label is added).
