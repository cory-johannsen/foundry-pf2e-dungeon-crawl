# Walking on Water and Water Sprint Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (#3258) Creatures that can walk on water (the `walkOnWater` flag, Water Stride, Water Glide, an active or constant Water Walk) treat water as ordinary ground in land-mode movement, and the Bog Strider's Water Sprint (3 actions: Stride up to three times in a straight line across smooth water, then a single Strike) is offered as a hash-pinned reviewed row.

**Architecture:** A pure `walksOnWater(actor)` in a new `scripts/water-walking.mjs`. `terrain-modes.mjs`'s `buildCellCost` lifts the `water` bar from the `land` mode for such an actor only. The Water Sprint row uses the existing move grammar (`repeat: 3`, `straightLine: true`, end-of-move Strike) plus one new field `overWaterOnly: true`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, JSON tables, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-surface-water-movement-design.md` (Refs #3258 and #2809, both stay open as trackers).

## Global Constraints

- Refs #3258, #2809, stay open: no closing keyword anywhere.
- "Up to three times, per what period" has no answer: it is three Strides inside one use of the 3-action activity. Nothing is tracked across uses.
- The terrain change is gated: a `land` move for a `walksOnWater` actor treats `water` as ordinary ground (normal cost, not difficult). Lava, chasms, climbable and forbidden stay barred; "other liquids" is read as water only and lava damage is not modelled. Every other creature's table and `MODE_RULES` are unchanged (`MODE_RULES` stays frozen; the gate lives in `buildCellCost`).
- `walksOnWater(actor)` is true for: the `flags.pf2e-dungeon-crawl.walkOnWater` flag (set by `npc-summon.mjs`); a passive item pinned by slug and `descriptionHash` (Water Stride: Bog Strider, Ore Louse; Water Glide: Quoppopak, Quoppopak Mummy; a changed text turns it off); an active Water Walk spell effect or a constant Water Walk spell entry matched by slug (Danava Titan, Rusalka, Gogiteth, Riekanoy, Davik Nettles; Seldeg's Phantom Steed's "can walk on water" is the same ability). Marvelous Mount's heightened "can walk on water" has an end-of-turn condition the module does not model: it stays off (PR note for the reporter).
- The Water Sprint row is reviewed and pinned by name, `descriptionHash` and cost 3, Bog Strider only. `overWaterOnly: true` means every square of the line must be water with no difficult terrain ("smooth water"); when the line cannot be drawn the ability is not offered (fail closed). A creature with passive Water Stride may also Stride across water normally; the sprint is the three-Stride version with the Strike.
- `scripts/dungeon-combat.mjs` is frozen (#2388): no edit there beyond a one-line call site if one is unavoidable, followed by the source-pin tests.
- Agents never bump `module.json`.
- Architecture impact: new `scripts/water-walking.mjs` imported by `terrain-modes.mjs` (or its caller); refresh `docs/architecture.md` prose and GROUPS in the same PR with the `update-architecture-docs` skill (never the generated Mermaid block); run the cycle and export-pin guards.
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Passive abilities | items `type: "action"`, `system.actionType.value: "passive"`, text in `system.description.value` | same | pack: Bog Strider Water Stride (passive), Water Sprint (action, 3 actions) |
| Speeds | `system.attributes.speed.otherSpeeds` entries `{ type, value }` | same | Task 1 Step 1 read-only live query |
| Water Walk | an effect item or a spell entry with slug `water-walk` | spell in a spellcasting entry | Task 1 Step 1 |
| Terrain context | the plain `{ kinds, difficulty, zones }` object `terrainAt` produces, `kinds` a Set including `"water"` | n/a | `buildCellCost` in `terrain-modes.mjs` |
| Flag | `actor.getFlag("pf2e-dungeon-crawl", "walkOnWater")` boolean | n/a | `npc-summon.mjs` ~203 |

Fixtures give a live Bog Strider with Water Stride, one whose Water Stride text changed (no water walking), a token over water, and the pack shape.

## Review Focus

- A creature without any water-walking source still cannot cross water: its cost for a water cell stays `Infinity` in land mode.
- A changed Water Stride or Water Glide text (different hash) turns walking on water off rather than guessing.
- A water-walker still cannot cross lava, a chasm or a forbidden zone; water with difficult-terrain zones over it keeps its extra cost for a normal Stride.
- Water Sprint is not offered when any square of the straight line is land, difficult or blocked, or when there is no creature to Strike at the end; it is offered at most once per turn of 3 actions.
- A swimmer or flyer is unaffected (the gate is the `land` mode only).

---

### Task 1: `walksOnWater` and the gated terrain rule

**Files:**
- Create: `scripts/water-walking.mjs`
- Modify: `scripts/terrain-modes.mjs` (`buildCellCost`: when `mode === "land"` and `walksOnWater(actor)`, ignore `water` in the `blockedBy` test and in the difficult-terrain test), `docs/architecture.md` (prose and GROUPS)
- Test: `tests/water-walking.test.mjs` (create), `tests/terrain-modes.test.mjs`, `tests/terrain-modes-levels.test.mjs`, `tests/terrain-modes-enemy-only.test.mjs`

**Interfaces:**
- Consumes: `descriptionHash` (`npc-prose-table.mjs`), `MODULE_ID`, the `buildCellCost(terrainContext, mode, actor, elevation, opts)` signature (unchanged).
- Produces: `WATER_PASSIVES` (frozen list of `{ name, descriptionHash }` for Water Stride and Water Glide, hashes derived from the pf2e 8.7.2 pack text); `walksOnWater(actor) -> boolean` (pure; never throws; false for a missing actor).

- [ ] **Step 1: Live check, read-only (ops-verifier, zz scratch scope).** On a zz Bog Strider and a zz creature under Water Walk (spell effect and a constant entry), report the item slugs and types the module sees (`water-walk`), and that the flag form set by a summon reads as a boolean. Record in the test header; adjust the slug match to what is live.
- [ ] **Step 2: Write the failing tests.** `walksOnWater`: true for the flag; for an item matching each pinned passive by name and hash; for a `water-walk` effect and a constant spell entry; false for a changed text, for no source, for a missing actor. `buildCellCost`: a land-mode water cell costs 1 (not Infinity, not difficult) for a water-walker and stays Infinity for anyone else; lava, chasm and forbidden stay Infinity for the walker; swim and fly modes are unchanged for both; a walker over water with a difficult zone pays the zone's extra.
- [ ] **Step 3: Run** `npx vitest run tests/water-walking.test.mjs tests/terrain-modes.test.mjs tests/terrain-modes-levels.test.mjs tests/terrain-modes-enemy-only.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 4: Implement** `water-walking.mjs` and the gated branch in `buildCellCost` (read the `blockedBy` handling first; do not change `MODE_RULES`); refresh the architecture docs with the `update-architecture-docs` skill.
- [ ] **Step 5: Run** the four files, the cycle and export-pin guards and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3258): creatures that walk on water cross it in land mode` (Refs #3258, #2809, stay open).

### Task 2: The Water Sprint row and `overWaterOnly`

**Files:**
- Modify: the move-ability schema and table that carry `repeat`, `straightLine` and an end-of-move Strike (start from `tests/fixtures/npc-move-ability-slice.json` line ~546, where Water Sprint currently has `expected: null`, and `scripts/npc-move-parse.mjs` / `scripts/npc-move-save.mjs` / `data/npc-move-save-abilities.json`; the builder reads which path an end-Strike move such as an existing reviewed entry takes and adds the row there), the plan-time line check where straight-line moves are drawn (where `straightLine` is read), `tests/fixtures/npc-move-ability-slice.json` (Water Sprint's `expected` becomes the new row)
- Test: `tests/water-sprint.test.mjs` (create), `tests/npc-move-parse-coverage.test.mjs`, `tests/npc-move-save-table.test.mjs` (or the table test of the path chosen), `tests/agent-candidates-npc-move.test.mjs`

**Interfaces:**
- Consumes: Task 1's `walksOnWater`; the existing `repeat`, `straightLine` and end-Strike grammar.
- Produces: a reviewed, hash-pinned Water Sprint entry (name "Water Sprint", cost 3, the pack text's `descriptionHash`, `modes: ["land"]`, `speedFactor: 1`, `repeat: 3`, `straightLine: true`, an end-of-move Strike, `overWaterOnly: true`); the field validated as a boolean wherever the move object is validated (default false, so no other entry changes); `lineIsAllWater(terrainContext, cells) -> boolean` (true only when every cell is water with no difficult terrain), used when planning the line.

- [ ] **Step 1: Write the failing tests:** the entry loads with no validation problems and matches the live-shaped Bog Strider item by name and hash (a changed text matches nothing); `overWaterOnly` rejects a non-boolean; `lineIsAllWater` is false for any land, difficult or blocked cell and true for a clean water line; the ability is offered to a Bog Strider with a foe at the end of a clean water line and not otherwise (no water, a land square in the line, no foe, fewer than 3 actions); the move runs three Strides then one Strike through the existing executor; every other entry's behaviour is unchanged (existing tests stay green).
- [ ] **Step 2: Run** the four files. Expected: the new cases FAIL.
- [ ] **Step 3: Implement** the field, the validation, the line check and the row.
- [ ] **Step 4: Run** the four files, the whole-`scripts/` scan guards, and every test that `readFileSync`s `dungeon-combat.mjs` if it was touched, through the flock. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#3258): Bog Strider's Water Sprint` (Refs #3258, #2809, stay open).

### Gate

World reload needed (Deployment impact). The architecture-doc check from Task 1 passes. After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set: places a zz Bog Strider across a water terrain area from a zz target and confirms it crosses the water by Stride and uses Water Sprint with the end Strike, that a zz creature without a water-walking source does not cross, and that lava stays barred for the Bog Strider. The worker makes no live writes. File requests for the reporter after the code merges (not before): Marvelous Mount's heightened "can walk on water" with its end-of-turn condition, and lava damage for "other liquids". The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3258, #2809, stay open".

## Self-review

- Spec coverage: `walksOnWater` sources and the pinned passives (Task 1), the gated land rule (Task 1), the Water Sprint row and `overWaterOnly` with fail-closed line (Task 2), the out-of-scope Marvelous Mount for the reporter (Gate), architecture refresh (Task 1).
- The row's storage path is left to the builder (spec: "where the hash table lives") with the starting fixture named.
- Types: `walksOnWater`, `WATER_PASSIVES`, `lineIsAllWater` and `overWaterOnly` are defined in the task that produces them.
