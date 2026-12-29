# Trap placement tags: audit every pf2e trap and generate by what it needs (#4138)

Refs #4138, #135, #754, #779, #740. Stays open as the tracker.

## Problem

`selectTrap` (`trap-library.mjs`) picks a trap-tagged `pf2e.hazards` entry by level and automatability only. `populateSlotTrap` (`dungeon-scene.mjs`) spawns it hidden in a room rectangle, or on one random cell of a corridor edge forced to 1x1. So a Poisoned Lock or an Electric Latch Rune can land on bare floor, a 10-ft-square pit can be a 1x1 token, and a room-wide trap can sit in a corridor.

## Audit (pf2e 8.7.2, all 24 trap-tagged hazards, description + disable + action triggers)

Corrections to the reporter's first pass: Vorpal Executioner is simple (`isComplex` false); Fireball Rune names no surface (only a 20-ft sensor); Steam Vents names no wall (pipes plus a trip wire); Scythe Blades names no hallway (two 15-ft ceiling grooves on a trip wire). Action triggers add: Poisoned Lock "tries to unlock or Pick the Lock"; Pharaoh's Ward "the seal on the tomb is broken from the outside"; Hammer Of Forbiddance "attempts to enter through the entrance"; Poisoned Dart Gallery "enters the hallway"; Lava Flume Tube and Vorpal Executioner "leave/exit the room"; Telekinetic Swarm Trap "stays in the room"; Planar Rift (10 ft) and Polymorph Trap (30 ft) proximity.

| Tag | Needs | Traps |
|---|---|---|
| `door` | a door; placed on its room-side mouth cell | Electric Latch Rune, Hallucination Powder Trap, Pharaoh's Ward, Hammer Of Forbiddance |
| `lockedDoor` | a locked door (#740 rooms) | Poisoned Lock |
| `corridor` | a hallway (Poisoned Dart Gallery also a minimum length) | Slamming Door, Web Lurker Noose, Poisoned Dart Gallery |
| `pit` | open 2x2 floor ("10 feet square"), 2x2 token, never in a 1-wide corridor | Hidden Pit, Drowning Pit, Bottomless Pit |
| `room` | a room, not a corridor | Lava Flume Tube, Vorpal Executioner, Telekinetic Swarm Trap, Spinning Blade Pillar, Wheel Of Misery (wall-adjacent cell with a clear 100-ft front) |
| `wallAdjacent` | a cell next to a wall | Spear Launcher |
| `any` | nothing (text silent) | Summoning Rune, Fireball Rune, Steam Vents, Scythe Blades, Polymorph Trap, Planar Rift |
| `never` | something the module cannot place | Insistent Privacy Fence |

Tags are my reading of the pack text; where the text is silent the trap is `any`. The Poisoned Dart Gallery minimum length (plan Task 1 sets it from the routine's footprint, proposed 6 cells / 30 ft) is my call.

## Design

1. **Data.** New `data/trap-placement.json`, keyed by hazard name, each entry `{ tag, minCells?, descriptionHash, reviewer }`, hash-pinned over the pack's description plus action trigger texts (same pattern as `hazard-reactions.json`: validator, loader, whole-or-nothing). The pack is not edited. Tag semantics and the loader live in a new leaf `trap-placement.mjs`.
2. **Ratchet test.** Fails when any trap-tagged hazard in the pack has no entry, or its hash no longer matches, so a new pack version is re-audited.
3. **selectTrap.** Gains a `site` argument: `{ kind: "room" | "corridor", doors, lockedDoors, openRect, corridorCells }`. The level pool is filtered to traps whose tag the site satisfies, before the existing automatable preference. An empty pool keeps today's result (null: setpiece stub for a room, no trap for a corridor).
4. **populateSlotTrap.** Places by tag: `door` on a seeded door's room-side mouth cell (`mouthTile`, `dungeon-layout.mjs`); `lockedDoor` on a locked door's; `pit` on a free 2x2 block (token forced 2x2, overriding `trapFootprintSize`); `wallAdjacent` on a cell beside a wall; `corridor`, `room` and `any` use the existing cell choice, filtered by site kind. The corridor caller (`corridorTrapCandidateCells`) passes `site.kind = "corridor"` and the edge's cell count.
5. **Container tag dropped (my call).** The module places no chests; Poisoned Lock binds to a locked door, which the module has.
6. **Door traps fire by walking (my call, flagged).** The trap sits on the mouth cell and fires through the existing footprint trigger (`handleTrapTokenMove`) when a party member steps through. A real "open the door" / "pick the lock" trigger needs a door-event hook; that is a named limit, ticketed through the reporter.
7. **Insistent Privacy Fence** is tagged `never` until a fence can be placed.

## Live data shape (plan Task 1)

Read live, read-only: hazard actor `system.details` (`isComplex`, `description`, `disable`), `system.actions`, item `system.description.value`; a door wall's flags and mouth-cell position; the room and edge rect shapes `populateSlotTrap` receives.

## Tests

Live-shaped fixtures. Every pack trap has a matching entry; a changed pack text fails the ratchet; a door-bound trap is never picked for a doorless site; a locked-door trap needs a locked door; pits are 2x2 and never corridor; the corridor pool excludes room-only traps; a seeded run places a door trap on a door mouth cell; `never` is never picked.

## Approaches considered

(a) Hash-pinned tag table plus a site-filtered `selectTrap` (chosen: matches the module's reviewed-table pattern and keeps the pack untouched). (b) Heuristic tagging from description keywords at runtime (rejected: brittle, no audit trail). (c) Per-trap placement code (rejected: 24 branches).

## Architecture impact

A new data table and leaf `trap-placement.mjs`; `trap-library.mjs` and `dungeon-scene.mjs` change; `docs/architecture.md` GROUPS refreshed in the same merge.

## Deployment impact

World reload (module scripts and data only).
