# Icy Protection for Szvetneera (#2149)

Refs #2149, stays open as the tracker. Split from #2088 (Refs #2088).

**Builds on:** #1699's own-event triggers (`ownSpellCast`, `emitOwnEvent`, `collectOwnEventOptions` in `scripts/npc-own-event.mjs`), the reviewed trigger table (name plus description hash) and the own-event decision path (`resolveReactions`).

## Problem

Icy Protection (High Matriarch Szvetneera, level 4; Matriarch Szvetneera, level 2; 2 audit rows): "Whenever Szvetneera Casts a Spell with the cold trait, she can choose to grant one of her bodyguards resistance to cold 5" (High Matriarch) or "resistance to cold 3 until the beginning of Szvetneera's next turn" (Matriarch), with the system's Effect: Icy Protection. Nothing models it, and no encounter data names a creature's bodyguards.

## Approaches

1. **Allied creatures in her force within 30 feet, narrowed by an optional `bodyguard` flag (chosen).** Works with no setup.
2. Marked bodyguards only. With no setup the ability never fires. Rejected.
3. Any ally on the scene. Ignores range. Rejected.

## Design

1. **Trigger.** A free own-event ability on `ownSpellCast`, offered when Szvetneera casts a spell with the cold trait, whichever spell it is. It spends no action or reaction.
2. **Variants.** The High Matriarch's text (resistance 5) and the Matriarch's text (resistance 3 until the beginning of her next turn) are separate reviewed entries pinned by `descriptionHash`. Another text with the same name is not offered.
3. **Who can be chosen.** The allied creatures in her own force, other than her, within 30 feet of her at the cast. If any token on the scene carries a `bodyguard` flag, the set narrows to the flagged allies within 30 feet. A defeated or unconscious creature is not eligible.
4. **The decision.** One option per eligible bodyguard goes through the own-event decision path, so the model picks one or declines ("she can choose"). One bodyguard per cast.
5. **The effect.** The system's Effect: Icy Protection is applied to the chosen bodyguard. Its own rule gives cold resistance of the origin's level plus one, which matches neither text, so the module overrides the resistance value with the text's own (5, or 3). It lasts until the beginning of Szvetneera's next turn. A second grant to the same creature replaces the first; resistance is never summed.
6. **Left out.** Naming bodyguards in encounter data (the optional flag is the only marker); filed by the reporter if wanted.
7. **Verification.** After merge a live check: Szvetneera casts a cold-trait spell, a nearby ally gets the effect with the stated value, and it ends at the start of her next turn; the ticket goes to `verification`.

## Owner-review points

The 30-foot range is this spec's own (the text sets none). The High Matriarch's text states no duration, so both variants use "until the beginning of her next turn", matching the system's effect.

## Testing

A cold-trait cast offers one option per eligible ally; a non-cold cast offers none. Out-of-range, defeated, unconscious and other-force creatures are excluded; a flagged ally narrows the set. The decision picks one or declines. The applied effect carries the text's resistance value (5 or 3) and expires at her next turn start; a second grant replaces the first. A text that differs by hash is not offered. Fixtures carry the live shape of tokens, flags and effect items as well as the compendium shape.

## Architecture impact

None expected: entries in the existing trigger table and own-event code.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.
