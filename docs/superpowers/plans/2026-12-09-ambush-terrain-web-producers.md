# Web and Mud Producers for Ambush Reactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make generation supply the two inputs #1026's ambush reactions read: `terrain: "mud"` for swamp rooms (Rise Up) and a `webFeature` prop token for rooms with a Spring upon Prey creature.

**Architecture:** Two pure helpers (`roomTerrainFor` in `scripts/environments.mjs`; `needsWebFeature` and `buildWebFeatureActorData` in `scripts/npc-ambush.mjs`) and two glue edits. The mud flag is merged into the encounter token flags in `scripts/encounter-generator.mjs`, where the environment is known; `ambushRoomContext` already reads it from `extraFlags`. The web token is created inside `spawnCreatures` in `scripts/foundry-api.mjs`, immediately before `ambushTagFor` runs for a hostile creature that has Spring upon Prey. No new `scripts/` file and no new import edge.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-ambush-terrain-web-producers-design.md` (#1393; builds on #1026)

## Global Constraints

- `terrain` for a swamp environment is `"mud"`. `peat` is never generated but stays accepted by `ambushTagFor` when set by hand. An explicit `terrain` flag already in `extraFlags` is never overwritten. No environment, an unknown one, or a non-swamp one adds no `terrain`.
- A room gets at most one web token: the producer first looks for an existing `webFeature` token inside the room's `originArea` (hand-placed or generated) through `ambushRoomContext`, and creates one only if none is found. A second Spring upon Prey creature reuses it.
- The web token is created only for a hostile (`disposition < 0`) creature that has the reviewed Spring upon Prey reaction (the same `RE_SPRING` item check `ambushTagFor` uses), and never in a placement with no `originArea` (the standalone macro's unbounded placement).
- The web token is a neutral (`disposition: 0`) loot-type prop, one square, near the room's center, carrying the encounter's `extraFlags` (so a dungeon room's `dungeonSlot` hides and reveals it with the room's creatures) plus the `webFeature` flag on the TOKEN itself (token documents do not inherit actor flags).
- A failed web-token creation is logged, any orphan prop actor is deleted, and the creature is placed without the tag (as today).
- No new #973 Terrain kind, no webs as terrain, no painted mud regions.
- Foundry 14 only. Deployment impact: none. Architecture impact: none (no new file, no new import edge; `foundry-api.mjs` already imports `npc-ambush.mjs`, `encounter-generator.mjs` already imports `environments.mjs`), so no architecture task.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Review Focus

- A swamp room whose own `extraFlags` already carries `terrain: "peat"`: stays `peat`.
- A force whose environment list is `["forest", "swamp"]`: the room supplies `mud` (any swamp entry), and a list with no swamp supplies none.
- A hand-placed `webFeature` token in the room: no second token is created.
- Two web lurkers placed in one room: one web token.
- A hostile creature without Spring upon Prey, a non-hostile summon, and a name-alike without the reviewed reaction item: no web token.
- Spawn with no `originArea`: no web token, no terrain flag change.
- The web token must exist before `ambushTagFor` runs so the creature is tagged in the same spawn.
- Token creation throws: the creature still spawns, untagged.

---

### Task 1: Pure helpers

**Files:**
- Modify: `scripts/environments.mjs`, `scripts/npc-ambush.mjs`
- Test: `tests/environments.test.mjs` (add cases), `tests/npc-ambush.test.mjs` (add cases)

**Interfaces:**
- Produces:
  - `roomTerrainFor(environment: string | string[] | null | undefined): "mud" | null` (`"mud"` when the value is `"swamp"` or a list containing `"swamp"`; otherwise null; never throws).
  - `withRoomTerrain(extraFlags, environment): object | null` (returns `extraFlags` unchanged when it already has `[MODULE_ID].terrain` or the environment gives none; otherwise a new flags object with `terrain` merged under the module id, other keys kept; `null` input with a swamp environment returns `{ [MODULE_ID]: { terrain: "mud" } }`). Lives in `npc-ambush.mjs` (it knows the module flag layout); it calls `roomTerrainFor`, which is imported by whoever needs it, so `npc-ambush.mjs` takes the terrain value as an argument instead: `withRoomTerrain(extraFlags, terrain)`.
  - `needsWebFeature(actor): boolean` (the actor holds the reviewed Spring upon Prey reaction item).
  - `buildWebFeatureActorData(): object` (a `loot` actor named "Web", icon `icons/svg/net.svg`, `prototypeToken.texture.src` the same, flags `[MODULE_ID]: { webFeature: true }`).
  - `webFeatureTokenFlags(extraFlags): object` (the token flags: `extraFlags` merged with `[MODULE_ID]: { webFeature: true }`).

- [ ] **Step 1: Write the failing tests:** `roomTerrainFor` for `"swamp"`, `["forest","swamp"]`, `["forest"]`, `"underwater"`, `null`, `undefined`, `42`, `[]`; `withRoomTerrain` keeps an explicit `terrain: "peat"`, keeps other module flags (`dungeonSlot`) and other namespaces, handles `null` flags, returns the same object when nothing changes; `needsWebFeature` true for an actor with a reaction item named "Spring upon Prey", false for a creature merely named like the web lurker, and false for one whose Spring item is not a reaction; `buildWebFeatureActorData` has the type, the flag and no HP schema; `webFeatureTokenFlags` keeps `dungeonSlot`. The existing `ambushTagFor` and `ambushRoomContext` tests stay green.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/environments.test.mjs tests/npc-ambush.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** Reuse `hasReaction` and `RE_SPRING` already in `npc-ambush.mjs`.
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/environments.mjs scripts/npc-ambush.mjs tests
git commit -m "feat: pure helpers for ambush terrain and web producers (Refs #1393)"
```

