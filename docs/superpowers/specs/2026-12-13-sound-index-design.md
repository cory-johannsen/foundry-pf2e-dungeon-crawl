# Sound index with owner-editable tags (#2474)

Refs #2474, stays open as the tracker. Refs #2120. Owner request (relayed by the dispatcher, 2026-12-12/13): "I want an index of all the sounds in the installed modules in a markdown file with the ability to add tags to them to match them up to the in-game sounds."

**Builds on:** the sound slots (`scripts/sound-slots.mjs`: `SLOT_DEFAULTS`, `SHORTLIST`, `SHORTLIST_NAME_PATTERNS`, `ALLOWED_PREFIXES`, `soundOverrides`) and the sound preview window (`soundPreviewEntries` in `scripts/dungeon-sound.mjs`). PSFX's licence forbids redistribution and the bundles' terms are unknown, so pack audio is referenced by path only and no pack file name is ever committed.

## Problem

There are about 3,966 audio files across Game Audio Bundles 1 to 4 and PSFX, and the owner has no single place to browse them or to say which sound belongs to which slot. A names-only scratch index exists but is not durable.

## Approaches

1. **A committed generator, a local gitignored index and tags file, tags that add to the candidate lists (chosen).**
2. Commit the index. Breaks the PSFX licence rule and the unknown bundle terms. Rejected.
3. Tags replace the name patterns. Breaks every slot until it is tagged. Rejected.
4. Tags only document. The preview never sees them. Rejected.

## Design

1. **The tool.** A generator in `tools/` reads the installed modules' data folder (path from an env var, as with `PF2E_SYSTEM_PACKS_DIR`) and writes a markdown index of every audio file grouped by pack and folder, covering Game Audio Bundles 1 to 4, PSFX and any other module in `ALLOWED_PREFIXES`. Foundry 14 only.
2. **What stays local.** The generated markdown and the tags live in a gitignored `local/sound-index/` (`sound-index.md`, `sound-tags.json`). The tool, its tests and its README section hold no pack file names; tests use made-up names.
3. **Tags.** `sound-tags.json` is the source of truth, keyed by pack and path, each entry a list of tags; the markdown is a view. Tags may be edited in the tags file or in the markdown, which the tool reads back into the tags file on the next run, so a regenerate never merges text. A tagged file that was renamed or removed is listed in a "missing" section with its tags kept.
4. **Vocabulary.** The slot keys from `SLOT_DEFAULTS` plus free tags (hit, miss, impact, ambient) that match nothing in game and only group files. The tool warns on a tag that looks like a misspelled slot key.
5. **Reaching the game.** The sound preview window gets an "Import tags" button that reads `sound-tags.json` and stores it in a world setting `soundTags`; importing again replaces it. The module never reads a local file path.
6. **Candidate lists.** A file tagged with a slot key joins that slot's candidate list in the sound preview, on top of what the folders and name patterns give. Untagged files behave as today. A tag never changes a slot's default sound or a saved `soundOverrides` entry. The name patterns stay; a later ticket can retire one once its slot has tags.
7. **The preview window.** Each candidate row shows its tags, and the window can filter to "tagged for this slot".
8. **Overrides in the index.** The markdown marks each file a saved `soundOverrides` entry uses, with its slot, from an "Export overrides" file the preview window offers and the tool reads alongside the tags.
9. **Left out.** Changing default sounds, retiring name patterns, auto-tagging by name, and a Foundry macro that browses live data; filed by the reporter if the owner wants them.

## Owner-review points

The Import and Export buttons are this spec's choice for moving data between the tool and the game, so the module never reads a local path. A malformed tag edit in the markdown could drop a tag; the tool reports the line instead of dropping it silently.

## Testing

Generator: a fake data folder (made-up names) produces the grouped markdown; regenerating keeps tags; a renamed file lands in "missing" with its tags; a misspelled slot-key tag warns; a malformed markdown line is reported. Game: a tagged file joins its slot's candidates and an untagged file does not; a tag never changes a default or an override; Import replaces `soundTags`; the preview shows and filters by tag. No pack file name appears in any test or fixture. Fixtures carry the live shape of the world setting as well as the on-disk shape.

## Architecture impact

A new tool and a small addition to the sound preview; the plan checks whether `docs/architecture.md` needs a refresh.

## Deployment impact

`scripts/`, `tools/` and `lang/` changes, so a world reload after the update; no restart.
