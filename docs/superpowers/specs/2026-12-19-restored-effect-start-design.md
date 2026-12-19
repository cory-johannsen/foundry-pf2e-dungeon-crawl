# Restored paused effects keep their paused remaining time (#2671)

Refs #2671, #1762, #1932, #1574. Builds on `scripts/effect-start-stamp.mjs` (#1762) and `pausedSource` in `scripts/npc-suspended-effects.mjs` (#1932).

## Problem

Confirmed in pf2e 8.7.2 (`EffectPF2e._preCreate`): for every owned effect it overwrites `_source.system.start` with `{ value: game.time.worldTime, initiative: origin.combatant?.initiative ?? game.combat?.combatant?.initiative ?? null }`. `pausedSource` sets `system.start.value = now - (total - left)` so exactly the paused remaining time is left, and that value is overwritten on creation, so a restored effect gets its full duration back.

The #1762 stamp does not cover it: it acts only on an effect whose creation data carries the module's flag and a finite `start.initiative`. A restored snapshot often has neither (a native effect with no module flag, or one created outside combat with a null initiative). Its `createItem` fallback also returns early when only the initiative matches, so a wrong `value` is never corrected.

## Design

1. **A restore marker.** `pausedSource` adds `flags.pf2e-dungeon-crawl.startStamp = true` to the creation data it builds, alongside the `start.value` it already sets.
2. **The stamp accepts it.** `isStampableEffect` also accepts an owned effect whose data carries the marker, with a null initiative allowed. `wantedStart` already prefers the data's own value when finite and above zero, so the paused value is the one stamped, and the initiative stays as the snapshot had it (null stays null).
3. **The fallback compares both.** The `createItem` re-stamp compares the stored `start.value` as well as the initiative, so a wrong value is corrected whichever order Foundry runs the system's `_preCreate` and the hook in.
4. **The marker is removed** after the stamp through `unsetFlag` on the created item (not a dotted key, per #1817), so a later copy of the effect is not stamped again.
5. **Nothing else changes.** Module effects with a finite initiative are stamped as today; native effects without the marker are untouched.
6. **The test runs the real shape.** A helper reproduces the system's `_preCreate` overwrite exactly as quoted above, then runs the two hooks in both possible orders, and the restore tests go through it. Fixtures that skip the overwrite are why this passed.
7. **Live reproduction.** A scratch actor gets an effect suspended and restored and its `start.value` is read. That needs a scratch write, so the ops-verifier asks the owner for the OK; without it, the source quote plus the real-shape test is the evidence.

## Owner-review points

None.

## Testing

A restored effect keeps `start.value = now - (total - left)` with the snapshot's initiative, for a native effect without the module flag and one with a null initiative; the result is the same in both hook orders; the marker is cleared afterwards; an unmarked native effect is untouched; an ordinary module effect is stamped as before. Fixtures carry the live shape of an effect's `system.start` and `flags` as well as the compendium shape.

## Architecture impact

None.

## Deployment impact

`scripts/` changes: a world reload after the update.
