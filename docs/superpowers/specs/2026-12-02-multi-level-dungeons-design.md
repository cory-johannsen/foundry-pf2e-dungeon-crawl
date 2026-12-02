# Multi-Level Dungeons

**Issue:** #95 — a dungeon run can have L levels, each its own N-room dungeon in its own Foundry scene, joined by interactive stairs, with difficulty rising per level.

**Builds on:** `scripts/ui/dungeon-app.mjs` (`startDungeonRun` ~L474, `#onStart` ~L1473, the Start Dungeon form), `scripts/dungeon-runner.mjs` (`createRun`, `markRoomOutcome` ~L361, run state keyed by `sceneId` in the `dungeonRuns` setting), `scripts/dungeon-reseed.mjs` (`computeRunLayout`), `scripts/dungeon-deck.mjs`, `scripts/dungeon-scene.mjs` (`placePartyInRoom`, `teardownDungeonRun` ~L1720, stub tile flags), `scripts/module.mjs` (teardown and broadcast hooks), `scripts/foundry-api.mjs` (`partyLevel`), and the #93 spec `docs/superpowers/specs/2026-09-23-branching-dungeon-topology-design.md` (landed; branching topology and pregeneration exist).

**Status:** Draft for owner approval. The design was agreed in a foreground session with the owner on 2026-12-02. Items marked *(my call)* are the specifier's choices and were not discussed.

## Summary

A generated dungeon is a single level today: one N-room graph in one scene, with Start Dungeon asking only for the room count. This spec adds a **Levels** count (L). Each level is its own independently generated N-room dungeon in its own scene. The goal room of each level but the last holds interactive down-stairs, and the entry room of each level but the first holds up-stairs. Each level is harder than the last: base difficulty is the party's level plus the level's offset.

## Goals

- Start Dungeon collects the level count L next to rooms-per-level N; L = 1 behaves exactly as today.
- Each level is generated independently with the existing branching topology, in its own scene.
- Level offset is `levelIndex` (level 1 = 0, level 2 = +1, ...), threaded through every difficulty derivation for that level's rooms.
- Interactive stairs move the whole party between levels, in both directions.
- Going back up returns to the previous level exactly as the party left it.

## Non-goals

- Lateral or one-way transitions, secret or alternate stairs.
- Per-level environments or themes; the Start Dungeon environment applies to all levels.
- Changes to a level's internal layout, topology or routing rules.
- Re-rolling or regenerating a level once built.

## Anti-goals

- A level-1-only (L = 1) run changing behavior in any way.
- A non-final level's goal marking the whole run completed.
- Down-stairs usable before the goal room is resolved, or a level built twice.
- Level scenes left behind after the run ends or is abandoned.
- Per-scene run state for one level being overwritten by another's.

## Resolved decisions (owner)

1. **One new scene per level** (not all levels in one scene).
2. **Stairs are an interactive icon:** the goal room of level L contains stairs that start the transition to level L+1; the level L+1 entry contains similar stairs back to the level L goal room.
3. **Down-stairs work once the goal room is resolved, win or lose**, as other rooms open onward on resolution. The final level's goal ends the run as today, with no stairs.
4. **Levels are built lazily:** only level 1 at Start; level L+1 the first time the party takes the stairs down.
5. **Anyone may use the stairs and the whole party moves**, arriving next to the matching stairs on the other level.
6. The design in this document, approved on 2026-12-02.

## Approaches

1. **One run state per level scene, linked by a small block (chosen).** Each level is an ordinary per-scene run under `dungeonRuns`, so rooms, doors, layout, combat and corridor routing work unchanged. A link block ties the levels together.
2. **One run state holding all levels.** Rejected: every per-scene function (all keyed by `sceneId`) would need a level dimension.
3. **All levels in one scene.** Rejected by the owner; the layout and routing code is built around one graph per scene.

## Design

### Start Dungeon

- The form gains a **Levels** field beside rooms-per-level, default 1, minimum 1, maximum 10 *(my call)*. `#onStart` reads it and passes `levelCount` to `startDungeonRun` and to the GM-relay `startRun` payload (non-GM hosts).

### Run state and links