### Task 2: Mud producer

**Files:**
- Modify: `scripts/encounter-generator.mjs` (the two places that build the encounter `flags` before `spawnEncounterTokens`: the per-force path near line 493 with that force's environment list, and the single-force path near line 668 with `environment`)
- Test: `tests/encounter-generator-terrain.test.mjs` (new)

**Interfaces:**
- Consumes: `roomTerrainFor` (already importable: the generator imports from `environments.mjs`), `withRoomTerrain`.

- [ ] **Step 1: Write the failing tests** with a stubbed `api` capturing `spawnCreatures` arguments (follow how existing encounter-generator tests stub the API): a swamp encounter passes `extraFlags[MODULE_ID].terrain === "mud"` to `spawnCreatures`; a forest one passes none; a swamp encounter whose caller supplied `terrain: "peat"` keeps it; the dungeon room's `dungeonSlot` flag survives; in a multi-force encounter each force gets the terrain of its own environment list; the Friend's placement (`friendFlags`) is unaffected.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/encounter-generator-terrain.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** with `withRoomTerrain(flags, roomTerrainFor(<environment in scope>))` at both builders, after the `encounterId`/force keys are merged and before `spawnEncounterTokens`.
- [ ] **Step 4: Run to verify pass:** `npx vitest run tests/encounter-generator-terrain.test.mjs tests/encounter-generator.test.mjs` Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/encounter-generator.mjs tests/encounter-generator-terrain.test.mjs
git commit -m "feat: swamp rooms supply mud terrain to ambush placement (Refs #1393)"
```

### Task 3: Web producer

**Files:**
- Modify: `scripts/foundry-api.mjs` (`spawnCreatures`, immediately before the `ambushTagFor` call near line 1036; one new private `ensureWebFeatureToken({ scene, actor, originArea, areaRectGrid, occupied, grid, extraFlags, hidden })` in the same file)
- Test: `tests/foundry-api-web-producer.test.mjs` (new; follow `tests/foundry-api-spawn-choice-set.test.mjs` for faking the Foundry globals)

**Interfaces:**
- Consumes: Task 1 (`needsWebFeature`, `buildWebFeatureActorData`, `webFeatureTokenFlags`), `ambushRoomContext`, `freeSpot` (`scripts/placement.mjs`), `withActorFolder`, `createSceneTokens`.
- Produces: `ensureWebFeatureToken(...)` returns the web token's id (existing or new) or null; the creature's `ambushRoomContext` is then built with that token included.

- [ ] **Step 1: Write the failing tests:** a hostile web lurker spawned with an `originArea` and no web token in the scene creates exactly one prop actor and one token (disposition 0, `webFeature` flag on the token, `dungeonSlot` carried, hidden as the creature is hidden), then the creature's token carries `ambush: { kind: "web", webTokenId: <the new id> }`; a second lurker in the same call adds no token and carries the same `webTokenId`; a pre-existing `webFeature` token inside the area yields no new token and is the tag's target; a creature without the reaction, an allied or neutral summon, and a call with no `originArea` create nothing; `createSceneTokens` throwing deletes the prop actor, logs, and the creature still spawns untagged; the token lands on a free square nearest the room's center and never on an occupied one (including when the center is occupied).
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/foundry-api-web-producer.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** Placement: `freeSpot({ occupied, gx: round(center x / grid), gy: round(center y / grid), gw: 1, gh: 1 })`, falling back to `freeSpotInRect` over `areaRectGrid`; push the web's footprint into `occupied` so later creatures do not stack on it. The prop actor is created through `withActorFolder` like `spawnCoverItems`'s actors; the token data is the actor's `getTokenDocument` output with `disposition: 0`, `hidden`, and flags from `webFeatureTokenFlags(extraFlags)`.
- [ ] **Step 4: Run to verify pass:** `npx vitest run tests/foundry-api-web-producer.test.mjs tests/npc-ambush.test.mjs tests/foundry-api-spawn-choice-set.test.mjs` Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/foundry-api.mjs tests/foundry-api-web-producer.test.mjs
git commit -m "feat: place a web feature token for Spring upon Prey creatures (Refs #1393)"
```

### Task 4: Full suite, version bump, PR

- [ ] **Step 1: Full suite:** `npx vitest run` Expected: PASS.
- [ ] **Step 2: Bump `module.json`** (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 3: PR.** Body says "Refs #1393" (no closing keyword). It needs a live playtest (a swamp room with a bog mummy, a room with a web lurker and a party), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, and keeps the issue open. Live-check note: the web sits near the room's center, and Spring upon Prey only fires when a party token overlaps the web footprint before initiative (#1026's rule), so confirm it fires in a real room; if it almost never does, tell the specifier, the placement rule (not the reaction) is what would change.
```bash
git add module.json
git commit -m "chore: bump module version for #1393"
```
