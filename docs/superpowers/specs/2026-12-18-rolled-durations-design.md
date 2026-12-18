# Rolled durations in the save-override family (#2448)

Refs #2448, #1613, stays open as the tracker. Left out of #1613 batch 1 (PR #2444; plan `docs/superpowers/plans/2026-12-12-save-remainder-batch-1.md`). Texts are from pf2e 8.7.2.

**Builds on:** #915's degree engine and `scripts/aura-linked-save.mjs` (the resolver of rolled condition durations).

## The gap

A rolled duration `{ dice, unit }` is resolved only by the aura-linked executor, which rolls each once and falls back to the die's maximum with a GM note if the roll fails. The override family accepts only a number of seconds, null or a named duration.

## Design

1. **Share the resolver.** The override family's degree engine resolves a `{ dice, unit }` condition duration with the same function before it records the effect, so the two paths cannot disagree. The roll goes through the module's roll helper (so #2863's physical-dice seam applies if it lands), and a failed roll falls back to the maximum with the same GM note.
2. **One roll per creature.** Each affected creature's duration is its own roll; the effect label states the rolled value ("Dazzled, 3 rounds").
3. **The four reviewed entries**, pinned by `descriptionHash`:
   - Mesmerizing Melody, Melody On The Wind `016918cb30401c` (Will DC 30; 30-foot emanation; critical success unaffected; success Fascinated 1 round; failure Fascinated 1d4 rounds; 24-hour immunity on a success).
   - Mesmerizing Melody, Melodic Squall `1a7e6566b7e94c` (the same at Will DC 36).
   - Torturous Buzz, Hellwasp Swarm `01963a4ce20344` (Will DC 26, 20-foot emanation; critical success unaffected with 1-minute immunity; success unaffected; failure Confused 1 round; critical failure Confused 1d4 rounds).
   - Light Pulse, Moonflower `14105d754eefee` (Fortitude DC 23, 50-foot emanation, non-moonflowers; success unaffected; failure Dazzled 1d4 rounds; critical failure Blinded 1d4 rounds; recharge 1d4 rounds).

   The Melody on the Wind text at Will DC 29 (`05b0850188fe25`, a fixed 4 rounds) is already automatic and needs nothing.
4. **Display.** The card shows the roll next to each creature's condition.
5. **Left out.** Rolled durations in any other table (none found in the pack for saves).

## Dependencies

#915 and `aura-linked-save.mjs` (merged); #2863's seam is picked up if it lands first.

## Owner-review points

Rolling once per creature, not once per use, is this spec's call; the text does not say.

## Testing

The engine resolves `{ dice, unit }` once per creature through the shared resolver; a failed roll uses the maximum with the note; each entry's degrees give the right conditions and durations, with immunities. Fixtures carry the live shape of the roll result (`total`) and the effect duration.

## Architecture impact

None.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
