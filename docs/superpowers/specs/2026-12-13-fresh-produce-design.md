# Fresh Produce (#2170)

Refs #2170, stays open as the tracker. Left out of #1857 (`docs/superpowers/specs/2026-12-11-kineticist-impulse-state-audit-design.md`).

**Builds on:** the kinetic state (`scripts/kinetic-state.mjs`), the character feat path used by Elemental Transformation and, per #2167's plan, Clear as Air (an allowlist plus `FEAT_STATE_META`), the aura helper (`auraCenterOf`) and the system's Effect: Fresh Produce (`feat-effects`).

## Problem

Fresh Produce (kineticist level 1 impulse, 1 action; healing, impulse, kineticist, plant, primal, vitality, wood): "You grow a nourishing nut, vegetable, seed, or fruit. Choose a creature in your kinetic aura. The produce grows in their open hand, or at their feet if they have no open hands. The produce has light Bulk. A creature can eat it with an Interact action to regain ((floor((max(1,level)-1)/2)+1)d4 + (floor((max(1,level)-1)/2)*5+1)) HP; this is a healing vitality effect. The creature feels full for 10 minutes, during which it has resistance 2 to void damage and can't eat another piece of produce. Produce not consumed by the start of your next turn withers away." Level (+2): the healing increases by 1d4+5 and the resistance by 2. The module has no way for an AI creature to eat or use a consumable.

## Approaches

1. **A real consumable item for every target, with an "Eat produce" candidate for AI creatures (chosen).**
2. AI creatures only, a hidden flag with no item. A player target could never use it. Rejected.
3. Players only: an item and no eat candidate. An AI ally could never eat it. Rejected.

## Design

1. **Who and when.** Kineticist NPCs with the impulse, through the character feat path (the plan confirms which path applies). A reviewed entry pinned by name and description hash.
2. **The target.** The model chooses a creature in the kinetic aura (the existing aura helper), normally a wounded ally; the kineticist itself is valid if in its own aura.
3. **The produce.** The module creates a light-Bulk consumable item in the chosen creature's inventory, flagged with the kineticist's id and the round it grew. Its description carries the heal as an inline roll so a player target can eat it from their sheet. The heal uses the kineticist's level; Level (+2) adds 1d4+5 healing and +2 resistance.
4. **Eating.** A creature that holds flagged produce and lacks Effect: Fresh Produce gets an "Eat produce" candidate: 1 Interact action that heals, applies the system's Effect: Fresh Produce (void resistance, 10 minutes) and deletes the item. While the effect lasts the creature cannot eat another piece. A player eats it from the sheet, and the module recognises the flag and applies the effect when the item is consumed.
5. **Withering.** Produce still held at the start of the kineticist's next turn is deleted, with a chat note.
6. **Audit fixture.** The `fresh-produce` `impulse-state` reason is replaced by the real entry.
7. **Left out.** Other produce-like items, and an "eat anything" consumable path for AI creatures beyond this produce; filed by the reporter if the owner wants them.

## Owner-review points

Applying the effect when a player uses the consumable is best-effort: the plan decides between a hook on item use and a note on the card. The 10-minute effect counts world time.

## Testing

The impulse is offered with a creature in the aura and creates one flagged consumable in that creature's inventory. An AI holder gets the eat candidate; eating heals the level-based dice, applies the effect, deletes the item and blocks a second piece. A creature with the effect is not offered it. Produce is deleted at the start of the kineticist's next turn. Heightening adds 1d4+5 and +2 resistance. A changed text disables the entry. Fixtures carry the live shape of the item, flags and effect as well as the compendium shape.

## Architecture impact

None expected: edits to existing files and one new candidate type.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.
