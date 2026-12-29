# Scratch dungeon test hook for the verifier (#4177)

Refs #4177, #756, #4138, #4140, #4147, #4145. Stays open as the tracker. A TEST hook on the production module API; documented as test-only.

## Problem

A dungeon is built only by the owner pressing Start, so the verifier cannot run live checks that need one (#4138 step 1, #4140 steps 1-5, #4147's Level 2 carry-down). The ticket asks for a script entry that builds a dungeon, forces a door trap, descends the stairs and cleans up, without touching the owner's real dungeon.

## What the code does (origin/main)

- `startDungeonRun` (`ui/dungeon-app.mjs`) takes plain parameters; only `#onStart` reads the form. `createRun` already takes a `seed`.
- Real-play side effects at its end: `placePartyInRoom`, `scene.activate()`, `unpauseIfGmLessRun`, `focusCameraOnRoom`. `useStairs` (`dungeon-stairs.mjs`) calls `activateScene` and `placePartyNearCell`, and down-stairs need `levels.goalResolved === true` (`canUseStairs`).
- `teardownDungeonRun` activates the origin scene, heals the party and runs `sweepLooseNpcActors` (deletes every non-party actor with a token in the scene), so it is not usable for scratch cleanup.
- `startCombatEntry` (#3040) is the precedent: a top-level test entry that throws on real-play scenes (`isRealPlayScene`, `scratch-rewards.mjs`).
- `selectTrap` already takes `site` and the #4138/#756 placement table.

## Design

1. **Namespace and gates.** `module.api.testing.{startDungeon, descendDungeon, deleteScratchDungeon}`, GM only (`game.user.isGM`), documented test-only. No world setting: the relay forbids `game.settings.set`, and safety comes from what the hook can touch. (My call, flagged: the dispatcher's note allowed a setting off by default; this avoids needing the owner to flip it.)
2. **`startDungeon({ seed, levelCount, roomCount, requiredEnemies, difficulty, environment, forceTrap })`.**
   - Creates a NEW scene named `zz-scratch <runId>` with flag `scratch: { runId, createdAt, actorIds }`; never replaces or activates a scene.
   - `startDungeonRun` gains one `scratch` option that skips `placePartyInRoom`, `scene.activate()`, `unpauseIfGmLessRun` and `focusCameraOnRoom`; everything else (run state in `dungeonRuns`, every room built, stairs, required-enemies plan) is the production path.
   - Caps (my call): `levelCount` at most 3, `roomCount` at most 12 per level, at most 2 scratch dungeons present; beyond that it throws, so a script cannot loop the world full of scenes.
   - Never starts a combat. Returns `{ sceneId, runId, seed, levels, traps, combatsBefore, combatsAfter }`; `traps` is read back from the built scene (slot or edge id, trap name, placement tag, trigger, `trapDoorWallId`), which replaces a separate probe call. `combatsBefore/After` are `game.combats.size`.
   - Actor bookkeeping: world actor ids are snapshot before the build; the new non-party actors that have tokens in the scratch scene are recorded in `scratch.actorIds` (updated again after each level build).
3. **`forceTrap: { name, pack? }`.** Stored in the scratch run state. In `populateSlotTrap`, for a scratch run the named table trap replaces the level-band random pick for any slot whose site it satisfies (so a door-tagged trap lands on a door slot); it still needs an `on` row and a matching text hash (it only skips the level band and the random choice). A slot it does not fit keeps the normal pick. A name with no `on` row throws before any scene is created.
4. **`descendDungeon(sceneId)`.** Scratch scenes only. Marks `goalResolved` on that run (`withGoalResolved`, no XP or loot), then calls `useStairs(sceneId, "down")` with `activateScene` and party placement turned off for scratch. The child level is built by the production path with the scratch flag inherited and `requiredRemainder` carried as today (#4147). Returns `{ sceneId, requiredRemainder, status }`.
5. **`deleteScratchDungeon(sceneId)`.** Throws unless the scene carries the `scratch` flag AND the `zz-scratch` name prefix. Order: abandon every chain run entry first (as `teardownDungeonChain` does, so the `deleteScene` hook finds nothing), delete only the actor ids recorded in `scratch.actorIds` (a missing id is skipped), then delete the chain scenes deepest first. Never calls `teardownDungeonRun` or `sweepLooseNpcActors`, activates nothing, deletes no combat outside the scratch scenes, and returns `game.combats.size` before and after (#4145).
6. **No settings write from the caller**: the module writes `dungeonRuns` itself.

## Tests

Delete refuses an unflagged scene, a prefix-only scene and a flag-only scene; a world fixture shows real scenes, actors and combats untouched and only recorded actors removed; the `scratch` option skips each side effect; the caps; `forceTrap` with and without a row and with an unsatisfied site; descend inherits the flag and carries the remainder. Live shape: `scene.flags` versus `getFlag`, `game.actors` as a collection, plus the compendium-shaped objects.

## Left out (the reporter files if wanted)

A `partyLevel` override (the live party level is used; named limit); seeds that guarantee a trap (use `forceTrap`); any non-GM use.

## Approaches considered

(a) A `testing` namespace with structural gates (chosen: nothing to enable, nothing real reachable). (b) A world setting off by default (rejected: the relay cannot write it, the owner would flip it each time). (c) Reuse `teardownDungeonChain` (rejected: activates, heals the party, sweeps all loose actors).

## Architecture impact

One new leaf, `scratch-dungeon.mjs`, imported by `module.mjs`; the plan runs `update-architecture-docs`.

## Deployment impact

World reload (module scripts only).