- Each level's run state gains `levels: { levelIndex, levelCount, parentSceneId, childSceneId, originSceneId, goalResolved }`. `levelIndex` is zero-based; `parentSceneId` is the level above (null on level 1), `childSceneId` the level below (null until built, null on the last level), `originSceneId` the scene to return to at the end (today's `previousSceneId`). A run state without `levels` is a single-level run.
- Level offset for difficulty is `levels.levelIndex`.
- Only level 1 is created at Start. When the party first takes the down-stairs, `createRun` for the next level runs (new scene via `createDungeonScene`, layout via `computeRunLayout`, full population per #93) with `levelIndex + 1`, the same N, traits, exclude-traits, difficulty tier and environment, and parent/origin links; the parent's `childSceneId` is stored. A "generating" popup covers the wait. Taking the stairs again reuses the existing child scene.
- Going up never rebuilds: it activates the parent scene as left.
- A race guard keyed on the parent's `childSceneId` and an in-flight flag prevents a double click building two children.

### Difficulty

- Base difficulty for a level is the party's level **at the time that level is built** plus `levelIndex`. The party level is captured into the level's run state at build *(my call: so later level-ups do not reshuffle an already-built level)*, and the offset added wherever dungeon rooms derive difficulty from a flat party level: encounter roster generation (`encounter-generator.mjs` / `encounter-roster.mjs` `partyLevel`), treasure (`lootGpForTreasureRoom`, `treasureRoomItemTableName`), traps, and puzzle / skill-challenge DCs (`puzzle-mechanics.mjs`, `skill-challenge-mechanics.mjs`). The builder audits every call site and the plan lists them; none may be missed.
- The XP awarded for defeated creatures keeps using the real party level (XP is relative to the party, not the level offset).

### Stairs

- The goal room of every level except the last gets **down-stairs**; the entry room of every level except level 1 gets **up-stairs**.
- *(my call)* A stairs icon is a Tile with a module flag `flags[MODULE_ID].dungeonStairs = { direction: "down" | "up" }`, placed in a free cell of its room away from doors. The builder chooses the click mechanism following how the module already handles tile or token interaction.
- A click by any party member or the GM triggers the transition for the whole party. Down-stairs act only when the level's `goalResolved` is true (below); up-stairs always act.
- Arrival: down-stairs place the party in the child level's entry room next to its up-stairs; up-stairs place the party in the parent's goal room next to its down-stairs. Placement reuses `placePartyInRoom`.
- Non-GM clicks are relayed to the GM client through `dungeon-remote.mjs` like other privileged dungeon actions.

### Goal room outcome

- `markRoomOutcome` on a goal room: if the level is the last (or `levels` is absent), unchanged (`completed: true`). Otherwise it records the history entry and sets `levels.goalResolved = true`, leaving `completed` false, and the stairs become usable.

### End of run and abandon

- *(my call)* Abandoning, or finishing the final level, tears down every level scene in the chain (following `parentSceneId`/`childSceneId` links) and returns the party to `originSceneId`, extending `teardownDungeonRun` and the `deleteScene` handling in `module.mjs`. A level's `dungeonRuns` entry is removed with its scene.

### UI

- *(my call)* The dungeon tracker shows "Level N of L" when `levelCount > 1`.

## Edge cases

- L = 1: no `levels` block needed, no stairs, behavior unchanged.
- The party goes down, then up, then down again: the child scene is reused, its rooms as they were.
- A level scene deleted by hand while the run is live: the next stairs use finds no scene and reports it to the GM rather than rebuilding silently *(my call)*.
- Goal resolved as a failure on a non-final level: stairs still unlock; the failure stays in the history.
- Final level's goal resolved: the run completes as today.
- A non-GM host starts the run: Levels is carried in the `startRun` relay payload.

## Testing

- Pure: level offset and difficulty derivation per level (level 1 offset 0, level 3 offset 2); `levels` link block creation and lookup; the stairs-eligibility rule (down needs `goalResolved`; last level has no down-stairs; level 1 has no up-stairs); `markRoomOutcome` on a non-final vs final goal; scene-chain teardown order from any level.
- Existing single-level tests stay green, proving L = 1 is unchanged.
- Integration-style (stubbed Foundry): the first descent builds one child and stores `childSceneId`; a second descent reuses it; a double click builds once.

Live check (verification ticket after merge): start a 3-level run; clear the level 1 goal; confirm the down-stairs appear and work; level 2 enemies and treasure are one level harder than level 1; go back up and find level 1 as left; descend again without regeneration; finish or abandon and confirm all level scenes are deleted and the party returns to the origin scene.

## Architecture impact

Expected to change `docs/architecture.md`: the dungeon run state gains the level-link block and a level-transition path in the runner and scene modules. If the builder adds a new `scripts/` module or rewires imports, it updates `docs/architecture.md` in the same PR via `update-architecture-docs`.

## Deployment impact

None. Client-side module code, a form field and lang strings only; no container or host needs a rebuild or restart. A world reload picks up the new module version. `module.json` needs a version bump on merge (per CLAUDE.md).
