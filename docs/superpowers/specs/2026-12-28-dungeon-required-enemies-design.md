# Dungeon generator: GM-specified enemies guaranteed to appear (#4147)

Refs #4147, #1222, #93, #95. Stays open as the tracker.

## What exists

- **Pins exist for the stand-alone builder (#1222).** `force.pinned` entries (`{ pack, id, name, level, count }`) are normalised by `encounter-pins.mjs` (`normalizePins`: 10 distinct, 20 per creature). `generateEncounter` charges their XP to the force's share (`pinnedXp`, `fillerCap`), runs the generator only for the remainder, and merges them with `mergePinsIntoRoster`. Pins bypass the force's filters, spawn even when over budget, and add a warning. The Pick creature dialog searches the compendium through `api.findCreatures`.
- **The dungeon path has none of it.** A combat room calls `populateSlotEncounter`, which calls `generateEncounter` with `skipThemeDialog: true` (the single implicit force path), with no pins. Run state (`createRun`, `dungeon-runner.mjs`) keeps `traits`, `excludeTraits`, `environment` and `difficulty` only.
- Ticket corrections: there is no `api.generateEncounter` (the option belongs on `generateEncounter` and `startDungeonRun`); there is no reroll in the dungeon (the Accept/Reroll gate was removed in #93). What re-runs a room is the build retry and combat recovery.

## Design

1. **Naming.** The Start Dungeon form gets a "Required enemies" list and a Pick creature... button reusing #1222's creature search dialog and pin rows. The list is `requiredCreatures`, normalised by `normalizePins`.
2. **Scope: the whole dungeon.** Each listed creature appears in a combat room, `count` times in total across the dungeon (not in every room). Room-by-room assignment is a named limit, because the GM cannot see rooms before Start.
3. **Assignment.** A new pure leaf `required-creatures.mjs` builds a deterministic seeded plan at run creation, `requiredByRoom: { roomId: pins }`, stored in run state. Each pin goes to the combat room with the most headroom left (room cap from its depth bias and the difficulty: `effectiveRoomBias`, `xpCeilingTierForDepth`, `xpBudget`); the highest-level pin goes to the boss room first. When no room holds a pin within its cap it goes to the roomiest one anyway and warns. The plan is fixed in state, so a retry or combat recovery rebuilds the same room with the same pins and never double-places one.
4. **Guarantee and budget.** `generateEncounter` accepts `requiredCreatures` on the single-force path: it computes the room's cap, subtracts pinned XP with `fillerCap`, passes the remainder to the generator, and merges the pins with `mergePinsIntoRoster`. Pins bypass the theme traits (as #1222 decided). A pin over budget spawns and warns the GM; nothing is silently dropped.
5. **Multi-level dungeons (#95).** The plan covers the first level's combat rooms; pins that do not fit carry down the stairs link block to the next level; a remainder left after the last level warns the GM. My call.
6. **No combat rooms.** A level with none warns on the Start form before building.

## Named limits

Per-room assignment; reordering pins across rooms mid-run; the single-force path keeps the Friend, Twins and Lurker extras as today.

## Live data shape (plan Task 1)

Read live, read-only: the generator's cap for a given `depthBias` equals `xpBudget(xpCeilingTierForDepth(bias), partySize)` (so the subtraction is right); `startDungeonRun`'s argument flow into `createRun`; the stairs link block shape.

## Tests

The plan assigns every pin deterministically; the boss room takes the highest-level pin; an over-budget pin spawns with a warning; an unresolvable pin is skipped with the existing warning; a retry reuses the plan; the remainder carries to the next level; a level with no combat rooms warns; the stand-alone builder is unchanged.

## Approaches considered

(a) Dungeon-wide list reusing #1222's pins plus a stored seeded plan (chosen). (b) Pins in every combat room (rejected: a named troll would repeat). (c) Per-room picker before Start (rejected: rooms do not exist yet).

## Architecture impact

A new leaf `required-creatures.mjs`; `generateEncounter`, `createRun` and the Start form change; `docs/architecture.md` GROUPS refreshed in the same merge.

## Deployment impact

World reload (module scripts, lang and templates only).
