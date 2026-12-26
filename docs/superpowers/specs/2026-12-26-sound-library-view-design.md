# A library view in the Sound Preview dialog (#3920)

Refs #3920, #2474, #3857, #3922. Date 2026-12-26.

## Which dialog

The Sound Preview window (`scripts/ui/sound-preview-app.mjs`, `templates/sound-preview.hbs`) is the only sound dialog. It already has per-slot Play, "use this", add to and remove from pool, reset, import tags and export overrides.

## What `sound-index.md` carries per sound

Read from the generated file (`tools/sound-index.mjs`, `tools/lib/sound-index.mjs`; design `docs/superpowers/specs/2026-12-13-sound-index-design.md`; about 3,966 files across the five allowed packs): the pack, the folder, the file name, the owner's tags, and the derived marks `override` (the slot whose saved pool uses it), `default`, `shortlist` and `pattern` (the slots it is offered for).

## Design (owner approved 2026-12-26)

1. **A tab bar, "Slots" (today's view) and "Library".** The Library tab is lazy: nothing is browsed until it is opened.
2. **The list is built live in the game** by browsing the allowed pack roots (`ALLOWED_PREFIXES` in `scripts/sound-slots.mjs`) with the window's existing `browseFn`, with its own deeper depth limit (the index reaches depth 7) and a per-pack cap, with a "scanning" progress line. The result is cached for the window's lifetime. The module never reads a local file (the #2474 rule) and no file name is committed.
3. **Layout:** pack, then folder (collapsed by default), then rows, with a search box (file or folder substring) and filters by tag and by "unassigned". Rows render only when their folder is open, so 3,966 files never reach the DOM at once.
4. **Each row shows the index's information:** file name, tags (from the `soundTags` setting that Import tags fills) and the marks, computed live with the tool's rules. The pure `derivedMarks` moves from `tools/lib/sound-derived.mjs` into a new leaf `scripts/sound-marks.mjs` that the tool re-exports and the window imports, so the two cannot drift.
5. **Preview** is the existing Play button (`broadcast: false`). **Duration** from #3857 appears on every row through a shared row partial `templates/partials/sound-sample-row.hbs` that #3857's pool and candidate rows use too.
6. **Assign to an event:** each row has a slot picker (a select grouped like the index header: Doors, Weapon strikes, Creature events, Spells, Healing, Traps, Reactions, Spell cast cards, Conditions) with two buttons, "Use this" (replace the pool) and "Add to pool". They call the existing `#change` handlers, so the GM-only rule, `isAllowedSoundPath`, `validateOverrides` and the pool size cap apply unchanged. A non-GM sees the tab read-only with Play only.
7. **The row reflects the change at once:** after an assign the row's `override` mark updates and the Slots tab refreshes on its next render.
8. **Layering (#3922):** "Add to pool" adds an alternative (a pool is alternatives today). A layered event needs a different control that #3922 adds to the same row; this spec leaves room for it and does not decide it.

## Left out

Editing tags from the window (tags stay in the tool and the import), auto-tagging, changing default sounds, layering.

## Plan Task 1

Measure how long `FilePicker.browse` takes across the five packs on the live world and set the per-pack cap and concurrency from that; confirm Foundry 14's `FilePicker` paging for large folders.

## My calls (flagged for the owner)

The Library lists every allowed audio file, including ones no slot could offer, because the request was "all the sounds". Files in the module's own sound folder are listed too, marked `default`.

## Tests (live-shaped)

- a fake browse (made-up names, nested to depth 7) gives the grouped list;
- marks agree with the tool's `derivedMarks` for the same input (one shared test run against both entry points);
- search and tag filters work;
- assign calls the existing handler with the picked slot and path;
- a non-GM gets no assign buttons;
- a path outside the allowed prefixes is refused.

## Architecture impact

A new leaf `scripts/sound-marks.mjs`, a new module for the Library tab, and the shared row partial. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (client code under `scripts/`, `templates/`, `lang/`, and `tools/`).
