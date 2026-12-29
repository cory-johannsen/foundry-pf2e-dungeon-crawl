# Support the sound library pf2e-dungeon-crawl-sounds (#4165)

Refs #4165. Stays open as the tracker. Owner choice (2026-12-28): **shortlist only**, no slot default moves.

## What the library is (read from the local clone, commit 451b7c3)

A separate Foundry 14 module, id `pf2e-dungeon-crawl-sounds`, with a Playlist compendium. 264 `.wav` files at `modules/pf2e-dungeon-crawl-sounds/assets/sounds/<group>/<folder>/<file>.wav`, organised by purpose: `ambience/`, `combat/` (melee, impacts, ranged, explosions), `creatures/`, `foley/` (doors, coins, footsteps, ...), `magic/` (one folder per damage type or purpose), `sci-fi/`, `ui/`. Names are lower-case with hyphens; `-01`, `-02` mark variants; a `-loop` name repeats. Its README says the audio is third-party and not to be published without checking redistribution, which matches this module's model: packs are referenced in place by path and never copied (`sound-slots.mjs` header). This repository is public: the spec, code and tests name **folders only**, never files, and fixtures use made-up `modules/fake-pack` names.

## Design

1. **Allow the prefix.** `modules/pf2e-dungeon-crawl-sounds/` joins `ALLOWED_PREFIXES` (`sound-slots.mjs`), so its files are valid in overrides, layers, tags and the preview picker (`isAllowedSoundPath`, `isAllowedSoundFolder`).
2. **Optional module.** `module.json` `relationships.recommends` gains `{ "id": "pf2e-dungeon-crawl-sounds", "type": "module" }`, as the other packs. It is never a hard dependency: with it absent, `srcExists` is false and slots fall back exactly as today (the once-per-slot "no sound in the pool" log).
3. **Shortlist folders per slot** (`SHORTLIST`, folder names only, like PSFX; no `SHORTLIST_NAME_PATTERNS` entry, because the library's folders are already curated by purpose, so a file is listed unfiltered). Hit slots still drop miss-family names through `shortlistFileMatches` (#2456) with no change.

| Slot | Library folders |
|---|---|
| strikeHitSlashing, strikeHitPiercing, strikeSneakAttack, reactionReactiveStrike | `combat/melee` |
| strikeHitBludgeoning, strikeCriticalHit, strikeBlocked, reactionShieldBlock | `combat/impacts` |
| strikeHitBow, strikeHitCrossbow, strikeHitThrown | `combat/ranged` |
| strikeMiss, strikeCriticalMiss, reactionUsed | `combat/melee` |
| doorOpen, doorLock, doorUnlock | `foley/doors` |
| creatureDeath | `creatures/monsters` |
| heal | `magic/healing` |
| spellHit / spellMiss, generic and force | `magic/arcane` |
| fire, cold, electricity, sonic, poison | `magic/fire`, `magic/ice`, `magic/electricity`, `magic/sonic`, `magic/poison` |
| void | `magic/void`, `magic/darkness` |
| mental | `magic/debuffs` |
| vitality | `magic/healing`, `magic/buffs` |

The mapping is my call from the folder names (the owner auditions by ear, #2120). Acid and the trap-trigger slot get no entry (no fitting folder). Plan Task 1 lists the installed folders live and confirms each name exists, so a typo cannot ship (the same check the #2200 PSFX layout audit does).
4. **Library view and index.** The library view (#3920), readable names (#3941), durations (#3857) and tags (#2474) read paths through `ALLOWED_PREFIXES`/`SHORTLIST`; plan Task 1 confirms `buildLibrary` needs no other change and that `sound-marks.mjs` (bundle-only prefix) treats library paths as unfiltered, like PSFX.
5. **No default moves.** `SLOT_DEFAULTS` and the bundled fallbacks are untouched; nothing sounds different until the owner picks a library sound in the preview window.

## Tests

`isAllowedSoundPath` / `isAllowedSoundFolder` accept a `modules/pf2e-dungeon-crawl-sounds/...` path and reject `..` and a sibling prefix; every shortlist entry for the library is an allowed folder; a hit slot never lists a miss-family name from it; a slot with no entry resolves as before; `module.json` recommends the id (`tests/module-manifests.test.mjs`). Fixtures use made-up `modules/fake-pack` names. A skipped-if-absent audit lists the installed library folders and checks each shortlisted folder exists (like the PSFX layout audit); CI skips it.

## Approaches considered

(a) Shortlist only (chosen by the owner): smallest, reversible, matches the packs model. (b) Shortlist plus default pools: rejected by the owner; defaults are file paths and the repo may not name third-party files, so it would also need a folder-listing default tier. (c) Source only, no slot shortlists: rejected, the mapping is cheap now the library is organised by purpose.

## Architecture impact

None (data in `sound-slots.mjs`; no import change).

## Deployment impact

World reload (module scripts and `module.json`).
