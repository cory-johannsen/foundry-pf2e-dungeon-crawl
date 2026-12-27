# Readable Sample Names Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sample rows in the Sound Preview window read as words (`Fake Door Creak #12`, not `fake_door_creak_012.ogg`), keep the full decoded path as a tooltip, add a folder hint when two rows in one list read the same, and match the library search against both the readable name and the path.

**Architecture:** A pure function `sampleDisplayName(path)` (and a small list helper `displayNames(rows)` that adds the duplicate folder hint) in a new leaf `scripts/sound-names.mjs`. `SoundPreviewApp` (`scripts/ui/sound-preview-app.mjs`: rows built at ~227 candidates, ~237 pool, ~244 layer rows via the private `fileName`) and the library (`scripts/ui/sound-library.mjs` ~99 `nameOf`, ~143 search) call it; `fileName` stays for the raw name (the Remove button's path data). A `<span class="pf2edc-sound-name" title="{{path}}">` renders each name.

**Tech Stack:** Foundry VTT 14 (Handlebars), ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-sound-sample-display-names-design.md` (Refs #3941, #3857, #3920, #3922).

**Depends on:** nothing unmerged: #3857, #3920 and #3922 are on `main` (`templates/partials/sound-sample-row.hbs`, `sound-library.mjs`, `sound-layers.mjs`).

## Global Constraints

- **`sampleDisplayName(path)` rules (spec, in order):** (1) last path segment, URI-decoded safely (a malformed escape keeps the raw text), extension dropped (`ogg`, `mp3`, `wav`, `flac`, `webm`, `m4a`); (2) split on `_` and runs of `-`, collapse spaces, trim stray separators; (3) trailing index: the final run of 1 to 4 digit tokens becomes a variant label, leading zeros dropped, groups joined by a hyphen: `Fake Door Creak 012` -> `Fake Door Creak #12`, `fake-sample-001-04` -> `Fake Sample #1-4`; (4) case: all-lowercase words Title Case; words already mixed case kept; an ALL-CAPS word of 5 or more letters becomes Title Case, a short ALL-CAPS word (4 or fewer) stays as written; a token mixing letters and digits kept as written with its first letter capitalised; a decimal such as `5.1` kept intact; (5) fewer than 3 letters left after the index removed: prefix the parent folder's readable name: `Qz018.ogg` in `fake-impacts` -> `Fake Impacts · Qz #18`; (6) cut at 60 characters with an ellipsis in the visible text (full text in the tooltip). Never throws; an empty or odd path returns the decoded last segment.
- **Tooltip:** the `title` is the decoded game path. **Duplicates:** two rows in one list with the same display name get their parent folder appended in a muted style (`displayNames(rows)` returns `{ ...row, display, hint }`; a list is one pool, one candidate list, one layer pool or one library folder).
- **Library search** matches the readable name, the raw file name and the path (the current search tests `file.name` and the folder, `sound-library.mjs:139-143`); sort order stays by file name.
- **Public repo:** tests use ONLY made-up `modules/fake-pack/...` names; a source test pins that no test file or spec contains a name from a real pack folder prefix (derive the prefixes from `ALLOWED_PREFIXES` in `sound-slots.mjs` at test time, never type them).
- **Left out:** renaming files, owner-editable names, translating words, any change to exported overrides or the index file (they keep paths). **Specifier's calls (flagged for the owner in the PR body):** the `#12` variant style, short all-caps kept as written, the 60-character cut. `dungeon-combat.mjs` not edited. Agents never bump `module.json`. Deployment impact: world reload (client code, a template and `lang/` if any label is added).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| path | a module-relative or `data/` URL string, possibly percent-encoded (`%20`), segments separated by `/` | existing `fileName` (`sound-preview-app.mjs:76`); Task 1 |
| pool row | `{ path, name }` (`poolRows`), layer row adds `slot`, `layer` | sound-preview-app.mjs:237-244 |
| candidate row | `{ path, name, tags, tagged }` | sound-preview-app.mjs:227 |
| library row | `{ path, name, tags, marks, override, markList }` | sound-library.mjs:150 |
| rendering | the pool, candidate and layer rows in `templates/sound-preview.hbs` (lines ~38, 70, 95) print `{{this.name}}` in a bare `<span>`; only the library uses `templates/partials/sound-sample-row.hbs` | read on main |

## Review Focus

- A malformed percent escape, an empty name, a name of only digits and a 100-character name never throw and never render empty.
- Two samples that differ only by index stay distinguishable (`#1` vs `#12`); two same-name rows in different folders get the folder hint, two in one folder are the same file twice and get none.
- The Remove, Play and assign buttons still carry the raw path (data attributes unchanged).
- The library search finds a file by its readable name, its raw name and its folder.
- The exported overrides and the index tool are unchanged (paths).

## File Structure

- Create `scripts/sound-names.mjs`, `tests/sound-names.test.mjs`.
- Modify `scripts/ui/sound-preview-app.mjs`, `scripts/ui/sound-library.mjs`, `templates/sound-preview.hbs`, `templates/partials/sound-sample-row.hbs`, the module stylesheet (muted hint class, `styles/`), `tests/sound-preview-app.test.mjs`, `tests/sound-library.test.mjs`, `docs/architecture.md` / `GROUPS`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read how pool, candidate and layer rows render in `templates/sound-preview.hbs` (they print a bare name span, not the shared partial) and decide, in the PR body, whether to move them onto `sound-sample-row.hbs` (the spec says all lists use the shared partial; if the partial's controls differ, keep the templates and add the name span only, with the same helper); read `nameOf` and the search in `sound-library.mjs`; with the ops-verifier (read-only, live) list ten real sample file names from the allowed packs and check `sampleDisplayName` on them by eye, WITHOUT committing any (the repo is public); find the stylesheet that styles the window's rows.

### Task 2: The name function and its use

**Files:** Create the leaf and tests; modify the files above.

**Interfaces:**
- Produces: `sampleDisplayName(path: string): string`; `displayNames(rows: { path }[]): { path, display, hint?, title }[]` in `scripts/sound-names.mjs`.

- [ ] **Step 1: Write the failing tests** (a table of about 25 invented `modules/fake-pack/...` names, one assertion each): underscores, hyphens, a double trailing index (`...-001-04`), a malformed percent escape, a letter-and-digit code token, a decimal token (`5.1`), a short all-caps word kept, a long all-caps word title-cased, a too-short name taking its folder prefix, a 100-character name cut with an ellipsis and a full tooltip, an empty path, an all-digit name; `displayNames` adds the folder hint only for same-display rows from different folders; the source test: no test file or spec contains a real pack folder prefix; the library search finds a row by readable name, raw name and folder; the window's rows render the name span with the path as `title` and the Remove button keeps the raw path.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-names.test.mjs tests/sound-preview-app.test.mjs tests/sound-library.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (no imports, no Foundry globals), use it where rows are built (keep `fileName` for raw data attributes), render `<span class="pf2edc-sound-name" title="...">`, add the muted hint style and extend the library search.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/sound-preview-scroll-2222.test.mjs`, `tests/sound-duration.test.mjs`, `tests/sound-layers.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (the new leaf imported by the window and the library, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope):** open Sound Preview and the Library: names read as words with the path on hover, two same-name rows show the folder hint, search finds by readable name, Play and assign still work; nothing is written to settings.
- [ ] **Step 7: Commit** `git commit -m "feat(#3941): readable sample names in the Sound Preview"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: rules 1-6 and the tooltip (Task 2); duplicate hint (Task 2); search over name and path (Task 2); all lists (Task 2, with Task 1's partial decision); raw name kept for data (Task 2); the fake-pack-only tests and the source guard (Task 2); the specifier's three calls (PR body).
- Found beyond the spec: on `main` only the library rows use the shared partial; the pool, candidate and layer rows still print a bare `{{this.name}}` span in `sound-preview.hbs`, so Task 1 decides between moving them onto the partial and adding the name span in place (the helper is the same either way).
- Left to code reads at implementation: Task 1's template decision and stylesheet location.
- Types: `sampleDisplayName`, `displayNames` and the `pf2edc-sound-name` class are named the same in every task.
