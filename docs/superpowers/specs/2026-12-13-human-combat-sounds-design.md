# Combat sounds for human-controlled actors (#2543)

Refs #2543, stays open as the tracker. Refs #2120 (the sound slots). Owner request (2026-12-12): "when using the encounter generator, all actors should generate sound effects during combat. This includes human and AI controlled actors."

**Builds on:** `scripts/dungeon-sound.mjs` (slots, `playSlot`, `strikeSlotKey`, `spellSaveSlotKey`, `spellAttackSlotKey`), the sound slots of #2120 and `soundOverrides`, `isModuleCombat` in `scripts/dungeon-combat.mjs`, and the chat-message hooks in `scripts/module.mjs` (for example `handleManualStrikeDamage`, run on the active GM only).

## Problem

Strike and spell sounds are called only from the module's own rolling code in `scripts/dungeon-combat.mjs` (`rollAndApplyStrike` and the module-run strike path, and the module's spell paths), which are the AI-controlled path. A player rolling an attack, a spell or a heal from the PF2e sheet produces chat messages that nothing turns into sound, so human-controlled actors are silent or only partly covered. Death, condition, trap, door and reaction sounds already fire from module code for both sides.

## Approaches

1. **One createChatMessage hook on the active GM mapping human messages to the existing slots (chosen).**
2. Cover every combat in the world. Makes noise in combats the GM runs by hand, which the owner did not ask for. Rejected.
3. Strikes only for humans. Leaves spell hits and saves silent, so half the split stays open. Rejected.

## Design

1. **Scope.** Every combat the module created (`isModuleCombat`: a dungeon-slot or encounter-generator combat). A combat the GM starts by hand stays silent, as today.
2. **The hook.** One `createChatMessage` hook, run on the active GM only (`game.users.activeGM.isSelf`, as `handleManualStrikeDamage` does) so each sound plays once and `playSound` broadcasts it. It maps a player's chat messages to the existing slots through the builders the AI path uses:
   - a Strike attack roll to `strikeSlotKey(outcome, ...)`, with ranged, weapon group and damage type read from the attacking item;
   - an attack-spell roll to `spellAttackSlotKey`;
   - a save-spell result to `spellSaveSlotKey`, the outcome inverted as the AI path does;
   - a heal to the heal slot, played once per heal.
3. **No double play.** The hook skips messages the module itself rolled, using a marker on those messages, so an AI strike still plays once from its own code. The plan reads the live message shapes (attack-roll, damage-roll and saving-throw contexts) before fixing the mapping.
4. **Unchanged.** `soundOverrides` keep working, since the hook only resolves slots through `playSlot`. Foundry 14 only.
5. **Left out.** A blocked-by-shield sound and a sneak-attack sound for human Strikes, each only if the message shape carries it; free-form combats the GM starts by hand.
6. **Verification.** After merge a live check: a player attacks, casts and heals in a generated encounter and each sound plays once; the ticket goes to `verification`.

## Owner-review points

The "skip the module's own rolls" marker is new on module-created messages. A quick succession of messages could play overlapping sounds, as the AI path already can.

## Testing

The hook maps a human attack roll, attack spell, save spell and heal to the right slot by outcome, damage type and weapon; it plays nothing in a combat that is not a module combat; it plays nothing for a message the module rolled; only the active GM plays. `soundOverrides` still apply. Fixtures carry the live shape of PF2e chat message contexts (attack-roll, damage-roll, saving-throw, with options and outcomes) as well as plain-value contexts.

## Architecture impact

None expected: one hook in an existing module and edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
