# Sound override runbook: making a pack's project override file (#4403)

A third-party sound pack gets its own sound pool for each slot through a project override file,
`data/sound-overrides/<module id>.json`, loaded by the module (#4282). This runbook is the repeatable way to
make one: **propose, review, accept, export, commit**. Nothing is played, decoded or copied: the tools list
names and read file headers for lengths only.

## Where things live

| What | Where | Committed? |
|---|---|---|
| Index of every audio file, with the tags you type | `local/sound-index/sound-index.md` | no (gitignored) |
| Your tags, as data | `local/sound-index/sound-tags.json` | no |
| The proposer's suggestions | `local/sound-index/sound-tag-proposals.json` | no |
| The project override file for a pack | `data/sound-overrides/<id>.json` | yes |
| The list of packs that have one | `data/sound-overrides/index.json` | yes |

Nothing under `local/` is ever committed. Pack file names may appear in `data/sound-overrides/*.json`, and in
nothing else (tests, tools, docs and tickets use made-up names).

## The order

1. `npm run sound-index -- --module <id>` writes the index of the pack's files (names only). Needs the pack
   installed: the data folder comes from `FOUNDRY_DATA_DIR` (default `/srv/foundry/data/Data`).
2. `npm run sounds:propose -- --module <id>` writes `sound-tag-proposals.json` and prints one line: files,
   proposed, untouched, and the slots no file was proposed for. A pack with no folder table is reported as
   "no folder table for <id>" and nothing is proposed (see "Adding a pack's table").
3. `npm run sound-index -- --module <id>` again: each proposed file now shows `· proposed: <slot>, ...` after its tags.
   The mark is derived and never read back; it is not a tag.
4. **Review** `local/sound-index/sound-index.md` (and audition in the sound preview). Type the tags you want
   after `— tags:` by hand, or accept the proposals:
   - `npm run sounds:propose -- --accept <id>` copies all of that pack's proposals into your tags;
   - `npm run sounds:propose -- --accept <id> --slot <slotKey>` copies one slot's only.
   Accepting only adds: a tag you already have is never removed, replaced or reordered, and running it twice changes nothing.
5. `npm run sound-index -- --module <id>` once more so the markdown and the json agree.
6. `npm run sounds:export -- --module <id>` builds `data/sound-overrides/<id>.json` and adds the id to `index.json`
   (sorted, no duplicate). It prints `<id>: N of M slots mapped, K unmapped`. A re-run with no tag changes gives a
   byte-identical file. Options: `--packs <modules dir>` (else `SOUND_PACKS_DIR`, else `<FOUNDRY_DATA_DIR>/modules`).
7. `npm run sounds:coverage` lists every project file's coverage and the slot keys with neither a mapping nor a reason.
8. Commit `data/sound-overrides/<id>.json` and `index.json` in a PR. CI checks the file's shape
   (`tests/sound-override-files.test.mjs`); the 3 s cap needs the installed pack, which is why the exporter checks it.

A slot with no tag stays on the shortlist and is listed in `unmapped` as "left to the shortlist"; the tools never pad a slot with a weak guess.
Precedence is unchanged: the shortlist, the pack's own map, the project file, then your saved overrides.

## Why the exporter refuses

It writes nothing unless every check passes. Each refusal line names the slot and the file:

- `unknown tag "<tag>" on <file>`: the tag is neither a slot key nor a free tag (`hit`, `miss`, `impact`, `ambient`); usually a typo. Fix it in the index or the tags json.
- `over 3 s: <slot>: <file> (N s)`: a sound longer than the 3 s cap. Remove the tag from that file.
- `unreadable length: <slot>: <file>`: the header could not be read (missing, truncated, not Ogg or WAV, or the pack is not installed under the modules dir). A file name with a literal `%20` is also read as a space and so is reported here (a named limit).
- `<file> is on hit slot <slot> and miss slot <slot>`: one file under both a hit and a miss slot (#4195). Keep it on one.
- `slot <slot> has N files, more than 40`: a pool over the pool-size limit.
- `no tags for <id>`: nothing is tagged for that pack.

## Adding a pack's table

`tools/lib/sound-proposal-tables.mjs` holds `PACK_TABLES`, `{ <module id>: { <slot key>: [<folder keyword>, ...] } }`.
A keyword is matched case-insensitively against the file's folder path (`_ - .` `/` and spaces folded to one space,
percent-escapes decoded). A slot is proposed for a file when a keyword matches its folder **and** the module's own
shortlist rule accepts the file (`shortlistFileMatches`: the name patterns of bundle-style packs, and the rule that a
whoosh-family name is never a hit sound). Slots the pack has no folder for are simply left out of its table.
A real pack's table is added in the PR that adds its file; the tests use a made-up pack only.
