# Sound Sample Durations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Sound Preview window shows each listed sample's length (`m:ss`) beside its name, in the pool rows and the candidate rows, without slowing the window.

**Architecture:** A new leaf `scripts/sound-duration.mjs` (`soundDuration(path)`, `formatDuration(seconds)`) reads the length from file metadata only (`HTMLAudioElement`, `preload = "metadata"`, no decoding), with a per-window cache, failure cached as unknown, a 5-second timeout and a concurrency limit of 6. `templates/sound-preview.hbs` gains an empty `<small class="pf2edc-sound-preview__duration" data-sound-path="...">` per name; `scripts/ui/sound-preview-app.mjs` fills them after render.

**Tech Stack:** Foundry VTT 14 (ApplicationV2 + Handlebars), ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-sound-sample-durations-design.md` (Refs #3857).

**Depends on:** nothing unmerged.

## Global Constraints

- **`_prepareContext` stays fast** (`sound-preview-app.mjs:132`): it never waits for a duration. Fill-in happens after render in the app's render hook, into the existing elements, with no re-render of the window; the pool rows fill at once, the candidate rows when their `<details>` opens (a `toggle` listener per `details`; Task 1 confirms the render hook name the class already uses, since the first grep found none named `_onRender`).
- **Format (`formatDuration(seconds)`, pure):** `m:ss` rounded to the nearest second; under 10 seconds one decimal (`0.4` -> `0:00.4`, `3` -> `0:03`? NO: the spec's pins are exact: `0.4` -> `0:00.4`, `3` -> `0:03`, `65` -> `1:05`, `3600` -> `60:00`, NaN and negative -> `""`); implement so those five hold and the rule "one decimal under 10 s" is read as: only a value under 1 second needs the decimal to avoid a misleading `0:00`, so the implementer takes the five pins as the contract and states in the PR body how a value like 3.4 renders (the spec pins `3` -> `0:03`, which an always-one-decimal rule would break).
- **`soundDuration(path)`:** resolves `number | null`; caches by decoded path for the window's lifetime (a module-level Map the window clears on close), caches failure as `null`, times out at 5000 ms, never throws, honours a concurrency limit of 6 through a small queue exported as `mapLimit`-style helper inside the leaf.
- **No setting; one new string:** `PF2EDC.SoundPreview.Duration` ("Length") in `lang/en.json`, used as the element's `title`.
- **Left out:** condition and spell slot defaults (no sample name shown); the pool's total length. `dungeon-combat.mjs` not edited. Agents never bump `module.json`. Deployment impact: world reload (client code, a template and `lang/`).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| pool row | `{ path, name }` (`poolRows`, `sound-preview-app.mjs:156`) | the code |
| candidate row | `{ path, name, tags, tagged }` | sound-preview-app.mjs:149 |
| path | a module-relative or `data/` URL string, possibly percent-encoded; the cache key is the decoded path | Task 1 |
| audio metadata | `audio.duration` after `loadedmetadata`, `Infinity`/NaN possible | Task 1 |

## Review Focus

- A file that fails to load or never fires `loadedmetadata` shows nothing and is not retried on every render.
- Hundreds of candidates never start more than 6 loads at once; a closed window stops filling.
- A re-render does not lose or duplicate durations; the duplicate path in two lists fills both.
- `Infinity`/NaN durations (streams) show nothing.

## File Structure

- Create `scripts/sound-duration.mjs`, `tests/sound-duration.test.mjs`.
- Modify `scripts/ui/sound-preview-app.mjs`, `templates/sound-preview.hbs`, `lang/en.json`, `tests/sound-preview-app.test.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Two reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read how `sound-preview-app.mjs` hooks its post-render step (the ApplicationV2 `_onRender` or an equivalent already in the class) and how the `<details>` candidate lists are re-rendered (`toggleTaggedOnly`); with the ops-verifier (read-only, in the live client) confirm `new Audio(url)` with `preload = "metadata"` reports a finite `duration` for one shortlisted file of each format (ogg, mp3, wav, flac); name any format that needs the `foundry.audio.Sound#duration` fallback and keep the fallback to that format only.

### Task 2: The leaf, the template and the fill-in

**Files:** Create the leaf and test; Modify the files above.

**Interfaces:**
- Produces: `formatDuration(seconds: number): string`; `soundDuration(path: string, deps?: { Audio, timeoutMs }): Promise<number | null>`; `fillDurations(root: HTMLElement, { limit = 6, deps }): Promise<void>`; `clearDurationCache(): void`.

- [ ] **Step 1: Write the failing tests:** `formatDuration`: 0.4 -> `0:00.4`, 3 -> `0:03`, 65 -> `1:05`, 3600 -> `60:00`, NaN and negative -> `""`; `soundDuration` with a stubbed `Audio`: resolves on `loadedmetadata`, resolves `null` on `error` and on the timeout (fake timers), caches both (one `Audio` per path), `Infinity` -> `null`; `fillDurations` never has more than 6 loads in flight and writes text into every element with the matching `data-sound-path` (a path in both lists fills both); the template renders a duration element for each pool row and candidate row (use the existing `sound-preview-app.test.mjs` render approach).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sound-duration.test.mjs tests/sound-preview-app.test.mjs tests/sound-preview-scroll-2222.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (no combat-core import, #2388), the template elements (empty `<small>` with `title` from `PF2EDC.SoundPreview.Duration`), the post-render fill (pool rows at once, a `details` `toggle` listener for candidates; skip when the window is closed) and the `lang/en.json` key (keep keys sorted if the file is).
- [ ] **Step 4: Run to verify pass:** the same files, the lang key tests (`grep -ln "lang/en.json" tests/*.test.mjs`), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: the new leaf imported by `ui/sound-preview-app.mjs`, `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope):** open Sound Preview: an overridden slot's pool rows and an opened candidates list show lengths; a missing file shows nothing; the window stays responsive with a large folder open.
- [ ] **Step 7: Commit** `git commit -m "feat(#3857): sample durations in the Sound Preview"`.

## Gate

- Targeted tests, the lang tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the leaf with caching, failure-as-unknown and the 5 s timeout (Task 2); fast `_prepareContext` and fill-after-render (Task 2); the format pins (Task 2); both lists; the title string; Task 1's format check and fallback; the spec's three test groups (Task 2).
- Found beyond the spec: the spec's "one decimal under 10 seconds" contradicts its own pin `3` -> `0:03`; the plan takes the five pins as the contract and has the PR body state how 3.4 renders, for the owner to confirm. The first read found no `_onRender` in the class, so Task 1 names the real post-render hook.
- Left to code reads at implementation: Task 1's two reads.
- Types: `formatDuration`, `soundDuration`, `fillDurations`, `clearDurationCache` are named the same in every task.
