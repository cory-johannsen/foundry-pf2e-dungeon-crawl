# Hazard capability H: several actors in one hazard (#3451)

Refs #3451, #3251, #3028, #3447. Builds on capabilities A, B (#3390) and D (#3447). Date 2026-12-21.

## What the pack says (pf2e 8.7.2)

- **Malevolent Mannequins** (level 14): one actor (70 HP, AC 35) for three clockwork mannequins. Routine, 9 actions: "Each of the mannequins uses three of the haunt's actions on each turn, and the haunt loses three actions each turn for every disabled or destroyed mannequin. Each mannequin uses its first action to Stride up to 50 feet and its remaining two actions to make clockwork fist Strikes (2d10+18 bludgeoning). Each has its own separate multiple attack penalty." The Awaken reaction (a creature within 30 feet of a mannequin: all Stride toward it, then initiative) is a separate trigger.
- **Telekinetic Swarm Trap** (level 12): three decorations, 9 actions. Each moves its cloud up to 200 feet, Strikes (2d12+10) and adds 1d12 to the cloud's damage up to 4d12+10; a destroyed cloud (88 HP each) is rebuilt first. Agitate designates a different target creature per decoration, lost at 1 mile; disabling a decoration costs 3 actions.

One hazard token is one hazard combatant today (`joinHazard`). The Strike runner takes an attack variant index (the `AtVariant` path), so a per-part multiple attack penalty is possible.

## Design (owner approved 2026-12-21)

1. **Parts.** A reviewed row may carry `parts: { count, name }`. A part is one token of the hazard's actor. When the hazard joins, the module binds every token of that actor in the same module room as a part, the first being the anchor token that carries the combatant. If fewer than `count` tokens are present the row stays a GM card. A random spawn places `count` tokens on distinct free squares of the room; the GM can place them by hand.
2. **Action budget.** The hazard's turn runs 3 actions per live part, in token order. A part is lost when its token is at 0 HP or the GM marks it disabled (token HUD flag `hazardPartDisabled`); each lost part removes its 3 actions.
3. **A routine step `{ action: "perPart", steps: [...] }`.** For each live part the module runs the listed steps from that part's own token: here `move 50 ft towardNearest` (capability D) then two Strikes at the nearest creature in reach. Each part keeps its own multiple attack penalty (variant index 0 for the first Strike, 1 for the second, reset per part).
4. **The Mannequins row** is hash-pinned and entered. The Awaken reaction and the two disable checks stay with the GM, recorded in the reviewer note.
5. **Telekinetic Swarm Trap stays a GM card, with a follow-up.** It needs state the Mannequins do not: a growing damage value per cloud, a rebuilt cloud with its own HP, and designated targets that persist until 1 mile away. A capability ticket goes to the reporter. The audit row says so.

## Tests (live-shaped)

A live hazard actor (`type: "hazard"`, `isComplex`) with three unlinked tokens:

- Three live parts act for 9 actions, two live parts for 6.
- A destroyed part and a GM-disabled part each cost 3 actions.
- Each part's second Strike takes its own penalty and the next part starts clean.
- Two tokens when the row says three stay a GM card.
- A changed text disables the row.

## Architecture impact

New `scripts/hazard-parts.mjs`, imported by `scripts/hazard-turn.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
