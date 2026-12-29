# Sound map completion: map the remaining slots, check coverage, close #4172 (#4174)

Refs #4174, #4172, #4165, #4195. Stays open as the tracker; #4172 stays at `verification` until the mapping is done. Owner-approved design (2026-12-29; the owner accepted the five recommendations). This repository is public: the spec names slot keys and folder names only, never a third-party sample name. The real map lives only in the sounds repo (`foundry-pf2e-dungeon-crawl-sounds`, module id `pf2e-dungeon-crawl-sounds`).

## State

The loader (#4172) shipped in v0.134.693 and its format is final. The sounds repo's first pass (`sound-map-v1`, merged by the owner, live-checked by the ops-verifier on 0.134.697) maps 20 of the 97 slots with file entries only (34 files, no folders). Mapped: `doorOpen`, `heal`, `reactionShieldBlock`, `strikeBlocked`, `strikeCriticalHit`, `strikeMiss`, `strikeHitBludgeoning`, `strikeHitBow`, `strikeHitPiercing`, `strikeHitSlashing`, `spellHit`, `spellHitCold`, `spellHitElectricity`, `spellHitFire`, `spellHitSonic`, `spellHitVoid`, `castBlessing`, `castEarth`, `castWater`, `castWind`. Fifteen of those carry owner overrides in his world, which win.

The 77 unmapped slots: `doorLock`, `doorUnlock`; `trapTrigger`; `creatureDeath`; `reactionUsed`, `reactionReactiveStrike`; `strikeHitCrossbow`, `strikeHitThrown`, `strikeCriticalMiss`, `strikeSneakAttack`; the 8 cast slots `castTeleport`, `castDetect`, `castLight`, `castSummon`, `castIllusion`, `castPolymorph`, `castWard`, `castGeneric`; 16 spell hit/miss slots (`spellMiss`, `spellMissFire`, `spellMissCold`, `spellMissElectricity`, `spellMissSonic`, `spellMissForce`, `spellHitForce`, `spellMissMental`, `spellHitMental`, `spellMissPoison`, `spellHitPoison`, `spellMissVoid`, `spellMissVitality`, `spellHitVitality`, `spellHitAcid`, `spellMissAcid`); and all 43 condition slots.

## Design

1. **Order of work** (the owner maps by ear, in batches; each batch is one sounds-repo change):
   1. the one-off events: `doorLock`, `doorUnlock`, `trapTrigger`, `creatureDeath`, `reactionUsed`, `reactionReactiveStrike`, `strikeHitCrossbow`, `strikeHitThrown`, `strikeCriticalMiss`, `strikeSneakAttack`;
   2. the 8 cast slots;
   3. the spell hit and miss slots;
   4. the 43 condition slots, in batches by condition family.
   The acid slots (`spellHitAcid`, `spellMissAcid`) stay on their bundled sound: the library has no acid folder (#4165). They go on the unmapped-on-purpose list.
2. **Folder or file.** File entries by default, as the first pass did. A folder entry only when every file in that folder fits the slot (the module expands a folder to at most 40 files). Slot pools stay at most 40 paths after expansion.
3. **Coverage check, sounds repo.**
   - A test in the sounds repo runs the same rules as `validateSoundMap` over `sound-map.json` and over every referenced file.
   - A side file there, `sound-map.coverage.json` (not read by the module; my call, so the loader's format stays unchanged), lists the slots left unmapped on purpose, each with a one-line reason. The test compares the map's slot keys and that list with the slot list this repository exports, so a slot added here and forgotten there fails; the slot list is passed in by a small script or copied file the sounds repo refreshes (the plan picks which).
4. **Coverage check, this repository.** The Sound Preview window shows `N of M slots mapped` for each supported sound module, counting slots with a non-empty mapped pool (`mappedPool`, `scripts/sound-pack-maps.mjs`). Display only: no change to pools, overrides or layers; nothing shown when no supported module is active.
5. **#4195's rules apply to the map.** No mapped sound over 3 seconds and no path under both a hit slot and a miss slot (#4195's `MAX_POOL_SOUND_SECONDS`, the cross-slot check in `validateSoundMap`, and the local `tools/audit-sound-durations.mjs`). The sounds repo test also reads WAV headers for the 3-second limit and checks the hit/miss rule, since the audio is there.
6. **What closes #4172.** Every slot is mapped or on the unmapped-on-purpose list with a reason; the sounds repo test and the #4195 audit are clean; and the ops-verifier confirms a live check that the pools load (the window's count equals the map's slot count and the console has no #4172 problem lines). The owner closes #4172.
7. **Public-repo rule.** Nothing committed here names a sample file or lists the real map; fixtures use made-up `modules/fake-pack` names.

## Left out

Mapping the slots (the owner's work, by ear, in the sounds repo); a `sound-map.json` field for unmapped slots (the loader format stays as it is); dropping long sounds at runtime (#4195).

## Approaches considered

(a) Batches in the sounds repo with a side coverage file, a coverage count in the preview, and #4195's rules applied (chosen). (b) Adding an `unmapped` field to `sound-map.json` (rejected: changes the final loader format for a test-only need). (c) Requiring every slot mapped (rejected: acid and some conditions have no fitting sound).

## Architecture impact

None expected: a count line in the preview and one read of `mappedPool`; the plan checks the import graph.

## Deployment impact

`scripts/` and `tests/` here change, so a world reload after the update; the sounds repo changes need its own module update; no restart.
