# Encounter Battle-Map Scenes

**Issue:** #1296 — a stand-alone encounter can create its own battle-map scene, pull the table into it, and pull everyone back afterwards.

**Builds on:** `scripts/encounter-generator.mjs` (`generateEncounter`, `generateForces`, `spawnEncounterTokens`), `scripts/encounter-forces-dialog.mjs` (the encounter dialog and per-force filters), `scripts/environments.mjs` (#1272 Environment vocabulary), `scripts/dungeon-combat.mjs` (`startCombat`, `startCombatForEncounterId`, `resolveCombat`), and `scripts/module.mjs` (`deleteCombat` hook).

**Status:** Draft for owner approval. Scope was decided in a foreground question session with the owner on 2026-11-30 (see "Resolved decisions"). Items marked *(my call)* are the specifier's choices and were not discussed.

## Summary

Today the GM's "Generate Encounter" macro spawns the enemies on whatever scene the party is standing on. This spec adds an opt-in **custom scene for combat**. The GM ticks one or more Environments (or picks a specific bundled map), and on Generate the module creates a temporary scene from a bundled top-down battle-map image, moves the GM and players onto it, puts the party on one edge and the enemies on the opposite edge, and starts combat either immediately or when the GM chooses. When the fight ends, everyone is returned to the scene they left, the party receives XP and the defeated enemies' loot, and the temporary scene is deleted.

## Goals

- One extra choice on the existing encounter dialog turns a fight into a proper battle-map scene, with no manual scene building.
- Maps are matched to the encounter through the existing Environment vocabulary, so the monsters and the map agree.
- The GM controls whether combat starts straight away (a surprise) or after the players have arranged themselves.
- The table always lands back where it started, with no leftover scene, tokens or lootable corpses.

## Non-goals

- Dungeon runs. A dungeon room keeps its own scene and its own Start Dungeon Environment select; this feature only touches the stand-alone encounter macro.
- Using scenes that already exist in the world. The picker lists bundled maps only.
- Player-visible choice of map, or per-room maps.
- Generating or editing map art in code. Maps are static images added to the repo.

## Anti-goals

- A temporary scene left behind in the Scenes list after the fight, or the original scene deleted by mistake.
- The party stranded on the temporary scene if combat is ended abnormally.
- Loot silently lost because it sat on a scene that was then deleted.

## Resolved decisions

1. **Dialog.** A new **Use custom scene for combat** checkbox, off by default. When on, a scene picker appears, defaulting to **Use Environment**. The GM may instead pick one bundled map by name.
2. **Environment filter.** The single-choice Environment dropdown in the encounter dialog is **replaced** by a multi-select, and the same ticked Environments drive both the creature filter and the scene. None ticked means no Environment filter, as "None" does today.
3. **Use Environment requires a selection.** With the picker on **Use Environment**, at least one Environment must be ticked or Generate is blocked.
4. **Random choice.** With several Environments ticked, one is chosen at random as the **scene Environment** (E). If E has several maps, one is chosen at random.
5. **Creatures follow the scene.** With a single force, every creature is drawn from E. With several forces, at least one force must be drawn from E; the others may draw from any ticked Environment. A per-force Environment override (#1083) still applies and becomes a multi-select too.
6. **Combat start control.** A **Start combat: Manually / Automatically** control on the same dialog, chosen before Generate. Automatically means combat begins as soon as the enemies are placed, so the party is surprised. Manually leaves the party free to arrange themselves, and the GM begins combat when ready.
7. **Placement.** The party edge is chosen at random from the four edges. All enemy forces use the opposite edge.
8. **Return and rewards.** On victory the table is pulled back to the scene it left, then receives XP and loot. The temporary scene is deleted.
9. **Loot delivery.** Defeated enemies' gear and coins go **straight into the party's shared inventory** (the PF2e party actor), not onto corpse piles. The temporary scene is deleted, so corpse piles would be lost.
10. **Bundled maps only** appear in the specific-map picker.

## Design

### Map catalogue (`data/encounter-maps.json`, `assets/encounter-maps/`)

A committed catalogue of the bundled maps: `{ version, maps: [{ id, label, file, environments: [...] }] }`. `environments` uses the closed list from `scripts/environments.mjs`; a map may carry more than one tag (a meadow is both `forest` and `plains`). Image files live in `assets/encounter-maps/` as `.webp`, converted from the Gemini source images the same way `assets/dungeon-rooms/` was.

The five images the owner has produced are currently loose `Gemini_Generated_Image_*.jpg` files in the repo root (gitignored by `/*.jpg`). The plan moves them into `assets/encounter-maps/`, converts them and gives each a catalogue entry. Suggested tags *(my call, to be confirmed against the images)*: farm → `plains`; meadow ringed by trees → `forest`, `plains`; cellar → `underground-ruin`, `urban`; cliff road over the sea → `mountain`; large cavern → `cave`.

Pure helpers in a new `scripts/encounter-maps.mjs` (no Foundry imports, never throws on malformed input):

- `mapsForEnvironment(catalogue, env)` returns the maps tagged with `env`.
- `environmentsWithMaps(catalogue)` returns the set of Environments that have at least one map.
- `chooseSceneMap({ catalogue, environments, mapId, seed })` returns `{ map, environment }`. With a `mapId` it returns that map and an Environment picked *(my call)* from the map's tags that are also ticked, or from the map's tags if none are ticked. Otherwise it picks E from the ticked Environments that have maps, then a map for E. Seeded and deterministic.

A map may also carry an optional `axis`: `"horizontal"` (party and enemies placed on the left/right edges only) or `"vertical"` (top/bottom edges only), for maps where only two opposite edges are usable. Absent means any edge pair.

Environments with no map are **disabled in the dialog while the custom-scene option is on** *(my call)*, so Generate can never pick an Environment it cannot draw. The Environment stays tickable for creature filtering when the option is off.

### Dialog (`encounter-forces-dialog.mjs`, `encounter-generator.mjs`)

- The encounter-level `environment` select becomes a checkbox group, and the result carries `environments: string[]` (empty array means none).
- Each force's Environment override becomes a checkbox group; an empty selection means "same as the encounter".
- New controls, shown together: **Use custom scene for combat** (checkbox), **Scene** (select, default **Use Environment**, then the bundled map labels), and **Start combat** (Manually / Automatically). The Scene and Start controls appear only when the checkbox is on.
- Validation: with the checkbox on and Scene on **Use Environment**, Generate is blocked with a notification until at least one Environment is ticked.
- New strings go in `lang/en.json` under `PF2EDC.Encounter.*` and `PF2EDC.Environment.*`.
- Callers that pass a single `environment` (the Start Dungeon flow through `populateSlotEncounter`) keep working: a single value is treated as a one-item list.

### Creature selection

`generateForces` currently resolves one `forceEnv` per force. This changes to a list:

- Custom scene on: E comes from `chooseSceneMap`. With one force, that force uses `[E]`. With several forces, force 1 uses `[E]` *(my call: the first force is the one guaranteed to match)* and every other force uses its own override if set, otherwise the full ticked list.
- Custom scene off: every force without an override uses the full ticked list *(my call: there is no scene roll to match)*.
- `generateEncounterRoster` and `creatureFitsEnvironment` accept a list: a creature fits when any listed Environment (or `any`) matches. The widening step to adjacent Environments and the final fall-back to no filter keep working on the list.

### Scene lifecycle (new `scripts/encounter-scene.mjs`)

**Create.** A new scene is created from the map: background image, dimensions from the image, grid sized so the map is roughly 28 × 16 squares *(my call; the builder tunes the constant)*, no fog and no vision *(my call: a top-down battle map, not a dungeon)*. It is flagged `flags[MODULE_ID].encounterScene = { originSceneId, encounterId, mapId, environment }` so every later step can find it and nothing else is ever deleted.

**Pull in.** The GM and all connected players are moved to the new scene (activate the scene, which navigates everyone). The origin scene's own tokens are left exactly where they were, so "back to the previous map location" needs no stored positions. The party's character tokens are created on the new scene from the party members.

**Placement.** A pure function lays out tokens along an edge:

- Pick the party edge from `top | bottom | left | right` using the encounter seed. Enemies use the opposite edge.
- Tokens line up along their edge, inset about two squares from the border, centred, with a second row when one row cannot hold them all *(my call)*.
- All enemy forces share the enemy edge and are spread along it *(my call)*; forces keep their existing tints and names (#1083).
- Hidden-token and friend/twins/lurker behaviour in `spawnEncounterTokens` is unchanged; only the position source changes from "near the party" to the edge layout.

**Start combat.**

- **Automatically:** call `startCombatForEncounterId` as the stand-alone flow does today, which rolls initiative and starts combat.
- **Manually:** create the Combat with the party and enemy combatants and the `encounterId` flag but **do not roll initiative or start it** *(my call on mechanism)*; the GM starts it from the combat tracker. The Combat must exist so the end-of-fight cleanup below has something to hang off. The builder confirms that the existing automatic-resolve hooks fire correctly for a combat that was created unstarted and begun later.

### End of fight

Extend `resolveCombat` and the `deleteCombat` hook for combats whose scene carries the `encounterScene` flag:

1. **Victory** (the existing outcome value): award XP exactly as today through `api.grantPartyXp`. Then, instead of converting defeated hostiles to corpse piles (which today is gated to dungeon runs), collect each defeated hostile's lootable items (the existing `LOOTABLE_ITEM_TYPES`) and coins and add them to the party actor's inventory *(coins summed per denomination, items copied)*.
2. **Any outcome, including a combat deleted by hand:** pull the GM and players back to `originSceneId`, then delete the temporary scene. XP and loot happen only on victory *(my call: no reward for a fight the party fled or lost)*.
3. **Order:** rewards, then return, then scene deletion, so no document is deleted while the party is still viewing it.
4. **Safety guards:** delete a scene only if it carries the `encounterScene` flag, only if it is not the origin scene, and only if no other Combat still runs on it. If the origin scene no longer exists, stay on the temporary scene and warn rather than delete it.

### Documentation, versioning and tests

- Bump `module.json` per `CLAUDE.md`: a **minor** bump, because this adds a new feature and a new module.
- Run the `update-architecture-docs` skill in the same pass, since `encounter-maps.mjs` and `encounter-scene.mjs` rewire imports.
- Vitest unit tests for the pure helpers (`chooseSceneMap`, edge layout, environment-list creature fit, force-environment assignment) and the catalogue schema. The Foundry-bound parts (scene creation, pulling users, loot transfer) are verified live.

## Builder-check resolutions

Answers to a fresh reader's questions, from the existing code or the specifier's call *(my call)*:

- **Manual start still ends correctly.** Victory and defeat are detected by `autoResolveIfDecided`, which the `updateCombatant` / `updateActor` hooks run for any combat that `isModuleCombat` (an `encounterId` flag is enough), not by `startCombat`. A Combat created unstarted and begun from the tracker therefore resolves like any other. The cost of Manual mode is that `startCombat`'s own steps (Stealth initiative and detection, `unpauseIfGmLessRun`) do not run; the GM rolls initiative in the tracker. That is accepted for Manual mode.
- **Hand-deleted combat.** `resolveCombat` and the `deleteCombat` hook can both fire. Return-and-delete lives in one shared function in `encounter-scene.mjs`, called from the end of `resolveCombat` (after rewards) and from the `deleteCombat` hook, and made idempotent by the scene flag and the guards above. A combat deleted without `resolveCombat` ran is "no outcome": no XP and no loot.
- **Party tokens.** Created on the temporary scene from the PF2e party's character members as linked-actor tokens, by a new API next to `spawnCreatures` (which only places enemies). Members whose players are offline still get a token. The origin scene's own tokens stay where they are, so an actor has a token on both scenes until the temporary scene is deleted.
- **Origin scene.** The scene the encounter is generated from (the `scene` the generator already resolves: the GM's current canvas scene). Players are assumed to be on the active scene. Return activates the origin scene, which also pulls the GM.
- **Loot details.** Coins go onto the party actor's own inventory. Items are straight copies of the defeated actor's lootable items. The defeated enemies' actors and tokens are deleted by the existing plain-delete path, as they are today for stand-alone encounters.
- **Scope of the multi-select.** Only the encounter dialog (and its per-force overrides) gains the multi-select. The Start Dungeon form keeps its single select, and its single value is passed as a one-item list.
- **Widening.** Existing fallback behaviour is kept: if the strict pass yields no roster, the ticked Environments widen to their adjacent Environments and the fallback taken is logged. This can pull a creature from outside E for the first force; an empty encounter is judged worse than a slightly off-theme one.
- **Seeds.** One encounter seed drives the Environment roll, the map roll and the party edge, so the same seed reproduces the same scene.

## Art

Final catalogue: 28 maps covering all 11 Environments (including `planar`). Two images were held back: an angled cliff view that is not top-down, and a floating-islands map whose edges are void. The urban maps `city-gate-bridge` (`axis: vertical`) and `harbor-dockside` (`axis: horizontal`) have water or roofs near their edges, so the live test must check token placement on them. Gemini prompts are in `docs/gemini-prompts-encounter-maps.txt`. Adding a map is one image file plus one catalogue entry and needs no code change.

## What is left to the builder

- Exact grid size, scene padding and image dimensions.
- The precise Foundry calls for activating a scene for all users and for returning them.
- Whether an unstarted Combat in Manual mode works with the existing resolve hooks, and the fix if not.
- Image conversion settings, matching `assets/dungeon-rooms/`.
