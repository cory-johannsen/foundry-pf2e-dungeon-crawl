# Module Actors Folder and Orphan Sweep Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every world actor the module creates is filed in one flagged "Dungeon Crawl" Actors folder, and the active GM deletes unused actors left in it at world load.

**Architecture:** A new `scripts/module-actor-folder.mjs` holds the folder find-or-create (`ensureActorFolder`, with an in-flight promise), a `withActorFolder(data)` helper the five creation sites call, a pure keep-or-delete decision (`shouldSweepActor`), and the sweep plus its `ready` registration. Pure functions take plain data and injected deps; Foundry globals are read only inside call-time glue, so tests import the file with no Foundry present.

**Tech Stack:** Foundry VTT v13 module (ESM `.mjs`), vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-module-actor-folder-design.md` (#1650)

## Global Constraints

- Folder name `"Dungeon Crawl"`; flag `flags.pf2e-dungeon-crawl.actorFolder = true`; one flat folder, type `"Actor"`.
- Folder membership is the only identity: no per-actor flag, no migration, no subfolders.
- Only a GM client creates the folder; if creation fails, log and create the actor unfiled (never block spawning).
- The sweep runs on the active GM only, at world load; the folder itself is kept; nothing is shown to players; a count is logged to the console.
- Keep (never delete): referenced by a token on any scene (linked or not); a party member; has player ownership; type `character`.
- Existing id-based cleanups (`sweepLooseNpcActors`, `removeCorpse`, `deleteSummonedTokenAndActor`) stay unchanged.
- PF2e rules are not involved. Every merge bumps `module.json` patch version (fetch first; never reuse a number).

## Deployment impact

None. Module code only; no `tools/agent-service/` or container change. No `ops` ticket. The change needs no live playtest beyond the unit tests, but the sweep deletes actors in a real world, so the builder moves the issue to `verification` (open, merged with explicit `--subject/--body`, "Refs #1650") for one live check: spawn a combat, abandon the run with ids lost, reload, confirm the orphan is gone and a GM-moved actor survives.

## Architecture impact

`docs/architecture.md` gains `scripts/module-actor-folder.mjs` and its imports (Task 4, via the `update-architecture-docs` skill).

## Planner decisions (spec silent or ambiguous)

- **Player ownership ignores `ownership.default`.** The corpse loot actor is created with `ownership: { default: 3 }`, so a literal "has player ownership" check would keep every orphaned loot actor forever. "Player ownership" therefore means an explicit entry in `ownership` keyed by a non-GM user id with level >= 3 (Owner). `default` is ignored. Orphaned loot actors are swept; a loot actor still on a scene is kept by its token.
- **No cached folder id.** `ensureActorFolder` looks the folder up in `game.folders` on every call (only the in-flight creation promise is shared), so a deleted folder is recreated on the next creation with no invalidation code.
- **Sweep hook:** `Hooks.once("ready", registerModuleActorSweep)` in `scripts/module.mjs` beside the other GM-gated ready hooks; the gate is `game.users.activeGM?.isSelf`.

## Review Focus

- Folder deleted mid-session: next creation recreates it (Task 1 test).
- Two creation sites call at once before any folder exists: exactly one folder created (Task 1 test).
- Loot actor copies `...source` that already carries a `folder`: must get the module folder, not the original's (Task 3 test).
- A token on a scene that is not the active one still protects its actor (Task 2 test).
- One actor's delete throws: remaining actors still swept, count excludes the failure (Task 2 test).

## File Structure

- Create `scripts/module-actor-folder.mjs`: folder, helper, decision, sweep, registration.
- Create `tests/module-actor-folder.test.mjs`.
- Modify `scripts/foundry-api.mjs` (3 sites), `scripts/dungeon-scene.mjs` (1 site), `scripts/dungeon-combat.mjs` (1 site), `scripts/module.mjs` (hook).
- Create `tests/module-actor-folder-sites.test.mjs` for the five sites.
- Modify `docs/architecture.md`, `module.json`.

### Task 1: Folder find-or-create

**Files:**
- Create: `scripts/module-actor-folder.mjs`
- Test: `tests/module-actor-folder.test.mjs`

**Interfaces:**
- Produces:
  - `export const ACTOR_FOLDER_NAME = "Dungeon Crawl"`
  - `export function createActorFolderManager(deps: { folders: () => Folder[], createFolder: (data) => Promise<Folder>, isGM: () => boolean, warn?: (...a) => void }): { ensureActorFolder(): Promise<Folder|null> }`
  - `export function ensureActorFolder(): Promise<Folder|null>`: singleton wired to `game.folders`, `Folder.create`, `game.user.isGM`.
  - `export async function withActorFolder(data: object, ensure = ensureActorFolder): Promise<object>`: returns `{ ...data, folder: folder.id }`, or `data` unchanged when the folder is null.

- [ ] **Step 1: Write the failing tests** in `tests/module-actor-folder.test.mjs`: `finds by flag` (a type `Actor` folder with the flag is returned; `createFolder` not called); `finds by name` (unflagged folder named "Dungeon Crawl" returned); `ignores a same-named non-Actor folder` (type `JournalEntry` is skipped, one is created); `creates with name, type "Actor", and flag` (assert `createFolder` called with `{ name: "Dungeon Crawl", type: "Actor", flags: { "pf2e-dungeon-crawl": { actorFolder: true } } }`); `recreates after deletion` (second call with an emptied `folders()` creates again); `concurrent calls create one folder` (`Promise.all` of two calls, `createFolder` called once, same result); `non-GM never creates` (returns null, `createFolder` not called; still finds an existing one); `create failure returns null and warns` (`createFolder` rejects; resolves null; `warn` called; a later call retries); `withActorFolder sets folder id` and `withActorFolder returns data unchanged when ensure resolves null`.
- [ ] **Step 2: Run** `npx vitest run tests/module-actor-folder.test.mjs` → FAIL (module missing).
- [ ] **Step 3: Implement** `createActorFolderManager`, `ensureActorFolder`, `withActorFolder` in `scripts/module-actor-folder.mjs`. Mirror `ensureFolder` in `scripts/ai-history-journals.mjs` (flag first, then name, restricted to `type === "Actor"`). An `inflight` promise variable is set while creating and cleared in `finally`; the existing-folder lookup happens before the inflight check on each call. `MODULE_ID` is a local const `"pf2e-dungeon-crawl"`; no Foundry global is touched at import time.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** `git add scripts/module-actor-folder.mjs tests/module-actor-folder.test.mjs && git commit -m "#1650: module Actors folder find-or-create"`

### Task 2: Sweep decision and sweep

**Files:**
- Modify: `scripts/module-actor-folder.mjs`
- Test: `tests/module-actor-folder.test.mjs`

**Interfaces:**
- Consumes: `ACTOR_FOLDER_NAME`, the flag lookup from Task 1.
- Produces:
  - `export function shouldSweepActor(actor: { id, type, ownership? }, ctx: { tokenActorIds: Set<string>, partyIds: Set<string>, gmUserIds: Set<string> }): boolean`: false when `type === "character"`, `partyIds` or `tokenActorIds` has the id, or `ownership` has a key not in `gmUserIds` and not `"default"` with level >= 3; true otherwise.
  - `export async function sweepModuleActors(deps: { folderActors: () => Actor[], tokenActorIds: () => Set<string>, partyIds: () => Set<string>, gmUserIds: () => Set<string>, deleteActor: (actor) => Promise<void>, isActiveGM: () => boolean, log?: (msg) => void, warn?: (...a) => void }): Promise<number>`: returns the deleted count; returns 0 without touching anything when not the active GM; each delete is wrapped in try/catch (`warn`, continue); logs one line with the count.
  - `export function registerModuleActorSweep(): Promise<number>`: glue; `folderActors` = `game.actors.filter(a => a.folder?.id === <flagged folder id>)` (no folder found → empty, and never creates one); `tokenActorIds` = every `game.scenes` `tokens.map(t => t.actorId)`; `partyIds` = `game.actors.party?.members` ids; `gmUserIds` = `game.users.filter(u => u.isGM)` ids; `deleteActor` = `actor.delete()`; `isActiveGM` = `game.users.activeGM?.isSelf`.

- [ ] **Step 1: Write the failing tests** for `shouldSweepActor`: `plain orphan npc is swept`; `kept: token references it` (including an id present only in a set built from a non-active scene); `kept: party member`; `kept: character type`; `kept: non-GM user owner (level 3)`; `swept: only default ownership 3` (loot corpse shape); `swept: GM-user-only ownership`; `swept: non-GM user at level 2 (Observer)`. For `sweepModuleActors`: `deletes only sweepable actors and returns the count`; `no-op when not active GM` (`deleteActor` and `folderActors` uncalled, returns 0); `a failing delete does not stop the sweep` (3 actors, middle rejects → 2 deleted, `warn` called once, returns 2); `logs the count`.
- [ ] **Step 2: Run** `npx vitest run tests/module-actor-folder.test.mjs` → FAIL.
- [ ] **Step 3: Implement** the functions above in `scripts/module-actor-folder.mjs`. Player-ownership rule is the Planner decision above.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git commit -am "#1650: orphan sweep decision and sweep"` (after `git add` of both files).

