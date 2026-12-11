# Combat audio from the installed packs (#2120)

Refs #2120, stays open as the tracker. Owner request of 2026-12-11: PSFX and Game Audio Bundles 1-4 are installed and enabled in Foundry; revisit the combat audio and find better samples. Decided interactively with the owner (scope, source, selection, configuration).

**Builds on:** `scripts/dungeon-sound.mjs`, `scripts/audio.mjs`, the sound preview settings (#600), and `docs/superpowers/specs/2026-12-10-split-assets-from-code-design.md` (#1992, keeps pack-sized assets out of the code module).

## Licences (checked)

- **PSFX** (non-commercial licence v1.1): redistribution or repackaging as a sound library, asset bundle or similar collection is prohibited, and the audio may not be used for AI or machine-learning purposes, including "generative systems". Consequences here: no PSFX audio is copied into this repository, and the shortlist below is built from folder and file names only, never from analysing the audio.
- **Game Audio Bundles 1-4** (Sonniss #GameAudioGDC licence): the sounds may be copied, edited and distributed as part of a project, but not sold as-is. Copying is permitted, but it is not needed.

## Approaches

1. **Reference the installed packs by path, with the bundled sounds as the fallback (chosen).** No pack audio enters this repository, the module still works without the packs, and the PSFX licence is respected.
2. Copy chosen Sonniss samples into `assets/sounds/`. Legal for those four packs only, and it adds assets that #1992's split is moving out of the code module. Rejected.
3. Copy PSFX samples. Risks the redistribution clause for no gain. Rejected.

## Design

1. **Slots and pools.** A slot table in `dungeon-sound.mjs` replaces the single-file map. Each slot has a default pool of one or more pack paths and a bundled fallback file. Existing slots (15): `doorOpen`, `doorLock`, `doorUnlock`, six strike hits (bludgeoning, piercing, slashing, bow, crossbow, thrown), `strikeMiss`, `strikeCriticalMiss`, `strikeCriticalHit`, `strikeBlocked`, `creatureDeath`. New slots: spell hit and spell miss per damage type (fire, cold, electricity, acid, force, sonic, mental, poison, void, vitality; the current card sounds are the default) and `heal`. Each play picks a random member of the slot's resolved pool. A path that does not exist is skipped and the slot falls back through the rest of the pool to the bundled sound; a pool that is entirely missing is logged once per session. Existence is checked with `foundry.utils.srcExists`, cached per path.
2. **Source.** Pack paths are referenced in place (`modules/psfx/...`, `modules/gAudioBundle-N/...`). `module.json` lists the packs under `recommends`, not `requires`.
3. **Shortlist (from names only).** Two or three candidate folders per slot, to be auditioned by ear:
   - Slashing hit: `impacts/slashing`, `weapon-attacks/sword`. Piercing hit: `weapon-attacks/spear`. Bludgeoning hit: `impacts/bludgeoning`. Bow: `ranged-weapons/longbow`. Doors: `doors/clean`. Death: `creature/*`.
   - Spells: fire from `cantrips/fire-bolt`, `1st-level-spells/burning-hands`, `3rd-level-spells/fireball`, `casting/fire`; cold from `cantrips/ray-of-frost`, `cantrips/chill-touch`, `5th-level-spells/cone-of-cold`; electricity from `cantrips/shocking-grasp`, `3rd-level-spells/call-lightning`, `weapon-swooshes/lightning`; acid from `cantrips/acid-splash`; force from `1st-level-spells/magic-missile`, `cantrips/eldritch-blast`; sonic from `cantrips/thunderclap`; mental from `cantrips/mind-sliver`, `1st-level-spells/dissonant-whispers`; poison from `cantrips/poison-spray`; void from `cantrips/toll-the-dead`, `1st-level-spells/arms-of-hadar`, `weapon-swooshes/necrotic`; vitality from `cantrips/sacred-flame`, `class-features/divine-smite`; heal from `1st-level-spells/cure-wounds`.
   - Crossbow and thrown have no PSFX folder; candidates come from the Sonniss bundles by file name, with the bundled sound as the fallback.
4. **World setting.** One GM-editable world setting, `soundOverrides`, maps a slot to a file path or a list of paths (a pool). A slot with no override uses its default pool. It applies on every client. Overrides are validated on read; an invalid entry is ignored with a log line.
5. **Preview settings (#600).** The settings window lists every slot with its candidates: it plays any candidate; "use this" sets a single file; "add to pool" builds a pool from several (the owner's choice when several samples match: the module picks among them at random on each play); a per-slot reset restores the default; "clear overrides" resets all. The owner auditions and chooses by ear there; the chosen paths become the table's defaults in a follow-up edit, and slots not chosen keep today's sounds.
6. **Hooks.** The existing strike, death, door and spell callers are unchanged apart from `playSpellSaveSound` and `playAttackSpellSound` taking the damage type. A new `playHealSound` is called where the module applies healing (NPC self-heals and area heals). Left out and ticketed separately: sneak attack (no reliable detection), trap triggers (the setpiece dialog has no clean hook), and sounds for conditions and reactions (needs a new hook on condition application).

## Testing

Slot resolution returns a member of the pool, skips missing paths and falls back to the bundled file; an all-missing pool logs once; an override replaces the default; an invalid override is ignored; the damage-type mapping picks the right spell slot with the card sounds as the default; the heal hook plays only when healing lands; every shortlisted path is a string under an allowed pack prefix.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/`, `module.json` and a world setting change, so a world reload after the update; no restart. The packs must be present on the live Foundry for the pack sounds to play.
