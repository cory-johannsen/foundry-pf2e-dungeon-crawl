# Combat audio: reaction sounds (#2236)

Refs #2236, stays open as the tracker. Follow-up to #2120 (combat audio, closed as verified).

**Builds on:** #2120's slots and preview (`docs/superpowers/specs/2026-12-11-combat-audio-from-installed-packs-design.md`, `scripts/sound-slots.mjs`, `scripts/dungeon-sound.mjs`) and the reaction framework in `scripts/dungeon-combat.mjs`. No pack audio is copied into this repository (the PSFX licence: no redistribution, no use for AI or machine learning).

## Problem

Nothing plays when a reaction is used (Reactive Strike, Shield Block, NPC reactions).

## Findings

- `markReactionUsed(combat, combatantId, round)` in `dungeon-combat.mjs` is the one place every module reaction path records its use: Shield Block, Reactive Strike, the champion reactions, NPC reactions, and the spell and skill-check intercepts (`spell-intercept.mjs` and `check-roll-install.mjs`, which reach it through their `deps`). It writes a combat flag, so it runs on the GM client.
- It receives only the combatant and the round, not which reaction was used. A per-reaction sound needs the call sites (`executeShieldBlock` has the reaction's label and definition).
- `npc-ambush.mjs` deliberately bypasses it, because no combat round exists before initiative.

## Approaches

1. **A generic slot, plus named slots for Shield Block and Reactive Strike (chosen).** Every reaction is audible with no per-reaction work, and the two the ticket names are distinguishable.
2. A generic sound only. Shield Block and Reactive Strike would sound the same. Rejected.
3. A slot for every reaction. Hundreds of sounds to pick by ear. Rejected.

## Design

1. **The slots.** Three new slots in `sound-slots.mjs`: `reactionUsed` (generic, with a bundled fallback so reactions are audible out of the box), and `reactionShieldBlock` and `reactionReactiveStrike` (no bundled fallback). When a named slot is unassigned it falls back to `reactionUsed`, never to silence. A named slot replaces the generic sound for that reaction; both never play together.
2. **The hook.** The generic sound plays from `markReactionUsed`. It runs on the GM client, and `playSound` broadcasts, so everyone hears it once.
3. **Which reaction.** `markReactionUsed` gains an optional `sound` argument, a slot key. The Shield Block call site (`executeShieldBlock`) and the Reactive Strike call sites pass their slot; every other call site passes nothing and gets the generic slot. The plan lists each call site (about a dozen in `dungeon-combat.mjs`, plus `check-roll-install.mjs` and `spell-intercept.mjs`) and the key each passes.
4. **Not covered.** Ambush reactions (`npc-ambush.mjs` bypasses `markReactionUsed`), and a player's own reaction made through the system outside the module's paths. A failing sound is logged and never blocks the reaction.
5. **Shortlist (folder names only, to audition by ear).** `reactionUsed`: `psfx/weapon-swooshes/light`, `gAudioBundle-1/src/Airy Whooshes`. `reactionShieldBlock`: `psfx/impacts/bludgeoning`. `reactionReactiveStrike`: `psfx/weapon-attacks/sword`.
6. **Left out.** Per-NPC-reaction slots, a distinct sound for a reaction offered and declined, and a sound for the ambush path: filed by the reporter if the owner wants them.

## Testing

`markReactionUsed` plays the generic slot once per use and a failing sound never blocks. The Shield Block and Reactive Strike paths play their own slot and not the generic one; every other path plays the generic slot. An unassigned named slot falls back to the generic one. An audit lists every `markReactionUsed` caller with the key it passes, so a new call site is noticed. Slot resolution, override and fallback as for the other slots. After merge the ticket goes to `verification`: a live NPC reaction (generic), a Shield Block and a Reactive Strike, with the sounds picked by ear in the preview first.

## Architecture impact

None expected: edits to the sound files, `markReactionUsed` and its call sites.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
