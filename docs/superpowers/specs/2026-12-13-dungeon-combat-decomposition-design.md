# Decompose scripts/dungeon-combat.mjs into cohesive modules (#2388)

Refs #2388, stays open as the tracker. Owner request ("most tickets edit dungeon-combat.mjs, that indicates that this needs decomposed", relayed by the dispatcher, 2026-12-12). Evidence and the first cluster map are in the ticket body.

**Builds on:** the ticket's measurements (about 33,000 lines, 416 exports, 175 imports, 330 test files and 14 modules importing it, 25% of recent commits touching it), `docs/architecture.md` and the `update-architecture-docs` skill, and #2386's merge-time versioning.

## Problem

One file holds the whole combat automation, so most tickets edit it, work serialises on it, rebases and incidents (the #2267 duplicate import) land on it, and one load failure takes the whole module down. In the last 14 days its changes landed across every region (about 340 hunks in the first 2,000 lines, 100 to 230 in each 2,000-line band after that), so the contention is file-wide.

## Approaches

1. **Incremental extraction, one cluster per PR, re-exports kept, no global freeze (chosen).**
2. A freeze and one big-bang split. One huge PR and about 25 stalled tickets. Rejected.
3. Only a "new code goes elsewhere" rule. Stops growth; the existing lines and their contention stay. Rejected as the whole answer, kept as the first step.

## Design

1. **Goal.** Stop the file growing and shrink it by moving cohesive clusters into their own modules, with no behaviour change, so unrelated tickets stop editing one file.
2. **Rule from the first PR.** New code goes into new or existing smaller modules, never into `dungeon-combat.mjs`. The first extraction PR adds a short "Combat code" note to CLAUDE.md saying so; the wording is the owner's to approve in that PR.
3. **One cluster per PR.** Each PR moves one cluster unchanged into a new module under `scripts/` named for what it holds, and leaves re-exports in `dungeon-combat.mjs` for every moved export, so the 330 test files and the 14 importing modules keep working untouched.
4. **The clusters.** They start from the ticket's first map (about 13 clusters). The plan's first task confirms real boundaries from the import graph; a cluster that proves to share module-level state with another is merged into it or extracted later.
5. **Order.** Leaf clusters first: fewest shared helpers and module-level state. In the ticket's map: feat executors (27,500 to 30,000), sustained effects and compulsion (30,000 to the end), summoning and own-state (25,000 to 27,500), executors (20,000 to 22,500). The setup and shared-state region, where most imports live, goes last; the imports block shrinks as clusters leave.
6. **Safety on every PR.** No behaviour change: the full suite runs, with test edits only to import paths where a PR moves a test's target. Load order and cycles are checked, and a PR that would add a cycle is blocked until the cycle is broken. A new test pins the re-export list so a moved export cannot disappear.
7. **In-flight tickets.** No freeze. Each extraction PR names the line ranges it moves in its description. A ticket whose plan edits a moved region rebases onto the new module; the dispatcher serialises only those tickets.
8. **Architecture docs and versions.** Each PR refreshes `docs/architecture.md` (it rewires imports) and gets a patch version from the `assign-version` job.
9. **Left out.** Decomposing other large files (`dungeon-layout.mjs`, `dungeon-scene.mjs`, `agent-candidates.mjs`), changing behaviour, renaming exports; filed by the reporter if the owner wants them.
10. **Done when.** `dungeon-combat.mjs` holds only the setup and orchestration core, its size is under a target the plan sets from the final cluster list, and no cluster module imports the core back.

## Owner-review points

The CLAUDE.md note in item 2 changes agent rules for everyone, so the owner approves its wording. Moving code unchanged makes `git blame` less useful for moved lines; PR descriptions record where each cluster came from.

## Testing

Per extraction PR: the existing suite passes unchanged; a re-export test lists every export that moved and asserts the old import path still resolves to the same function; a cycle check on the new module's imports; a load test that the module still registers its hooks. Fixtures are unchanged.

## Architecture impact

Every PR changes the import graph; each refreshes `docs/architecture.md` in the same merge.

## Deployment impact

`scripts/` changes in every PR, so a world reload after each update; no restart.
