# Powerful Dive, and Punishing Momentum's gate (#2397)

Refs #2397, #1864, stays open as the tracker. Texts are from pf2e 8.7.2 (Bloom Wyvern, Wyvern, Bloodwing, Minognos-Ushad).

**Builds on:** #1864 (Punishing Momentum, at verification), #932's movement-ability machinery, #1385's carry table (`data/npc-carry-abilities.json`) and the creature event log (`scripts/creature-events.mjs`: `buildEvent`, `appendEvent`, `usedAbilityRecently`).

## Problem

Powerful Dive writes no event, so Punishing Momentum (whose requirement is `usedAbilityRecently` "Powerful Dive", window turn, kind any) is never offered live and cannot be playtested. Its gate is also too loose: any Powerful Dive event this turn plus any creature still grabbed.

## Real text

Powerful Dive (2 actions): Fly up to the fly Speed, moving forward at least 20 feet and descending at least 10 feet. If it ends within melee reach of at least one enemy its size or smaller, it can make a claw Strike against that enemy; on a hit, as a free action it automatically Grabs the target or knocks it Prone. Punishing Momentum (1 action; requires that the creature Grabbed a creature this turn using Powerful Dive): Fly at half Speed carrying that creature and drop it at the end, or Strike it with the stinger at +2 circumstance.

## Design

1. **Model Powerful Dive.** A reviewed move-plus-Strike entry pinned by `descriptionHash`, one per distinct text (the four wordings), on the movement-ability machinery, for the carry-table creatures (Bloodwing, Wyvern, Bloom Wyvern, Minognos-Ushad). The path must go forward at least 20 feet and descend at least 10 feet, checked against the planned flight path. The claw Strike goes only against an enemy of its size or smaller within reach at the end.
2. **The free action.** On a hit the AI picks Grab (the default, since it enables Punishing Momentum) or Prone, through the existing Grab and Prone helpers. The grabbed creature is recorded on the dive's event.
3. **The event.** Powerful Dive writes an event named "Powerful Dive" of kind `move` through `buildEvent`, carrying the id of the creature it Grabbed. The existing predicate (`kind: any`, window `turn`) then finds it, so Punishing Momentum is offered live.
4. **Tighten the gate.** `usedAbilityRecently` gains an optional `target` check: the event's recorded grabbed id must be a creature the carrier still holds. Punishing Momentum's four entries add it (the gate is "Powerful Dive Grabbed that creature this turn and it is still grabbed"). It fails closed when the event has no recorded id.
5. **AI.** Powerful Dive is offered when an enemy of its size or smaller is reachable by a legal dive path, preferring Grab when the carrier has Punishing Momentum; the existing Punishing Momentum candidate then follows.
6. **Left out.** Mounted riders and Powerful Dive variants not in the carry table.

## Dependencies

#1864 (merged, at verification), #932, #1385.

## Owner-review points

Choosing Grab over Prone as the AI default, and doing the 20-foot forward and 10-foot descent check on the planned path, are this spec's calls.

## Testing

A dive that ends in reach hits and Grabs, writing the event with the grabbed id; one that ends out of reach or descends under 10 feet is not offered; Punishing Momentum is offered after a Grab and not after Prone, after a Grab of another creature, or once the creature is released. Fixtures carry the live shape of the event log (`current` entries) and the grab record as well as the compendium shape; the existing Punishing Momentum tests stay green.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
