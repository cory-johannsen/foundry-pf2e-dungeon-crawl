# Encounter Battle-Map Scenes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The stand-alone Generate Encounter macro can create a temporary battle-map scene from a bundled image (chosen by Environment or by name), pull the table into it, place the party and enemies on opposite edges, start combat manually or automatically, then on the fight's end return everyone, award XP and loot to the party, and delete the scene.

**Architecture:** Pure helpers (`environments.mjs` list support, new `encounter-maps.mjs` catalogue/choice/layout) carry every decision and are unit-tested. A new Foundry-bound `encounter-scene.mjs` creates, enters and leaves the scene. `generateForces` threads an optional scene plan through the existing multi-force spawn path using the existing `placementArea` rectangle mechanism, and `resolveCombat` plus the `deleteCombat` hook run the return.

**Tech Stack:** Foundry VTT v13 module, ES modules, Vitest, Python 3 + Pillow for the one-off image import tool.

**Spec:** `docs/superpowers/specs/2026-11-30-encounter-battle-map-scenes-design.md` (issue #1296). This plan amends the spec in two places, recorded in Task 11: a per-map `axis` field, and the final map tagging.

## Global Constraints

- Maps are static images in `assets/encounter-maps/*.webp`, catalogued in `data/encounter-maps.json`; adding a map needs no code change. (spec "Map catalogue")
- Environment vocabulary is the closed list in `scripts/environments.mjs`; labels live under `PF2EDC.Environment.*`. (spec Design)
- Custom scene is off by default; scene picker defaults to **Use Environment**; Use Environment with nothing ticked blocks Generate. (spec Resolved decisions 1, 3)
- One encounter seed drives the Environment roll, the map roll and the party edge. (spec Builder-check resolutions)
- Single force draws from the winning Environment E; with several forces the first force without its own override draws from `[E]`, the rest from their override or the full ticked list. With the scene off, every force without an override uses the full ticked list. (spec Design / Creature selection)
- The party edge is random among the four edges (restricted by a map's `axis` when set); every enemy force uses the opposite edge. (spec Resolved decision 7)
- Victory only: award XP through `api.grantPartyXp`, then move defeated hostiles' `LOOTABLE_ITEM_TYPES` items and coins into the PF2e party actor. Any outcome: return to `originSceneId`, then delete the temporary scene. (spec Design / End of fight)
- Delete a scene only if it carries `flags["pf2e-dungeon-crawl"].encounterScene`, is not the origin scene, and no Combat still runs on it. (spec "Safety guards")
- A hook handler must never throw: catch and `console.error("pf2e-dungeon-crawl | #1296: ...")`.
- Every merge to `main` bumps `module.json` `version` (this feature: minor bump from the current `origin/main` value, never reuse a number). Run the `update-architecture-docs` skill in the same pass. (CLAUDE.md)
- Work in a git worktree off `origin/main`, copy `.env` in for live testing, `npm ci`, never symlink `node_modules`. Run `npx vitest run` before each commit. (CLAUDE.md)

## Review Focus

- Custom scene on, Use Environment, nothing ticked: Generate is blocked and no scene is created. (Task 7)
- A ticked Environment has no map (none today, but a future Environment or a removed map can leave one): it is disabled while custom scene is on; if none of the ticked Environments has a map, nothing is created and the GM sees a warning. (Tasks 3, 7, 9)
- The origin scene no longer exists at the end of the fight: stay on the temporary scene, warn, delete nothing. (Task 8)
- Combat deleted by hand, or the party flees or loses: return and delete the scene, no XP, no loot. (Task 10)
- `resolveCombat` and the `deleteCombat` hook both fire for one fight: the scene is returned from and deleted exactly once. (Tasks 8, 10)
- More tokens than the edge strip holds, or a party with no characters: no crash; extra tokens fall back to the existing free-spot search. (Tasks 4, 8)

---

### Task 1: Environment lists in `environments.mjs`

**Files:**
- Modify: `scripts/environments.mjs`
- Test: `tests/environments.test.mjs`

**Interfaces:**
- Produces: `normalizeEnvironmentList(v: unknown): string[] | null` and `widenEnvironments(env: string | string[]): string[][]`.

- [ ] **Step 1: Write failing tests** in `tests/environments.test.mjs`:
  - `normalizeEnvironmentList("swamp")` is `["swamp"]`; `["swamp","bogus","swamp","forest"]` is `["swamp","forest"]`; `[]`, `"", null, 3, ["bogus"]` are `null`.
  - `widenEnvironments(["forest","swamp"])` equals `[["forest","swamp"], [<forest, swamp and their adjacents, deduplicated, original order first>]]` (assert the first step and that the second step contains `plains`, `mountain`, `underwater` and has no duplicates).
  - `widenEnvironments("forest")` is unchanged from today's result.
- [ ] **Step 2: Run** `npx vitest run tests/environments.test.mjs` — expect FAIL (`normalizeEnvironmentList` not exported).
- [ ] **Step 3: Implement** both functions in `scripts/environments.mjs`. `widenEnvironments` accepts a string (wrapped to a one-item list) or a list already normalized by the caller; keep the `Object.hasOwn(ADJACENCY, …)` guard.
- [ ] **Step 4: Run** the file — expect PASS; then `npx vitest run` for the whole suite.
- [ ] **Step 5: Commit** `#1296: environment list helpers`.

### Task 2: Roster accepts an Environment list

**Files:**
- Modify: `scripts/encounter-roster.mjs` (`pickCreature` ~L174-260, `generateEncounterRoster` ~L338-365, `appliedFilters` ~L585)
- Test: `tests/encounter-roster-environment.test.mjs`

**Interfaces:**
- Consumes: `normalizeEnvironmentList`, `widenEnvironments` (Task 1).
- Produces: `pickCreature` and `generateEncounterRoster` accept `environment: string | string[] | null`; a creature fits when it matches any listed Environment or `any`.

- [ ] **Step 1: Write failing tests** in `tests/encounter-roster-environment.test.mjs`, following the file's existing fixtures: (a) `environment: ["forest","swamp"]` picks a swamp-only creature and a forest-only creature across seeded picks, never a desert-only one when strict pools are non-empty; (b) a single string behaves exactly as before; (c) `appliedFilters` contains `"environment"` for a list.
- [ ] **Step 2: Run** the file — expect FAIL.
- [ ] **Step 3: Implement**: replace each `normalizeEnvironment(environment)` use in the two functions with `normalizeEnvironmentList(environment)` and pass the list to `widenEnvironments`; the `environmentMatch` tally and warning text are unchanged.
- [ ] **Step 4: Run** the file and the full suite — expect PASS.
- [ ] **Step 5: Commit** `#1296: roster accepts environment lists`.

### Task 3: Catalogue, map choice and force-environment plan (pure)

**Files:**
- Create: `scripts/encounter-maps.mjs`
- Test: `tests/encounter-maps.test.mjs`

**Interfaces:**
- Consumes: `ENVIRONMENTS`, `normalizeEnvironmentList` (Task 1).
- Produces:
  - `parseCatalogue(raw: unknown): MapEntry[]` where `MapEntry = { id: string, label: string, file: string, environments: string[], axis: "horizontal" | "vertical" | null }`; drops malformed entries and unknown Environments, never throws.
  - `mapsForEnvironment(catalogue: MapEntry[], env: string): MapEntry[]`
  - `environmentsWithMaps(catalogue: MapEntry[]): string[]` (in `ENVIRONMENTS` order)
  - `chooseSceneMap({ catalogue, environments, mapId, seed }): { map: MapEntry, environment: string } | null` — with `mapId`, that map and an Environment picked from the map's tags that are also in `environments` (else from the map's tags); otherwise E picked from `environments` restricted to those with maps, then a map for E; `null` when nothing qualifies. Deterministic for a given seed.
  - `planForceEnvironments({ tickedEnvironments: string[], sceneEnvironment: string | null, forceOverrides: (string[] | null)[] }): (string[] | null)[]` — implements the Global Constraints rule; `null` means no filter.

- [ ] **Step 1: Write failing tests**: `parseCatalogue` drops an entry with no file and strips an unknown Environment tag; `chooseSceneMap` is deterministic per seed, returns only a map tagged with the returned `environment`, returns `null` when no ticked Environment has a map, and with `mapId` set returns that map; `planForceEnvironments` for one force returns `[[E]]`, for three forces with no overrides returns `[[E], ticked, ticked]`, with force 1 overridden gives force 2 the `[E]`, with the scene off returns the ticked list for every force, and with nothing ticked and the scene off returns `[null,…]`.
- [ ] **Step 2: Run** `npx vitest run tests/encounter-maps.test.mjs` — expect FAIL.
- [ ] **Step 3: Implement** in `scripts/encounter-maps.mjs`, using a small seeded `mulberry32`/hash helper (copy the pattern from `scripts/environments.mjs`; export it from there as `seededRng(seed)` if not already exported, and import it rather than duplicating).
- [ ] **Step 4: Run** the file — expect PASS.
- [ ] **Step 5: Commit** `#1296: encounter map catalogue and choice helpers`.

### Task 4: Edge layout (pure)

**Files:**
- Modify: `scripts/encounter-maps.mjs`
- Test: `tests/encounter-maps-layout.test.mjs`

**Interfaces:**
- Produces:
  - `EDGES = ["top","bottom","left","right"]`, `oppositeEdge(edge: string): string`
  - `chooseEdges({ seed, axis }): { party: string, enemy: string }` — party edge random from the edges allowed by `axis` (`"horizontal"` → `left|right`, `"vertical"` → `top|bottom`, null → all four), enemy is `oppositeEdge(party)`.
  - `edgeStrip({ edge, sceneWidth, sceneHeight, gridSize, depthSquares = 3, insetSquares = 1 }): { x: number, y: number, width: number, height: number }` — pixel rectangle `depthSquares` deep, `insetSquares` in from the scene border, spanning the edge's length minus the inset at both ends.

- [ ] **Step 1: Write failing tests**: `chooseEdges` is deterministic per seed, `enemy` is always opposite `party`, `axis:"horizontal"` never returns top/bottom over 50 seeds; `edgeStrip` for `left` on a 1920×1024 scene with `gridSize` 64 is `{ x: 64, y: 64, width: 192, height: 896 }`, and `right`/`top`/`bottom` mirror it inside the scene bounds.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** the three exports.
- [ ] **Step 4: Run** — expect PASS.
- [ ] **Step 5: Commit** `#1296: encounter edge layout helpers`.

### Task 5: Import the maps

**Files:**
- Create: `tools/import-encounter-maps.py`, `data/encounter-maps.json`, `assets/encounter-maps/*.webp`, `data/schema/encounter-maps.schema.json`
- Modify: `scripts/data-loader.mjs` (add `loadEncounterMaps(): Promise<MapEntry[]>` using `parseCatalogue`)
- Test: `tests/encounter-maps-data.test.mjs`

**Interfaces:**
- Consumes: `parseCatalogue` (Task 3).
- Produces: `loadEncounterMaps()`.

The source images are the 30 `Gemini_Generated_Image_*.jpg` files in the main checkout root (gitignored by `/*.jpg`; run the tool with `--src ~/src/foundry-pf2e-dungeon-crawl`). Catalogue (id ← source id suffix, Environments primary first, `axis` blank unless stated):

| id | source | Environments | axis |
|---|---|---|---|
| alpine-meadow-tarn | 4a67ov4a67ov4a67 | mountain, plains | |
| summit-plateau | 4n4ybh4n4ybh4n4y | mountain, arctic | |
| desert-basin | 543tyd543tyd543t | desert | |
| crystal-cavern-stream | 57ogii57ogii57og | cave, underground-ruin | |
| druid-stone-clearing | 7a0k027a0k027a0k | forest | |
| wine-cellar | 86y6kk86y6kk86y6 | underground-ruin, urban | |
| reef-shipwreck | 8k8ydb8k8ydb8k8y | underwater | |
| autumn-ruined-cabin | 8ubk1o8ubk1o8ubk | forest | |
| swamp-stilt-village | 9pv3xv9pv3xv9pv3 | swamp, urban | |
| forest-glade | 9tqvx09tqvx09tqv | forest, plains | |
| flooded-temple-ruins | bvx4vrbvx4vrbvx4 | swamp, underground-ruin | |
| swamp-plank-crossing | g5rjpfg5rjpfg5rj | swamp | |
| haunted-bog | j47g3uj47g3uj47g | swamp | |
| farmyard | ld9kymld9kymld9k | plains, urban | |
| coastal-cliff-road | n31e4hn31e4hn31e | mountain, plains | horizontal |
| crossroads-wagon | p079mjp079mjp079 | plains, forest | |
| river-ford | u9azhou9azhou9az | plains, forest | horizontal |
| ruined-tower-hill | xq6gk0xq6gk0xq6g | plains, mountain | |
| snowfield | xqiphexqiphexqip | arctic | |
| forest-stream-log | yrumcsyrumcsyrum | forest | |
| elemental-plateau | yjj1klyjj1klyjj1 | planar | |
| shattered-ritual-ground | jjljtjjjljtjjjlj | planar | horizontal |
| alley-crossroads | tf1gc4tf1gc4tf1g | urban | |
| harbor-dockside | ml4d4qml4d4qml4d | urban | horizontal |
| city-gate-bridge | 6l4p1h6l4p1h6l4p | urban | vertical |
| tavern-common-room | ekev4sekev4sekev | urban | horizontal |
| merchant-shop | 7ajf6h7ajf6h7ajf | urban | vertical |
| temple-nave | yh8fj2yh8fj2yh8f | urban | horizontal |

Held back (not catalogued, files stay in the root): `jf1q46jf1q46jf1q` (angled cliff view, not top-down) and `ss8amjss8amjss8a` (floating islands; its edges are void). Planar is covered by the two new maps above (`shattered-ritual-ground` has void gaps along its top and bottom edges, hence `horizontal`).

- [ ] **Step 1: Write failing tests** in `tests/encounter-maps-data.test.mjs`: the committed `data/encounter-maps.json` validates against its schema; every entry's `file` exists under `assets/encounter-maps/`; every `environments` value is in `ENVIRONMENTS`; `environmentsWithMaps(parseCatalogue(json))` contains every Environment in `ENVIRONMENTS`.
- [ ] **Step 2: Run** — expect FAIL (no catalogue).
- [ ] **Step 3: Write `tools/import-encounter-maps.py`** (Pillow; follow the style of `tools/make-corridor-corner.py`): reads a JSON mapping of id → source file from `--manifest`, resizes each image to 1920 px wide keeping aspect, saves `assets/encounter-maps/<id>.webp` at quality 80, and skips existing outputs unless `--force`. Create the venv (`python3 -m venv .venv && .venv/bin/pip install pillow`; `.venv/` is gitignored).
- [ ] **Step 4: Run the tool** from the table above, write `data/encounter-maps.json` (`{ "version": 1, "maps": [ { id, label, file: "assets/encounter-maps/<id>.webp", environments, axis? } ] }`, human labels from the table ids), write the schema, add `loadEncounterMaps` to `scripts/data-loader.mjs` following `loadCreatureArt`'s pattern.
- [ ] **Step 5: Run** the data test and the full suite — expect PASS. Check total `assets/encounter-maps` size is under ~10 MB.
- [ ] **Step 6: Commit** `#1296: bundled encounter battle maps`.

### Task 6: Dialog helpers (pure) and strings

**Files:**
- Modify: `scripts/encounter-forces-dialog.mjs` (`defaultForce`, `normalizeForce`, `forceSectionHtml`, `readForcesFromForm`), `lang/en.json`
- Test: `tests/encounter-forces-dialog.test.mjs`

**Interfaces:**
- Consumes: `normalizeEnvironmentList` (Task 1).
- Produces:
  - A force's `filters.environments: string[]` replaces `filters.environment` (empty array means "same as the encounter").
  - `environmentCheckboxesHtml({ name, selected, labels, disabled }): string` — one `<input type="checkbox" name="${name}" value="${env}">` per Environment in `ENVIRONMENTS` order; `disabled` is a `Set<string>`.
  - `readEnvironmentChecks(root, name): string[]`
  - `normalizeSceneOptions(raw): { enabled: boolean, mapId: string | null, start: "manual" | "auto" }` — unknown `start` becomes `"manual"`.

- [ ] **Step 1: Write failing tests** in `tests/encounter-forces-dialog.test.mjs`: `normalizeForce` maps `{ environments: ["swamp","x"] }` to `["swamp"]` and a missing value to `[]`; `defaultForce(0).filters.environments` is `[]`; `forceSectionHtml` renders a checkbox group named `force-f1-environments` with the selected boxes checked; `environmentCheckboxesHtml` marks a disabled Environment `disabled`; `normalizeSceneOptions({ start: "bogus" })` gives `start: "manual"`.
- [ ] **Step 2: Run** the file — expect FAIL.
- [ ] **Step 3: Implement** the helpers and replace the per-force `<select>` with the checkbox group; add `lang/en.json` keys `PF2EDC.Encounter.CustomSceneLabel`, `SceneLabel`, `SceneUseEnvironment`, `StartLabel`, `StartManual`, `StartAuto`, `SceneNeedsEnvironment`, `NoMapForEnvironment`, `NoMapsAvailable`, `LootToParty`, `ReturnOriginMissing`.
- [ ] **Step 4: Run** the file and the full suite — expect PASS.
- [ ] **Step 5: Commit** `#1296: environment multi-select and scene option helpers`.

### Task 7: Dialog wiring

**Files:**
- Modify: `scripts/encounter-forces-dialog.mjs` (`chooseEncounterForces`)
- Test: `tests/encounter-forces-dialog.test.mjs`

**Interfaces:**
- Consumes: Task 6 helpers, `loadEncounterMaps`, `environmentsWithMaps` (Tasks 3, 5).
- Produces: `chooseEncounterForces` resolves to `{ difficulty, environments: string[], scene: { enabled, mapId, start } , forces }` or `null`.

- [ ] **Step 1: Write failing tests** for a new pure `validateSceneChoice({ scene, environments }): { ok: boolean, reason: "needsEnvironment" | null }` exported from the dialog module: `ok:false, reason:"needsEnvironment"` when `scene.enabled && !scene.mapId && environments.length === 0`; `ok:true` otherwise.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** `validateSceneChoice`; in `chooseEncounterForces` replace the Environment select with `environmentCheckboxesHtml`, add the **Use custom scene** checkbox, the Scene select (default **Use Environment**, then each catalogue map label) and the Start select, shown only when the checkbox is on. While the checkbox is on, pass `disabled = ENVIRONMENTS minus environmentsWithMaps(catalogue)`. In the existing `refreshBudget`, also set the Generate button disabled when `validateSceneChoice` fails and show `SceneNeedsEnvironment`. Return the new result shape.
- [ ] **Step 4: Run** the file and the full suite — expect PASS. (The DialogV2 wrapper is verified live in Task 11.)
- [ ] **Step 5: Commit** `#1296: encounter dialog scene options`.

### Task 8: Scene lifecycle (Foundry-bound)

**Files:**
- Create: `scripts/encounter-scene.mjs`
- Modify: `scripts/foundry-api.mjs` (new `api.spawnPartyTokens`)
- Test: `tests/encounter-scene.test.mjs`

**Interfaces:**
- Consumes: `edgeStrip`, `chooseEdges` (Task 4).
- Produces:
  - `createEncounterScene({ map, originSceneId, encounterId, environment }): Promise<Scene>` — `Scene.create` with `background.src = map.file`, width/height from the 1920-wide image (height from aspect, rounded down to whole 64 px squares), `grid: { size: 64, distance: 5, units: "ft" }`, `padding: 0`, vision and fog off, flag `flags["pf2e-dungeon-crawl"].encounterScene = { originSceneId, encounterId, mapId: map.id, environment }`.
  - `enterEncounterScene(scene): Promise<void>` — `await scene.activate()` (moves every connected user, GM included).
  - `api.spawnPartyTokens(members, { area })` on the `makeFoundryApi(scene)` API: creates one linked-actor token per character (disposition 1, no hidden), placed with `freeSpotInRect` in `area` (pixel rect), falling back to `freeSpot` when the rect is full.
  - `markResolving(sceneId)`, `clearResolving(sceneId)`, `isResolving(sceneId): boolean` (module-level `Set`).
  - `returnFromEncounterScene(scene): Promise<"returned" | "kept">` — no-op returning `"kept"` unless the guards in Global Constraints pass; activates the origin scene, then deletes `scene`; if the origin scene is missing, `ui.notifications.warn(PF2EDC.Encounter.ReturnOriginMissing)` and returns `"kept"`. Never throws.

- [ ] **Step 1: Write failing tests** with `globalThis.game/ui/Scene` stubs (pattern: `tests/dungeon-combat-force-cleanup.test.mjs`): `createEncounterScene` passes the exact flag, grid and background to `Scene.create`; `returnFromEncounterScene` activates the origin then deletes, in that order; keeps the scene (and warns) when the origin is missing; keeps it when the scene lacks the flag, equals the origin, or another combat runs on it; `isResolving` reflects `markResolving`/`clearResolving`.
- [ ] **Step 2: Run** `npx vitest run tests/encounter-scene.test.mjs` — expect FAIL.
- [ ] **Step 3: Implement** the module and `spawnPartyTokens` (reuse the spot helpers already used by `spawnCreatures`).
- [ ] **Step 4: Run** the file and the full suite — expect PASS.
- [ ] **Step 5: Commit** `#1296: encounter scene lifecycle`.

### Task 9: Wire the scene into `generateForces`

**Files:**
- Modify: `scripts/encounter-generator.mjs` (`generateForces`, `generateEncounter`, `FILTER_NAMES`), `scripts/dungeon-combat.mjs` (`startCombat` split)
- Test: `tests/encounter-generator-forces.test.mjs`, `tests/encounter-generator-environment.test.mjs`

**Interfaces:**
- Consumes: Tasks 3, 4, 5, 7, 8.
- Produces:
  - `stageCombatForEncounterId(scene, encounterId, { forces }): Promise<Combat | null>` in `dungeon-combat.mjs` — the same Combat creation, flags and combatants as `startCombat`, without rolling initiative or starting; `startCombatForEncounterId` is unchanged in behaviour.
  - `generateForces` honours `chosen.environments` and `chosen.scene`.

- [ ] **Step 1: Write failing tests**: (a) `FILTER_NAMES` treats a force with a non-empty `environments` as requesting the environment filter; (b) with `scene.enabled` false, each force's roster call receives `environment: ticked` (or its own list); (c) with `scene.enabled` true, one force gets `environment: [E]` where `E` is the chosen map's Environment, the spawn call gets `placementArea` equal to `edgeStrip` for the enemy edge, and `startCombatForEncounterId` is called with the temporary scene, not the origin; (d) `scene.start === "manual"` calls `stageCombatForEncounterId` instead and never `startCombatForEncounterId`; (e) no catalogue map for any ticked Environment warns `NoMapsAvailable` and creates nothing.
- [ ] **Step 2: Run** the two files — expect FAIL.
- [ ] **Step 3: Implement.** In `generateForces`: resolve the force environments with `planForceEnvironments`; when `chosen.scene.enabled`, call `chooseSceneMap` (seed `${seed}-scene`) and `chooseEdges`, `createEncounterScene`, `enterEncounterScene`, build `makeFoundryApi(newScene)`, place the party with `api.spawnPartyTokens(partyMembers, { area: edgeStrip(party edge) })`, then spawn every force with `placementArea = edgeStrip(enemy edge)` (per-force region placement is ignored while a scene is created) and start or stage combat on the new scene. Update `FILTER_NAMES`' environment predicate to `(f) => f.environments?.length > 0`. Split `startCombat` in `dungeon-combat.mjs` so staging shares its creation code.
- [ ] **Step 4: Run** the two files and the full suite — expect PASS.
- [ ] **Step 5: Commit** `#1296: create battle-map scene for encounters`.

### Task 10: End of fight — loot to party, return, cleanup

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`resolveCombat`), `scripts/module.mjs` (`deleteCombat` hook ~L846)
- Test: `tests/dungeon-combat-encounter-scene.test.mjs`

