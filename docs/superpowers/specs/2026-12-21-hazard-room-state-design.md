# Hazard capability E: room state across rounds (#3448)

Refs #3448, #3251, #3028, #1201, #1095, #3451, #3562. Builds on capabilities A and B (#3390). Date 2026-12-21.

## What the pack gives (pf2e 8.7.2)

- **Drowning Pit** (level 3): a 10-foot-square pit, 30 feet deep with 5 feet of water at the bottom, four spouts. Routine: 4 actions, minus 1 per disabled spout; each action pours water and raises the depth by 5 feet; once full the trap stops and "creatures in the pit begin drowning".
- **Lava Flume Tube** (level 10): a 15-foot-tall room with four channels. Routine: 4 actions, minus 1 per disabled channel; on each action a different channel spews lava, 4d6 fire to each creature within 10 feet of the channel (Reflex DC 27 basic), and the lava depth rises 1 foot. A creature that starts its turn in lava takes 8d6 fire and is Immobilized until it Escapes (DC 27). Last round's lava hardens fully at the start of the trap's turn, "effectively raising the floor". Once full the trap stops and creatures stay stuck.
- **Quicksand** (level 3): a 15-foot-wide patch. On its initiative each creature in it sinks one step (waist, neck, under, where it must hold its breath). A creature can Swim (Athletics DC 20) to rise a step, or to move 5 feet if only waist-deep; a critical failure sinks it a step; a creature that Swims out lands Prone adjacent to the patch.
- **Perilous Flash Flood** (level 10): advances 60 feet, Fortitude DC 30 for every creature; the damage depends on one of five flood kinds; creatures move 10 or 20 feet with it and must Swim each round; the refuse kind adds filth fever.

The module has the submerged-regions seam and the Remaining Air counter (#1095, #1201).

## Design (owner approved 2026-12-21)

1. **A `roomState` record on the hazard** (flag `hazardRoomState`: `{ kind: "water"|"lava", depthFeet, maxFeet, hardenedFeet }`), a routine step `{ action: "raise", kind, feet }`, and the per-action count (`actions` minus a GM-set `disabledParts`). New `scripts/hazard-room-state.mjs`; the starting depth and maximum come from the reviewed row (water 5/30, lava 0/15).
2. **Drowning Pit.** Four raise steps of +5 feet each turn. At 30 feet the routine ends and every creature in the pit starts Remaining Air through the submerged-regions seam (aquatic and non-breathing creatures exempt, as there). Below full, how deep a creature is submerged stays the GM's call; the card shows the depth.
3. **Lava Flume Tube.** Four raise steps of +1 foot per turn. Last round's lava is added to `hardenedFeet` at the start of the hazard's turn. A creature that starts its turn in lava takes 8d6 fire and is Immobilized until it Escapes (DC 27). The 4d6 channel burst needs channel positions, which the pack does not give: the row is entered only when the GM has set four channel points on the hazard (flag `channels`); otherwise it stays a GM card, as capability A does without a room.
4. **Quicksand.** A new `hazardFootprint` target (creatures inside the hazard token's own footprint, the 15-foot patch) and a per-creature `quicksandStep` (1 waist, 2 neck, 3 under). The module pulls each creature down one step on the hazard's turn and starts Remaining Air at step 3. The Swim rise, Aid and the critical-failure step stay the GM's call (the card lists them), since a creature's Swim is its own action.
5. **Perilous Flash Flood stays a GM card**: the five flood kinds need a GM choice, the forced movement with the water is a separate capability, and filth fever is an hours-scale disease (#3562).
6. **Rows and audits.** Three reviewed rows, hash-pinned. The reactions (Pitfall, Flume Activation, Submerge, Burst Free) stay with the GM except where the existing hazard-reaction triggers already cover them. The audit fixture rows flip.

## Tests (live-shaped)

A live hazard actor (`type: "hazard"`, `isComplex`) and tokens in a module room:

- The Drowning Pit raises 5 feet per action and its action count falls with `disabledParts`.
- At 30 feet every creature in the pit starts Remaining Air; an aquatic creature does not.
- Lava hardens at the start of the next turn.
- A creature starting its turn in lava takes 8d6 and is Immobilized.
- Quicksand pulls each creature down one step per turn.
- A row with no channel flag stays a GM card.
- A changed text disables the row.

## Architecture impact

New `scripts/hazard-room-state.mjs`, imported by `scripts/hazard-turn.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
