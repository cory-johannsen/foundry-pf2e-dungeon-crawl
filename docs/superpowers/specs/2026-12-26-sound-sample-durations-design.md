# Sample durations in the sound dialog (#3857)

Refs #3857. Date 2026-12-26.

## Which dialog

The Sound Preview window (`scripts/ui/sound-preview-app.mjs`, `templates/sound-preview.hbs`) is the only dialog that lists samples by name. It names a sample in two lists: the pool of an overridden slot (`poolRows`) and each slot's candidates (`candidates`, from the shortlist folders and sound tags, up to `MAX_CANDIDATES_PER_FOLDER` per folder). A slot's default row shows only the slot label, so it has no sample name to annotate. The owner confirmed this reading by approving the design (2026-12-26).

## Design (owner approved 2026-12-26)

1. **A new leaf `scripts/sound-duration.mjs`** exports `soundDuration(path)`, which reads the length from the file's metadata only, using an `HTMLAudioElement` with `preload = "metadata"` and no decoding (decoding hundreds of candidates through Foundry's `Sound` is slow and memory-heavy). It caches by decoded path for the window's lifetime, caches a failure as "unknown" (so a bad file is not retried every render) and times out after 5 seconds.
2. **`_prepareContext` stays fast** and does not wait for durations. Each name gets an empty `<small class="pf2edc-sound-preview__duration" data-sound-path="...">` next to it. After render, `_onRender` fills the visible ones (the pool rows at once; the candidate rows when their `<details>` is opened), with a concurrency limit of 6, writing the text into the existing elements without re-rendering the window.
3. **Format** `m:ss`, rounded to the nearest second, with one decimal under 10 seconds (a 0.4-second click reads `0:00.4`, not a misleading `0:00`). An unknown duration shows nothing. The formatter is a pure function `formatDuration(seconds)` in the same leaf.
4. **Both lists** (pool and candidates) get it.
5. **No setting and no new strings** except an accessible label, `PF2EDC.SoundPreview.Duration` ("Length"), on the element's `title` (added to `lang/en.json`).

## Left out

Durations for condition and spell slot defaults (no sample name is shown there); the pool's total length.

## Plan Task 1

Confirm the Foundry v14 client serves the module's sounds with a duration through a metadata-only element for every format in the shortlists (ogg, mp3, wav, flac); fall back to `foundry.audio.Sound#duration` only for a format where it does not.

## Tests

- `formatDuration`: 0.4 gives `0:00.4`, 3 gives `0:03`, 65 gives `1:05`, 3600 gives `60:00`, NaN and negative give an empty string.
- `soundDuration` with a stubbed `Audio`: resolves on `loadedmetadata`, resolves unknown on `error` and on the timeout, caches both, honors the concurrency limit.
- The template renders a duration element for each pool row and candidate row.

## Architecture impact

One new leaf `scripts/sound-duration.mjs`, imported by `scripts/ui/sound-preview-app.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (client code under `scripts/`, a template and `lang/`).