**Interfaces:**
- Consumes: `markResolving`, `clearResolving`, `isResolving`, `returnFromEncounterScene` (Task 8).
- Produces: `moveLootToParty(defeatedCombatants, party): Promise<{ items: number, coins: boolean }>` exported from `dungeon-combat.mjs`.

- [ ] **Step 1: Write failing tests**: `moveLootToParty` creates the lootable items on the party actor and calls `party.inventory.addCoins` with the summed coins, skipping non-lootable item types; `resolveCombat` on a scene with the `encounterScene` flag and outcome `"victory"` grants XP, moves loot to the party, deletes tokens, then calls `returnFromEncounterScene` last; with outcome `"defeat"` it moves no loot, grants no XP, but still returns; the `deleteCombat` hook calls `returnFromEncounterScene` for a flagged scene that is not `isResolving`, and does nothing while it is.
- [ ] **Step 2: Run** the file — expect FAIL.
- [ ] **Step 3: Implement.** In `resolveCombat`: read the flag; if set, `markResolving(scene.id)` before any deletion, and in `finally` `clearResolving` then `returnFromEncounterScene(scene)`. In the defeated-hostile loop, when the scene is flagged and the outcome is `"victory"`, call `moveLootToParty` for the hostiles that have loot instead of converting them to corpse piles (they fall through to the existing plain-delete lists); post one chat line `PF2EDC.Encounter.LootToParty` with the counts. In the `deleteCombat` hook, add a guarded call for flagged scenes, wrapped in try/catch.
- [ ] **Step 4: Run** the file and the full suite — expect PASS.
- [ ] **Step 5: Commit** `#1296: return and reward at the end of a scene encounter`.

