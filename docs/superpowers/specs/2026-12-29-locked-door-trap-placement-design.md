# Locked-door traps: place a room's trap after its exit gates exist (#4193)

Refs #4193, #4138, #4140, #4147, #4177, #4186. Stays open as the tracker. Owner-approved design (2026-12-29).

## Problem

Poisoned Lock and Slashing Rune carry the `lockedDoor` placement tag (`scripts/trap-placement.mjs`: `siteSatisfies` needs `site.lockedDoorCells`), but they can never be placed. Building a child room creates the locked gate on its parent's exit border and the closed reveal door on its own entry border (`buildPopulateAndUnlockGraphNode`, `scripts/dungeon-scene.mjs`). A room is built and populated before its children, so at its `populateSlotTrap` call `buildRoomSite` finds only its own entry door (CLOSED) and `lockedDoorCells` is empty. `forceTrap` returns `forced: false` for these traps on a real build (#4177, found by worker-2 during #4186).

## Options considered

- **A. At the child's build, into the parent.** Conflicts with one-trap-per-room (`hasTrapInRoom`) and the parent's already-run trap roll; needs a second roll. Rejected.
- **B. Deferred placement per room (chosen).** The trap is placed once all the room's exit gates exist.
- **C. At door creation.** Duplicates placement and roll logic with no site context. Rejected.

## Design (B)

1. The room's trap call moves out of `buildPopulateAndUnlockGraphNode` into `placeRoomTrap(scene, state, room, rect)` with the same conditions (not `safe_entry`/`safe_rest`, not the goal, encounter not missing, no trap yet, roll succeeded or a scratch force wants the room).
2. It runs when the room's last child has been built, so every gate exists. A room with no children (goal, dead end) runs it at its own build, as now. Hook point: the end of a child's build, after the gate walls are created: for each parent of the child, if all of that parent's children are now built, run `placeRoomTrap` for the parent. A merge room works because each parent counts its own children. The plan's Task 1 confirms the exact hook point in the pregeneration loop.
3. `roomSiteOf` and the cell choice are unchanged. By then the walls are real documents, so `doorCells` carry the wall id and the placed trap is linked with `trapDoorWallId` (#4140) to the gate wall; the door-opening and Pick a Lock triggers work as for other door traps.
4. **Room order (#4147).** Required enemies and encounters are placed at room populate, before the trap pass; the `combatEncounterMissing` check is unchanged. The scratch `forceTrap` "first room that fits" (#4177, `scratchForceWantsRoom`) now means the first room in graph order with a locked gate, so a lockedDoor force returns `forced: true`.
5. **Reseed** (`dungeon-reseed.mjs`): a reseeded node re-runs the same last-child check for its parents; the plan covers it.
6. **Flagged effects.**
   - A room's trap is chosen from a site that now includes `lockedDoorCells`, so a given seed can produce different traps than today. Rooms and enemies are unchanged. The plan updates any ratchet test that pins per-seed traps.
   - My call: the rule is "locked at placement". Rooms whose exits stay locked until resolved (treasure, puzzle, skill challenge, #740) are the natural home; other rooms unlock their exits at build, so their gates may not be locked when the party arrives.
7. **Left out.** Moving non-door traps; re-rolling traps on dungeons already built (they keep theirs).

## Acceptance

`forceTrap` with a lockedDoor trap on a real scratch build returns `forced: true`, and `traps` shows `trapDoorWallId` set (the #4177 hook reads it back).

## Tests

`placeRoomTrap` runs once per room and only after the last child; a leaf room runs it at its own build; a merge room is placed after its last parent-edge child; `lockedDoorCells` is non-empty once a child's gate exists; Poisoned Lock and Slashing Rune are offered then; `trapDoorWallId` matches the gate wall id; non-door traps keep their rules and the one-trap-per-room limit; the scratch force picks the first fitting room. Fixtures use real wall documents with `ds` and ids.

## Architecture impact

None expected (`placeRoomTrap` stays in `dungeon-scene.mjs`); the plan checks the import graph.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
