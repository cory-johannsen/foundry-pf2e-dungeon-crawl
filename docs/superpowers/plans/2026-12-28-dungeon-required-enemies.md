# Dungeon Required Enemies Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The GM lists creatures on the Start Dungeon form and each appears in a combat room, `count` times in total across the dungeon, budgeted through the room's XP cap with an over-budget warning, remainders carried down the stairs of a multi-level dungeon.

**Architecture:** Reuse #1222's pin machinery (`scripts/encounter-pins.mjs`: `normalizePins`, `pinnedXp`, `fillerCap`, `mergePinsIntoRoster`; the `pickCreature` dialog in `creature-picker-dialog.mjs`). A new pure leaf `scripts/required-creatures.mjs` builds a deterministic seeded plan `requiredByRoom: { roomId: pins[] }` at run creation, stored in run state. `populateSlotEncounter` (`dungeon-scene.mjs:1288`) hands the room's pins to `generateEncounter` (`encounter-generator.mjs:576`), which on the single-force path (`skipThemeDialog`) subtracts their XP from the cap, runs the generator for the rest and merges the pins. `dungeon-combat.mjs` is not touched.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, Handlebars/lang, vitest.

**Spec:** `docs/superpowers/specs/2026-12-28-dungeon-required-enemies-design.md` (Refs #4147, #1222, #93, #95).

**Depends on:** nothing unresolved (#1222's pins, #93 and #95 code are on `main`).

## Global Constraints

- **Ticket corrections:** there is no `api.generateEncounter`; the option belongs on `generateEncounter` and `startDungeonRun` (`scripts/ui/dungeon-app.mjs:480`). There is no reroll in a dungeon (#93); a room re-runs only through the build retry and combat recovery.
- **List:** `requiredCreatures`, normalised by `normalizePins` (10 distinct, 20 per creature). The Start form gets a "Required enemies" list and a Pick creature button reusing #1222's dialog and pin rows (`encounter-forces-dialog.mjs` `pinRowsHtml`, the `pickCreature` call at ~872); pins bypass the theme traits (as #1222 decided).
- **Scope:** the whole dungeon. Each listed creature appears in a combat room, `count` times in total, not in every room. Room-by-room assignment is a named limit.
- **Assignment** (`required-creatures.mjs`, pure, seeded): each pin goes to the combat room with the most headroom left (room cap from `effectiveRoomBias` (`dungeon-scene.mjs:1948`), `xpCeilingTierForDepth` and `xpBudget`, `encounter-roster.mjs:88, 101`); the highest-level pin goes to the boss room first. A pin that fits no room's cap goes to the roomiest room anyway and warns. The plan is fixed in run state, so a retry or combat recovery rebuilds the same room with the same pins and never double-places one.
- **Budget:** pins are charged with `pinnedXp` and the generator gets `fillerCap(cap, pinnedXp)`; a pin over budget spawns and warns the GM (the existing `PinOverBudget` message); an unresolvable pin is skipped with the existing `PinUnresolved` warning; nothing is silently dropped.
- **Multi-level (#95):** the plan covers the first level's combat rooms; pins that do not fit carry down the stairs link block (`dungeon-levels.mjs` `makeLevelsBlock`, built per level) to the next level; a remainder left after the last level warns the GM (the specifier's call, flagged for the owner).
- **No combat rooms:** a level with none warns on the Start form before building.
- **Named limits:** per-room assignment; reordering pins across rooms mid-run; the single-force path keeps the Friend, Twins and Lurker extras as today.
- Tests and fixtures use made-up creature names (the repo is public). `dungeon-combat.mjs` untouched. Agents never bump `module.json`. Generated docs are never edited.
- Architecture impact: a new leaf and changed imports; `docs/architecture.md` prose and `GROUPS` refreshed in the same merge. Deployment impact: world reload (module scripts, lang and templates).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| Pin | `{ pack, id, name, level, count }` | `normalizePins` |
| Run state | `createRun` (`dungeon-runner.mjs:230`) keeps `traits, excludeTraits, environment, difficulty`; gains `requiredByRoom` and `requiredRemainder` | Task 1 |
| Room cap | the generator's cap for `depthBias` equals `xpBudget(xpCeilingTierForDepth(bias), partySize)` | Task 1 |
| Level link block | `levels: { levelIndex, levelCount, parentSceneId, childSceneId, partyLevel, roomCount, ... }` | `dungeon-levels.mjs`, Task 1 |
| Rooms | `rooms[]` with `id`, `kind` (`combat`, `safe_entry`, ...), `isGoal`, rank | `buildRoomSequence` |

## Review Focus

- The same seed and pin list give the same plan; a retry of a room reuses its stored pins and never places one twice.
- A pin whose XP exceeds the room cap spawns with the over-budget warning; a pin of level far above the party still spawns.
- A pin that no longer resolves in the compendium is skipped with a warning and the rest of the plan stands.
- No combat rooms, one combat room (all pins there), or more pins than rooms.
- A boss room takes the highest-level pin first; a non-boss-capable dungeon without a boss room still places every pin.
- A multi-level dungeon carries the remainder; the last level warns on a leftover.
- The stand-alone builder (forces, no `requiredCreatures`) is byte-for-byte unchanged.

## File Structure

- Create `scripts/required-creatures.mjs`, `tests/required-creatures.test.mjs`, `tests/required-creatures-generate.test.mjs`.
- Modify `scripts/encounter-generator.mjs`, `scripts/dungeon-scene.mjs`, `scripts/dungeon-runner.mjs`, `scripts/dungeon-levels.mjs`, `scripts/ui/dungeon-app.mjs`, the Start form template and `lang/en.json`, `docs/architecture.md`.

### Task 1: Live reads (read-only; the ops-verifier does any live query in the zz scratch scope, `noRewards`, `holdAi`)

**Files:** none changed; findings go in the PR body.

- [ ] **Step 1:** Read the live cap the dungeon path gives `generateEncounter` for a combat room (`depthBias` set, `skipThemeDialog`) and confirm it equals `xpBudget(xpCeilingTierForDepth(bias), partySize)` (`encounter-generator.mjs:331` `caps`), so the plan's headroom and the generator's cap agree. Record where the Start form is rendered (`dungeon-app.mjs` ~1533, its template) and how `startDungeonRun`'s arguments flow into `createRun`.
- [ ] **Step 2:** Read the stairs link block shape and where a lower level's `createRun` receives it, to place the `requiredRemainder` carry.

### Task 2: The plan leaf

**Files:**
- Create: `scripts/required-creatures.mjs`
- Test: `tests/required-creatures.test.mjs`

**Interfaces:**
- Consumes: `normalizePins`, `pinnedXp`, `xpFor` (`encounter-roster.mjs`), the seeded rng used in `dungeon-scene.mjs` (`splitmix32`, `seedFromString`).
- Produces: `planRequiredCreatures({ pins, rooms, partyLevel, partySize, difficulty, seed, caps }): { byRoom: Record<string, Pin[]>, remainder: Pin[], warnings: { kind: "overBudget" | "noCombatRoom", pin?: Pin, roomId?: string }[] }` (pure, deterministic; `caps(room)` is injected so the leaf imports no Foundry code); `splitPin(pin, n): [Pin, Pin | null]`.

- [ ] **Step 1: Write the failing tests:**
  - `it("assigns every pin deterministically for a seed")`
  - `it("the highest-level pin goes to the boss room first")`
  - `it("a pin goes to the room with the most headroom left")`
  - `it("a pin that fits no cap goes to the roomiest room and warns overBudget")`
  - `it("a count above the number of rooms spreads across rooms; leftovers that fit nowhere become the remainder")`
  - `it("no combat rooms: empty plan, noCombatRoom warning, all pins in the remainder")`
  - `it("the plan never places more than count of a creature in total")`
- [ ] **Step 2:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/required-creatures.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the two exports. Greedy by descending level; ties by seeded order; headroom is `cap(room) - pinnedXp(already assigned)`.
- [ ] **Step 4:** Rerun Step 2. Expected: PASS.
- [ ] **Step 5:** Commit `feat(#4147): the required-creatures plan`.

### Task 3: Budget, state and the generator

**Files:**
- Modify: `scripts/encounter-generator.mjs`, `scripts/dungeon-scene.mjs`, `scripts/dungeon-runner.mjs`, `scripts/dungeon-levels.mjs`
- Test: `tests/required-creatures-generate.test.mjs`

**Interfaces:**
- Consumes: `planRequiredCreatures`, `mergePinsIntoRoster`, `fillerCap`.
- Produces: `generateEncounter({ ..., requiredCreatures = [] })` (on the single-force path the pins are charged to the cap, the generator gets the filler, `mergePinsIntoRoster` adds them; ignored on the dialog path); `populateSlotEncounter(..., { requiredCreatures })`; `createRun({ ..., requiredCreatures = [] })` stores `requiredByRoom` and `requiredRemainder` in run state; the level link block carries `requiredRemainder` to the next level's `createRun`.

- [ ] **Step 1: Write the failing tests** (live-shaped run state, made-up creatures, stubbed `getGenerator`):
  - `it("generateEncounter charges the pins to the room cap and passes the filler to the generator")`
  - `it("an over-budget pin spawns and warns; an unresolvable pin is skipped with the existing warning")`
  - `it("a retry reuses the stored plan and never double-places a pin")`
  - `it("the remainder carries to the next level; the last level warns on a leftover")`
  - `it("the stand-alone builder with forces and no requiredCreatures is unchanged")`
  - `it("a level with no combat rooms warns before building")`
- [ ] **Step 2:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/required-creatures-generate.test.mjs tests/encounter-pins.test.mjs` (find `ls tests | grep -i "encounter-pin\|generate-encounter"`). Expected: new cases FAIL.
- [ ] **Step 3: Implement:** the plan is built once in `createRun` (the cap function from Task 1's read), stored in state; `buildPopulateAndUnlockGraphNode` passes `state.requiredByRoom[room.id]` to `populateSlotEncounter`; `generateEncounter` applies the pins on the single-force path with the #1222 calls; the link block carries the remainder.
- [ ] **Step 4:** Rerun Step 2 plus the existing encounter-generator, dungeon-runner and dungeon-levels tests (`ls tests | grep -i "encounter-gen\|dungeon-runner\|dungeon-levels\|dungeon-scene"`) and the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5:** Commit `feat(#4147): required creatures reach the room generator`.

### Task 4: The Start form

**Files:**
- Modify: `scripts/ui/dungeon-app.mjs` (~1533 form read, `startDungeonRun` ~480), the Start form template, `lang/en.json`, `docs/architecture.md`
- Test: `tests/dungeon-start-required-enemies.test.mjs` (new)

**Interfaces:**
- Consumes: `pickCreature`, `pinRowsHtml`, `normalizePins`.
- Produces: `startDungeonRun({ ..., requiredCreatures })` passes the normalised list to `createRun`; the form's "Required enemies" group (rows, count, remove, Pick creature) with lang keys under `PF2EDC.Dungeon.RequiredEnemies`.

- [ ] **Step 1: Write the failing tests:**
  - `it("the form reads the required-enemies rows into a normalised list")`
  - `it("startDungeonRun hands the list to createRun")`
  - `it("a form with no required enemies starts exactly as today")`
  - `it("a dungeon with no combat rooms shows the Start-form warning")`
- [ ] **Step 2:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/dungeon-start-required-enemies.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the group by reusing #1222's row builder and picker, the lang keys and the read in the start handler.
- [ ] **Step 4:** Rerun Step 2 and Task 3's commands. Expected: PASS.
- [ ] **Step 5:** Update `docs/architecture.md` prose and `GROUPS` for `required-creatures.mjs` (imports `encounter-pins.mjs` and the seeded rng; imported by `dungeon-runner.mjs`).
- [ ] **Step 6:** Commit `feat(#4147): the Required enemies list on the Start form`.

## Gate

Targeted tests green; `test` green on the PR. Live check by the ops-verifier (zz scratch scope, `noRewards`, `holdAi`): start a dungeon with a made-up-free real creature pinned, the creature appears in a combat room, a room retry does not duplicate it, and an over-budget pin warns. Deployment impact: world reload. PR body "Refs #4147, stays open" (no closing keyword). The ticket is not `1.0.0`.

## Self-review

- Spec coverage: naming and form (Task 4), whole-dungeon scope and assignment (Task 2), stored seeded plan and retry (Task 3), budget and warnings (Task 3), multi-level carry (Task 3), no combat rooms warning (Tasks 2 and 4), named limits.
- Spec vs code: `createRun` is where run state is built but the plan needs the room list and caps, both available there (`buildRoomSequence` runs in `createRun`); the cap function is injected so the leaf stays pure.
- Types: `planRequiredCreatures`, `requiredByRoom`, `requiredRemainder` and `requiredCreatures` are named the same throughout.
- Proportion: one pure leaf, one parameter threaded through four calls, one form group.