### Task 3: Wire the five creation sites and the ready hook

**Files:**
- Modify: `scripts/foundry-api.mjs:969`, `:1121`, `:1202`; `scripts/dungeon-scene.mjs:1361`; `scripts/dungeon-combat.mjs:1514`; `scripts/module.mjs` (after the `announceAgentModels` ready line)
- Test: `tests/module-actor-folder-sites.test.mjs`

**Interfaces:**
- Consumes: `withActorFolder(data)` (Task 1), `registerModuleActorSweep` (Task 2).

- [ ] **Step 1: Write the failing tests** in `tests/module-actor-folder-sites.test.mjs`, stubbing `Folder`/`game.folders`/`game.user.isGM` so `ensureActorFolder` resolves a known id `"F1"` (follow the global-stub style of `tests/foundry-api-spawn-choice-set.test.mjs`): `spawned monster actor data carries folder F1`; `built summon actor data carries folder F1`; `cover-item actor data carries folder F1`; `room feature prop actor data carries folder F1` (`spawnRoomFeatureToken`); `corpse loot actor gets F1 even when source.folder is another folder` (drive the existing loot path as `tests/corpse-cleanup.test.mjs`/`tests/dungeon-combat-allied-force.test.mjs` do; assert the `Actor.createDocuments` argument's `folder === "F1"` with `source.folder = "ORIGINAL"`); `folder failure still creates the actor unfiled` (no `folder` key, creation still called).
- [ ] **Step 2: Run** `npx vitest run tests/module-actor-folder-sites.test.mjs` → FAIL.
- [ ] **Step 3: Edit each site** to `await withActorFolder(<existing data expression>)` as the `Actor.createDocuments` array element (import it at the top of each file). For `dungeon-combat.mjs`, wrap the object after its `...source` spread so the folder wins: `withActorFolder({ ...source, ... })` returns `folder` last. In `module.mjs` import `registerModuleActorSweep` and add `Hooks.once("ready", registerModuleActorSweep); // #1650` (it never throws: the function catches and warns).
- [ ] **Step 4: Run** `npx vitest run tests/module-actor-folder-sites.test.mjs tests/module-actor-folder.test.mjs tests/foundry-api-spawn-choice-set.test.mjs tests/corpse-cleanup.test.mjs tests/dungeon-combat-allied-force.test.mjs tests/dungeon-scene-token-art.test.mjs` → PASS, then the full `npx vitest run` → PASS.
- [ ] **Step 5: Commit** `git commit -am "#1650: file module actors in the Dungeon Crawl folder; sweep at ready"` (add the test file first).

### Task 4: Architecture docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Invoke the `update-architecture-docs` skill; confirm the dependency graph shows `module-actor-folder.mjs` (imported by `foundry-api.mjs`, `dungeon-scene.mjs`, `dungeon-combat.mjs`, `module.mjs`; no imports of its own) and add a short subsystem paragraph (folder, sweep keep rules).
- [ ] **Step 2:** `git fetch origin`; fast-forward/rebase onto `origin/main`; bump the `module.json` patch version past whatever `origin/main` carries (never reuse a number).
- [ ] **Step 3: Gate:** full `npx vitest run` → PASS; `docs/architecture.md` graph includes the new file.
- [ ] **Step 4: Commit** `git commit -am "#1650: architecture docs and version bump"`; open the PR "Refs #1650", merge with explicit `--subject/--body` ("Refs #1650"), apply `verification`, release `in progress` and `claimed`.
