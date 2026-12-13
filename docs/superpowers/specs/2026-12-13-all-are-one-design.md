# All Are One (#2266)

Refs #2266, stays open as the tracker. Left out of #1588 (`docs/superpowers/specs/2026-12-12-shadow-rapier-and-bully-the-departed-design.md`). Texts are from pf2e 8.7.2 (`packs/howl-of-the-wild-bestiary/warden-of-oceans-and-rivers.json`). The aura it widens is #2545.

**Builds on:** the module's melee reach reader (`npcMeleeReachFeet` in `scripts/dungeon-combat.mjs`), the item frequency counter, and the reviewed own-effect tables.

## Problem

All Are One (Warden of Oceans and Rivers, level 22, **1 action**, once per turn; the ticket and #1588's spec said 3 actions, the pack says 1): "The warden attracts organisms that extend their influence. The area of bioluminescent maelstrom and the reach of their tentacle Strike increase by 10 feet for 1 minute, to a maximum of an additional 30 feet." Bioluminescent Maelstrom is a 30-foot aura with a Will save against Dazzled and a pull toward the warden. Nothing in the module models that aura (filed as #2545), and nothing lets one ability change another's numbers.

## Approaches

1. **A stacking effect: reach works now, the aura's area bonus is stored for #2545 (chosen).**
2. Spec the aura here too. Grows the ticket into a new aura mechanic. Rejected.
3. Leave the whole ability out until the aura exists. The reach half is real and simple. Rejected.

## Design

1. **The entry.** A reviewed entry pinned by name and description hash; a changed text disables it. The cost is read from `system.actions.value`; the once-per-turn limit is the item's own frequency counter.
2. **The effect.** Using it applies an effect to the warden with a stack count of 1 to 3. Each use adds one stack and refreshes the duration to one minute (ten rounds). At 3 stacks it is not offered, the text's cap of an additional 30 feet.
3. **Reach.** The tentacle Strike's reach gains 10 feet per stack, through an `AdjustStrike` reach adjustment if the system supports one for the strike, otherwise through the melee reach reader. The plan checks which is live, since the AI reads reach from the system's strike data.
4. **Area.** The stack count is stored on the effect as an area bonus in feet (10 per stack) for the aura of #2545 to read. Until that lands it has no visible effect, and the card says the aura is not modelled.
5. **Expiry.** The effect ends at one minute of world time; there is no on-end consequence.
6. **Display.** The card names the new stack count, the added reach and the added aura radius.
7. **Left out.** The Bioluminescent Maelstrom aura itself (#2545).

## Owner-review points

The area half is stored but inert until #2545 lands. The reach half works at once only if the plan's check confirms the AI reads strike reach from the system.

## Testing

Not offered above 3 stacks or twice in a turn; each use adds one stack up to 3 and refreshes the minute; reach grows by 10 feet per stack and the AI's range check uses it; the area bonus is stored per stack; the effect ends after a minute. A changed text disables the entry. Fixtures carry the live shape of the effect, strike reach and the frequency counter as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
