# Corpse readers honor a vanished body (#1938)

Refs #1938, #1747, #982, #1685. Date 2026-12-26.

## What exists today

`vanishOnDefeat` (#1747, `scripts/combat-leaves-3.mjs`) sets the token flag `vanished` when a creature dies while its Crimson Shroud is up and whispers the GM "Remove the corpse by hand". Nothing reads the flag. The corpse record is a separate token flag (`corpse`, #982) and these readers use it:

- `corpsesNear` (`scripts/corpses.mjs`) is the one shared filter. The Consume Flesh and Feed family (`combat-leaves*.mjs`) and `inhabit-body.mjs` pick corpses through it. It already skips a record that is `destroyed` (Extract Bones, #1685) or a `husk` (#1674).
- `isCorpseUsable` and `isRemovableCorpse` (`scripts/corpse-cleanup.mjs`) decide when an emptied corpse token is deleted.

## Design

1. **One predicate** in `corpses.mjs`: `isVanished(token)`, a pure read of the token flag `vanished`. The shared usable-body check is `corpsesNear` plus the two cleanup functions.
2. **`corpsesNear`** skips a vanished token, one line next to the `destroyed` and `husk` lines. Every ability that picks a corpse through it (Consume Flesh, Feed, Font of Death, Inhabit Body) stops seeing the body, with no per-ability edit.
3. **`isCorpseUsable`** returns false for a vanished token, so cleanup no longer keeps a token alive for a body that is not there.
4. **`isRemovableCorpse`** treats a vanished token whose loot is empty as removable. The gear stays on the board as a loot pile until it is taken ("leaving only its gear"), then the token goes.
5. **Board display (my call, flagged for the owner):** the GM whisper loses "remove the corpse by hand" and says what the module does: the body vanishes, the gear stays as a loot pile and is removed once taken. The token keeps the loot conversion (#172); no new marker and no rename.
6. **`writeCorpseRecord` is untouched.** The record stays because the loot conversion and loot-to-stash read it; a record with `vanished` beside it is the shape `destroyed` already has.

## Plan Task 1

Audit every other reader of `readCorpseRecord` and decide whether each should honor the flag: `combat-leaves-3.mjs` (kind label and the scene-token skip), `loot-to-stash.mjs`, `inhabit-body.mjs`, and `dungeon-combat.mjs` (corpse name and target reads). The default is to leave a reader alone unless it picks a body to use.

## Left out

Other abilities that make a body vanish: they set the same flag.

## Tests (live-shaped)

A defeated NPC token with a corpse record and the `vanished` flag, next to one without it:

- `corpsesNear` returns only the second.
- `isCorpseUsable` is false for the vanished one.
- `isRemovableCorpse` is true for the vanished one once its loot is empty and false while it holds gear.
- A `destroyed` or `husk` record behaves as before.
- The whisper text no longer asks for manual removal.

## Architecture impact

None (no new imports).

## Deployment impact

World reload (module code under `scripts/`).
