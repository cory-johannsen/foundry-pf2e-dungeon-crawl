# Per-library sound override files for third-party sound packs (#4282)

Refs #4282, #4172, #4174, #4195. Stays open as the tracker. Owner-approved design (2026-12-29: the files live in this repository and may name the packs' files; the packs are open-source packs on GitHub, so no file-name restriction applies).

## Intent

A third-party sound pack that ships no map gets only this module's folder-name shortlists today. The project keeps a mapping per pack, from the module's slots to that pack's files or folders, and applies it by default whenever the pack is installed and active. The same format and validator serve a pack's own map and these files.

## Decided with the owner

- **The files live in this repository**, keyed to a pack's module id, and may name the pack's files and folders.
- **The owner lists the packs** that get a file and authors each by hand, as for #4174.
- **The #4195 rules apply** (no sound over 3 seconds, none on both a hit and a miss list) and there is a coverage check.

## What exists (read)

`scripts/sound-pack-maps.mjs`: a module that declares `flags["pf2e-dungeon-crawl"].soundMap` ships `{ version: 1, slots: { <slotKey>: [<path or folder>, ...] } }`; `supportedModules` finds the active ones, `loadSoundPackMaps` reads each at `ready`, `validateSoundMap(raw, moduleId)` checks it, `expandSoundMap` browses folders and applies the #4195 hit/miss rule, `mappedPool(slot)` gives the paths added to a slot's default pool. A pack without the flag contributes nothing. The owner's saved overrides (`soundOverrides`, `soundTags`) are world settings and win. `tools/audit-sound-durations.mjs` audits durations against the installed packs.

## Design

1. **Where.** `data/sound-overrides/<module id>.json`, one file per pack, named by the pack's module id, same `{ version: 1, slots }` shape; paths are relative to that pack's module root.
2. **Loader.** `loadSoundPackMaps` also reads, for each ACTIVE module that has a project file in `data/sound-overrides/` and no `soundMap` flag of its own, that project file instead of a fetched pack map, through the same `validateSoundMap` and `expandSoundMap`. The list of files is a static index (`data/sound-overrides/index.json`, a list of module ids), because a browser cannot list this module's own folder; a test checks the index equals the folder. A missing, inactive, malformed or unreadable file contributes nothing and never throws, as for pack maps.
3. **Precedence, lowest to highest (my call).** The module's folder-name shortlist, then the pack's own map (when it ships one), then the project override file, then the owner's saved overrides. A pack that ships its own map keeps it: the project file for that module id is ignored with one log line, unless the owner decides otherwise.
4. **#4195 rules.** `expandSoundMap` already drops a miss sound that is also on a hit slot. The 3-second cap is checked where the audio exists: `tools/audit-sound-durations.mjs` also audits the project override files against each installed pack and exits non-zero when a mapped file runs over 3 seconds (CI cannot, because the packs are not installed there). A project file is checked statically in CI for the format, the allowed prefix, the hit/miss overlap and a safe module id.
5. **Coverage.** A coverage report (`npm run sounds:coverage` or the audit tool's `--coverage`) lists, per pack, the slots mapped and unmapped, and a file may carry an `unmapped` list of slots deliberately left to the shortlist, as for #4174's side file. The preview shows "N of M slots mapped" per source, as for #4174.
6. **Authoring.** The owner lists the packs. The loader, validator, index, audit and coverage ship first, proved on a made-up `modules/fake-pack` fixture; each pack's file follows as the owner's authored commit (one ticket per pack, filed by the reporter when the owner names them).
7. **Left out:** mapping a pack that ships its own map (it keeps it), runtime editing of project files, and any change to the owner's saved overrides.

## Tests

A project file for an active module adds its pool; an inactive module adds nothing; a module with its own `soundMap` flag ignores the project file; a malformed file contributes nothing and logs; the precedence order; the hit/miss overlap drop; the index equals the folder; the audit flags a fixture over 3 seconds. Fixtures use the live shape (a module collection with `active` and `flags`, `Map`-style) and `modules/fake-pack`.

## Approaches considered

(a) Files in this repository, keyed by module id (chosen: the owner's decision, default-applied). (b) The private sounds repository (rejected by the owner's decision). (c) A local uncommitted folder (rejected: no default for anyone else).

## Architecture impact

None expected (the loader stays in `sound-pack-maps.mjs`; data files only); the plan checks the import graph.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.
