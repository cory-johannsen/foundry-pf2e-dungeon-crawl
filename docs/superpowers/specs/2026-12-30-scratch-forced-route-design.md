# Scratch hook to force a mover's route across two troop segments (#4459)

Refs #4459, #4432, #4393, #4306, #4417. Stays open as the tracker.

## Intent

The verifier (#4432) can put a path-set mover across one non-lead segment of a troop but cannot make a path or trample mover cross both segments, so the "one save per crossed segment" half of #4432 cannot be proved live. The planner turns the route diagonal around the lead segment; speed 20 ft is 4 cells and a troop is 4 cells wide. Owner rule: a step the verifier cannot complete is a bug.

## Goals / non-goals

- Goals: a GM-only, scratch-only way to plan a mover's route through GIVEN cells on a held `zz` combat, executed by the real executor and riders.
- Non-goals: changing a mover's speed or stats, writing a token position, bypassing any rule the planner enforces, any change to behaviour with no forced route.

## Current state

- A move ability's route comes from `planNpcMove` (`combat-leaves-4.mjs` ~3817), which calls `planPostureWalk` for a plain move. It lets the mover pass hostiles only as the ability allows (`passThroughEnemies`, `passThroughMaxSize`).
- The executor (`walkNpcMoveSteps`) and the riders (`applyPathDamage`, `finishMoveSave`, where the per-segment saves of #4432 live) read only `planned.walk.waypoint.steps`.
- A move is re-planned at execution time (`combat-self-and-casts.mjs` ~1054), so a route cannot be set once and forgotten.

## Design

1. New leaf `scripts/scratch-forced-route.mjs`, the pattern of `forced-decisions.mjs` (#4188): in-memory rules keyed by combat id and combatant id, spread into `extraApi` with one call-through line in `module.mjs`.
2. `testing.forceRoute(combatId, combatantId, cells)` with `cells = [{ col, row }, ...]` in order, at most 12; returns `{ ok, combatantId, cells }`. `testing.clearForcedRoute(combatId, combatantId)` removes it.
3. Seam: one call-through in `planNpcMove` at the `planPostureWalk` call for a plain move. With a forced route for that mover the walk is the forced steps, in the shape the planner returns (`status`, `waypoint.steps`). The plan, the executor and the riders are otherwise untouched, so every rider runs for real.
4. Validation reuses the planner's own legality; a failing route gives `no-route` and no move:
   - the first cell is adjacent to the mover's start, each later cell adjacent to the one before;
   - every cell is on the scene and not wall-blocked (same wall-edge check as the planner), on passable, non-forbidden terrain;
   - the route fits the move budget (speed is never changed; the verifier picks a mover with enough speed);
   - an occupied cell is allowed only where the ability's pass-through rule allows it, so a mover that may not pass a Large segment is still refused (RAW preserved).
5. Lifetime: until `clearForcedRoute`, the mover's turn ends, or the combat is deleted. One route per combatant; one call at a time; never used outside a held scratch combat.
6. Guards (both hooks): GM only; `assertScratchHeldCombat(combat, verb, { requireZz: true })`; the mover is a combatant of that combat and not a character, Party member or player-owned actor (the `runCandidate` actor test); `cells` is a non-empty array of integer pairs. A refusal throws and nothing is stored.

## Approaches

1. Chosen: a forced route consulted at the planner's path search.
2. Rejected: raise the mover's speed. The planner still goes diagonal around the lead segment, and it rewrites actor stats.
3. Rejected: write the token position. It skips the executor and the riders, which are what is being proved.
4. Rejected: force `straightLine`. It only helps when a target sits directly beyond the troop.

## Tests (written first, with the live shape of the combatant and route data)

- Each refusal pinned: not GM, non-`zz` or unheld scene, unknown combatant, character / Party / player-owned mover, bad `cells`, non-adjacent step, wall-blocked step, over-budget route, an occupied cell the ability may not pass.
- A forced route through both segments of a 2-segment troop makes `planNpcMove` return exactly those steps.
- With no forced route `planNpcMove` is unchanged (pinned).
- The registry is cleared on turn end and combat delete.
- Acceptance: a path-set mover (Devour All) and a trample mover each cross both segments and produce one save per crossed segment.

## Note on Heavy Stride

The reporter says Heavy Stride only passes Medium or smaller. If that is its reviewed row, a Heavy Stride across Large segments is correctly refused: a rule, not a capability gap. The verifier proves "one save per segment" with Devour All and a trample mover and checks that Heavy Stride's refusal is correct. This spec does not claim the rules text; the builder or verifier reads the row.

## Calls of mine (for the owner to check)

- Cells use `{ col, row }` in grid squares for the footprint's top-left, the same as #4417.
- A plan does not consume the route (a move is planned more than once); it lasts until cleared, the mover's turn ends or the combat is deleted.
- No speed or stat change anywhere; a mover that needs more speed is a different scratch actor.

## Architecture impact

New leaf `scripts/scratch-forced-route.mjs` and one import in `combat-leaves-4.mjs`; refresh `docs/architecture.md` prose and `GROUPS` in the same merge (the generated graph and clusters doc are never edited by the PR).

## Deployment impact

Code module only: the release job bumps the version; a Foundry reload picks it up. No container or host change.
