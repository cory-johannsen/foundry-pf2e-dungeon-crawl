# Module Actors Folder and Orphan Sweep

**Issue:** #1650 — place module-created actors in a module-specific Actors folder so they can be identified and cleaned up. Related: #204 (world actor accumulation), #902 (looted corpse cleanup), #1296 (orphan NPC actor sweep), #983 (summon cleanup).

**Builds on:** the AI history journal folder pattern (`ensureFolder` in `scripts/ai-history-journals.mjs`: find by flag, then by name, else create), `sweepLooseNpcActors` (`scripts/dungeon-scene.mjs`), `removeCorpse` (`scripts/corpse-cleanup.mjs`), `deleteSummonedTokenAndActor` (`scripts/npc-summon.mjs`).

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose: folder membership is the only identity; a world-load sweep; no migration.

## Summary

Every world actor the module creates is placed in one flagged "Dungeon Crawl" folder in the Actors tab. At world load the active GM deletes actors left in that folder that nothing uses any more.

## Intent and why

The module's cleanup today deletes actors by ids it already holds. When a crash or an interrupted run loses those ids, the actor stays in the Actors tab for good, and nothing marks it as the module's. The folder makes the module's actors visible to the GM and gives a safety net a sweep can use.

## Goals, non-goals, anti-goals

- **Goals:** all five creation paths use the folder; leftover actors are removed automatically; a GM can opt an actor out by moving it.
- **Non-goals:** migration of actors created before this change; a per-actor flag; subfolders per run or scene; a GM-triggered cleanup button; changes to the existing id-based cleanups.
- **Anti-goals:** deleting an actor a token still uses, a party member, a player-owned actor, or anything a GM moved out of the folder.

## Findings

Five sites call `Actor.createDocuments`: spawned monsters, NPCs and hazards (`foundry-api.mjs:969`), built summons (`foundry-api.mjs:1121`), cover-item actors (`foundry-api.mjs:1202`), room-feature props (`dungeon-scene.mjs:1361`) and corpse loot actors (`dungeon-combat.mjs:1514`). The loot site copies the original actor's data (`...source`), so it would inherit whatever folder the original had unless set explicitly. No code creates or assigns an Actors folder today.

## Approaches

1. **Folder only (chosen).** Membership is the identity; moving an actor out opts it out of the sweep.
2. Folder plus a per-actor flag. More thorough, but it could delete an actor a GM moved on purpose to keep. Rejected by the owner.

Cleanup timing: a world-load sweep (chosen) over a GM button (orphans pile up) or a run-end sweep (cannot catch a crashed run, the main case). Migration: none, because pre-existing actors have no marker and a name guess could delete the wrong ones; the GM may drag any into the folder.

## Design

1. **Folder.** One flat world Actors folder named "Dungeon Crawl", flagged `flags.pf2e-dungeon-crawl.actorFolder = true`. New `scripts/module-actor-folder.mjs` exports `ensureActorFolder()`: find by flag, then by name, else create; an in-flight promise stops concurrent callers creating two. A deleted folder is recreated on the next creation. Only a GM client creates it.
2. **Creation paths.** Each of the five sites adds `folder: <id>` to its actor data before `Actor.createDocuments`. The loot site sets it explicitly after the `...source` spread.
3. **Identity.** An actor is the module's if and only if it is in the folder.
4. **Sweep.** At world load, the active GM deletes each actor in the folder unless: a token on any scene references it (linked or not); it is in the party; it has player ownership; or its type is `character`. Each deletion is guarded, so a failure is logged and the rest continue. The folder is kept, nothing is shown to players, and a count is logged to the console. The pure keep-or-delete decision lives in a function that takes plain data so it can be tested without Foundry.
5. **Unchanged.** The existing id-based cleanups stay; the sweep is the safety net.

## Error handling and edge cases

- Folder creation fails: log it and create the actor unfiled; never block spawning.
- GM-less world: no sweep runs (active GM only).
- An actor moved out of the folder is never swept; an actor moved in is.
- A corpse loot actor still on a scene is referenced by its token and is kept.

## Testing

Unit tests cover: folder find by flag, by name, create, and recreate after deletion; no duplicate under concurrent calls; the sweep decision for each keep reason and for a plain orphan; and that each of the five creation sites passes the folder id (the loot site not inheriting the original's folder). A failing delete does not stop the sweep.

## Architecture impact

`docs/architecture.md` gains `scripts/module-actor-folder.mjs` and its imports (run the `update-architecture-docs` skill in the same merge).

## Deployment impact

None. Module code only; no `tools/agent-service/` or container change.

## Left to the builder

The exact hook for the world-load sweep (match how other GM-only startup work is registered); the module-actor-folder file name if a nearby convention differs; whether the sweep log line uses the existing logging helper.