### Task 11: Docs, version, live verification

**Files:**
- Modify: `module.json`, `docs/superpowers/specs/2026-11-30-encounter-battle-map-scenes-design.md`, `docs/architecture.md` (via the `update-architecture-docs` skill), `README.md` (one short section on the new option)

- [ ] **Step 1: Amend the spec**: add the per-map optional `axis` field to "Map catalogue" and the final tag table's held-back maps (Planar unavailable) to "Art"; keep the amendment short.
- [ ] **Step 2: Bump `module.json`** to the next minor version over `origin/main`'s current value (`git fetch origin main`, read `origin/main:module.json`).
- [ ] **Step 3: Run the `update-architecture-docs` skill**; commit its output.
- [ ] **Step 4: Live verification** (copy `.env` into the worktree; compare the live world's module version first): with the world running, generate an encounter with the option off (unchanged behaviour), with Use Environment (single force, then three forces), with a named map, with Manual and with Automatic start; end one fight by victory, one by deleting the Combat by hand. Confirm: everyone lands on the new scene, party and enemies sit on opposite edges, loot and XP appear on the party only on victory, everyone returns to the original scene, and the temporary scene is gone.
- [ ] **Step 5: Commit, open the PR, and merge** per CLAUDE.md; merge with an explicit `--subject/--body` that has no closing keyword and apply the `verification` label to #1296 until the live check passes.
