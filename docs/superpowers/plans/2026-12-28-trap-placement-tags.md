# Trap Placement Tags Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every pf2e trap-tagged hazard carries a reviewed placement tag, `selectTrap` picks only traps the site satisfies, and `populateSlotTrap` places a trap by its tag (door mouth cell, 2x2 pit, room versus corridor).

**Architecture:** A new hash-pinned table `data/trap-placement.json` (8 tags over all 24 pack traps) with a validator and loader in a new leaf `scripts/trap-placement.mjs`, in the style of `hazard-reactions.mjs` (`descriptionHash` from `npc-prose-table.mjs`, whole-or-nothing load). A ratchet test fails on any unpinned or drifted trap. `selectTrap` (`trap-library.mjs:46`) gains a `site` argument that filters the level pool before the automatable preference. `populateSlotTrap` (`dungeon-scene.mjs:1451`) places by tag. `dungeon-combat.mjs` is not touched.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest, JSON schema in `data/schema/`.

**Spec:** `docs/superpowers/specs/2026-12-28-trap-placement-tags-design.md` (Refs #4138, #135, #754, #779, #740).

**Depends on:** nothing unresolved.

## Global Constraints

- **Tags (8) and the traps they cover** (the specifier's reading of the pack text; text silent means `any`):
  - `door` (a door, placed on its room-side mouth cell): Electric Latch Rune, Hallucination Powder Trap, Pharaoh's Ward, Hammer Of Forbiddance.
  - `lockedDoor` (a locked door, #740 rooms): Poisoned Lock.
  - `corridor` (a hallway; Poisoned Dart Gallery also a minimum length `minCells`): Slamming Door, Web Lurker Noose, Poisoned Dart Gallery.
  - `pit` (open 2x2 floor, 2x2 token, never in a 1-wide corridor): Hidden Pit, Drowning Pit, Bottomless Pit.
  - `room` (a room, not a corridor): Lava Flume Tube, Vorpal Executioner, Telekinetic Swarm Trap, Spinning Blade Pillar, Wheel Of Misery (wall-adjacent cell with a clear 100-ft front).
  - `wallAdjacent` (a cell next to a wall): Spear Launcher.
  - `any`: Summoning Rune, Fireball Rune, Steam Vents, Scythe Blades, Polymorph Trap, Planar Rift.
  - `never` (the module cannot place it): Insistent Privacy Fence.
  - Corrections to the reporter's first pass: Vorpal Executioner is simple; Fireball Rune names no surface; Steam Vents names no wall; Scythe Blades names no hallway.
- **Table shape:** keyed by hazard name, each entry `{ tag, minCells?, descriptionHash, reviewer }`. The hash is over the pack's description plus the action trigger texts, computed by a throwaway generator script from the pack text (`tools/gen-trap-placement.mjs`, like `tools/gen-shield-cantrip-pin.mjs`), never typed. The pack is not edited. The hazard names are real pack names, which is the existing precedent for hash-pinned tables (the review-ratchet fixtures quote pack data); tests otherwise use made-up names.
- **Site argument:** `selectTrap({ api, partyLevel, levelOffsetBias, rng, site })`, `site = { kind: "room" | "corridor", doors, lockedDoors, openRect, corridorCells }`. With no `site` the filter is off (today's behavior). An empty filtered pool keeps today's result (null: a setpiece stub for a room, no trap for a corridor).
- **Placement by tag:** `door` on a seeded door's room-side mouth cell (`mouthTile(doorWall, face)`, `dungeon-layout.mjs:2720`); `lockedDoor` on a locked door's; `pit` on a free 2x2 block, token forced 2x2 overriding `trapFootprintSize`; `wallAdjacent` on a cell beside a wall; `corridor`, `room` and `any` use the existing cell choice, filtered by site kind. The corridor caller (`dungeon-scene.mjs` ~2212) passes `site.kind = "corridor"` and the edge's cell count.
- **Door traps fire by walking** (named limit, flagged for the owner): the trap sits on the mouth cell and fires through the footprint trigger (`handleTrapTokenMove`) when a party member steps through. A real "open the door" / "pick the lock" trigger needs a door-event hook; it is ticketed through the reporter only when the dispatcher says.
- **Container tag dropped** (the module places no chests; Poisoned Lock binds to a locked door). Insistent Privacy Fence is `never`.
- Poisoned Dart Gallery's `minCells` is set in Task 1 from the routine's footprint (proposed 6 cells, 30 ft; the specifier's call).
- `dungeon-combat.mjs` is not touched. Agents never bump `module.json`. The generated graph block and `docs/dungeon-combat-clusters.md` are never edited.
- Architecture impact: a new data table and leaf; `docs/architecture.md` prose and `GROUPS` refreshed in the same merge (`update-architecture-docs`). Deployment impact: world reload (module scripts and data only).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| Hazard index row | `{ pack, id, name, level, traits }` from `api.findHazards` | `foundry-api.mjs:450` |
| Hazard actor | `system.details` (`isComplex`, `description`, `disable`), `system.actions`, item `system.description.value` | Task 1 |
| Door wall | `flags.pf2e-dungeon-crawl.dungeonDoorToRoomId`, `ds` (locked = `CONST.WALL_DOOR_STATES.LOCKED`), endpoints `x1..y2` | Task 1 |
| Room / edge rect | `{ gx, gy, gw, gh }` as `populateSlotTrap` receives | Task 1 |
| Corridor cells | `corridorTrapCandidateCells(edgeCells, rects)` rows `{ gx, gy }` | `dungeon-scene.mjs:196` |

## Review Focus

- A pit trap never lands in a 1-wide corridor and its token is 2x2; with no free 2x2 block the pit is not picked.
- A door-bound trap is never picked for a doorless site; a locked-door trap needs a locked door.
- The corridor pool excludes room-only traps; `never` is never picked; an empty filtered pool falls back as today.
- A pack update that changes a trap's text fails the ratchet instead of silently keeping a stale tag.
- The seeded RNG stays deterministic: the same seed and slot give the same trap and cell.
- A corridor shorter than Poisoned Dart Gallery's `minCells` never gets it.

## File Structure

- Create `data/trap-placement.json`, `data/schema/trap-placement.schema.json`, `scripts/trap-placement.mjs`, `tools/gen-trap-placement.mjs`.
- Modify `scripts/trap-library.mjs`, `scripts/dungeon-scene.mjs`, `docs/architecture.md`.
- Create `tests/trap-placement.test.mjs` (ratchet, validator, filter), extend `tests/trap-library.test.mjs`, create `tests/trap-placement-sites.test.mjs`.

### Task 1: Live reads (read-only; the ops-verifier does any live query in the zz scratch scope, `noRewards`, `holdAi`)

**Files:** none changed; findings go in the PR body.

- [ ] **Step 1:** Read each hazard's live shape listed in the table (`isComplex`, description, disable, actions) and confirm the 24 trap-tagged names match the pack (`ls ~/pf2e-data/packs/pf2e/hazards`, filter `traits.value` containing `trap`).
- [ ] **Step 2:** Read a door wall's flags and its mouth-cell position against the room rect, and the rects `populateSlotTrap` receives for a room and a corridor edge; confirm how a room's doors and locked doors are found at populate time (`dungeonDoorToRoomId` walls, `ds`).
- [ ] **Step 3:** Read the Poisoned Dart Gallery routine's footprint and set `minCells` (default 6) in the PR body.

### Task 2: The table, the loader and the ratchet

**Files:**
- Create: `data/trap-placement.json`, `data/schema/trap-placement.schema.json`, `scripts/trap-placement.mjs`, `tools/gen-trap-placement.mjs`
- Test: `tests/trap-placement.test.mjs`

**Interfaces:**
- Produces: `TRAP_TAGS: readonly string[]` (the 8 tags); `validateTrapPlacementTable(raw): { ok, entries, problems }`; `loadTrapPlacementTable(): Promise<void>`; `getTrapPlacementTable(): Map<string, Entry>`; `setTrapPlacementTable(entries)` (tests); `placementFor(hazard, table?): { tag, minCells? } | null` (null on a missing entry or a drifted hash, logged once); `trapDescriptionText(hazardDoc): string` (the description plus the action trigger texts hashed); `siteSatisfies(entry, site): boolean`.

- [ ] **Step 1: Write the failing tests** in `tests/trap-placement.test.mjs`:
  - `it("every trap-tagged hazard in the pack has an entry")` (reads `~/pf2e-data/packs/pf2e/hazards`)
  - `it("a changed pack text fails the hash ratchet")` (a clone with edited text)
  - `it("the validator rejects an unknown tag, a missing hash, minCells on a non-corridor tag")`
  - `it("siteSatisfies: door needs doors, lockedDoor needs lockedDoors, pit needs openRect of 2x2 and kind room, corridor needs kind corridor and minCells, room needs kind room, wallAdjacent needs a wall-adjacent cell, any always, never never")`
  - `it("placementFor returns null for a drifted hash")`
- [ ] **Step 2:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/trap-placement.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the leaf, the schema, `tools/gen-trap-placement.mjs` (reads the 24 hazards, prints the table with computed hashes from `descriptionHash`) and generate `data/trap-placement.json` with the tags above and the Task 1 `minCells`.
- [ ] **Step 4:** Rerun Step 2. Expected: PASS. Also run `tests/hazard-reactions.test.mjs` and the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`).
- [ ] **Step 5:** Commit `feat(#4138): trap placement tag table and ratchet`.

### Task 3: A site-filtered selectTrap

**Files:**
- Modify: `scripts/trap-library.mjs`
- Test: `tests/trap-library.test.mjs`

**Interfaces:**
- Consumes: `getTrapPlacementTable`, `siteSatisfies`.
- Produces: `selectTrap({ api, partyLevel, levelOffsetBias, rng, site })`; with `site`, entries whose tag the site does not satisfy (or with no table entry, or `never`) are dropped before the automatable preference.

- [ ] **Step 1: Write the failing tests** (made-up hazard names via `setTrapPlacementTable`, the existing `makeStubApi`):
  - `it("a door trap is never picked for a doorless site")`
  - `it("a locked-door trap needs a locked door")`
  - `it("the corridor pool excludes room-only traps")`
  - `it("a never trap is never picked")`
  - `it("an empty filtered pool returns null as today")`
  - `it("without a site the pool is unfiltered")`
  - `it("the same seed picks the same trap")`
- [ ] **Step 2:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/trap-library.test.mjs`. Expected: new cases FAIL.
- [ ] **Step 3: Implement** the filter in `selectTrap` (table loaded by the caller; `selectTrap` stays pure over `getTrapPlacementTable`).
- [ ] **Step 4:** Rerun Step 2. Expected: PASS.
- [ ] **Step 5:** Commit `feat(#4138): selectTrap filters by site`.

### Task 4: Placement by tag

**Files:**
- Modify: `scripts/dungeon-scene.mjs` (`populateSlotTrap` ~1451, the room caller ~2431, the corridor caller ~2212), `docs/architecture.md`
- Test: `tests/trap-placement-sites.test.mjs` (new)

**Interfaces:**
- Consumes: `placementFor`, `mouthTile`, `loadTrapPlacementTable`.
- Produces: `trapCellFor(placement, site, rng): { gx, gy, gw, gh } | null` (pure, exported from `trap-placement.mjs`: the cell and footprint for a tag); `populateSlotTrap` gains `site` in its options object.

- [ ] **Step 1: Write the failing tests** (live-shaped door walls, rects and corridor cells from Task 1):
  - `it("a seeded run places a door trap on a door's room-side mouth cell")`
  - `it("a pit is 2x2 on a free block and never in a corridor")`
  - `it("a wallAdjacent trap sits beside a wall")`
  - `it("a corridor trap keeps the 1x1 corridor cell; a corridor shorter than minCells never gets the gallery")`
  - `it("the room caller passes the room's doors and locked doors; the corridor caller passes kind corridor and its cell count")`
  - `it("no table loaded: placement is exactly today's")`
- [ ] **Step 2:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/trap-placement-sites.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `trapCellFor`, build `site` at both callers (the room's door walls and locked walls from the scene's `dungeonDoorToRoomId` walls and `ds`; `openRect` by scanning the rect for a free 2x2; corridor `corridorCells` from `corridorTrapCandidateCells`), pass it to `selectTrap`, and use `trapCellFor` for the spawn `originArea` and `tokenSize` (a `pit` overrides `trapFootprintSize`). Await `loadTrapPlacementTable()` before selecting.
- [ ] **Step 4:** Rerun Step 2 and Task 2/3's commands, plus `tests/trap-edge-id-state.test.mjs`, the `dungeon-scene` trap tests (`ls tests | grep -i "trap"`) and the scan guards. Expected: PASS.
- [ ] **Step 5:** Update `docs/architecture.md` prose and `GROUPS` for `trap-placement.mjs` (imports `npc-prose-table.mjs`'s `descriptionHash`; imported by `trap-library.mjs` and `dungeon-scene.mjs`).
- [ ] **Step 6:** Commit `feat(#4138): place traps by tag`.

## Gate

Targeted tests green; `test` green on the PR. Live check by the ops-verifier (zz scratch scope, `noRewards`, `holdAi`): generate a dungeon, a door-bound trap sits on a door mouth cell and fires when a party token steps there; a pit is a 2x2 token in a room. Deployment impact: world reload. PR body "Refs #4138, stays open" (no closing keyword). The ticket is not `1.0.0`.

## Self-review

- Spec coverage: data and hashes (Task 2), ratchet (Task 2), `selectTrap` site filter (Task 3), tag placement (Task 4), door-by-walking named limit, container tag dropped, `never` for the fence, Task 1 sets `minCells` and reads live shapes, architecture refresh.
- Spec vs code: `populateSlotTrap` takes one rect and picks the cell inside the spawn; the plan adds `trapCellFor` so the tag decides the cell and size, and the corridor caller's forced 1x1 stays for every tag but `pit`, which is not eligible in a corridor.
- Types: `placementFor`, `siteSatisfies`, `trapCellFor`, `getTrapPlacementTable` and `site` are named the same throughout.
- Proportion: one table, one leaf, two call-site changes.
