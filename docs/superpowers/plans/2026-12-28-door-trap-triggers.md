# Door Trap Triggers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A door-bound trap fires from its real rules trigger (the door opening, the seal broken from outside, a Pick a Lock attempt) instead of from a party token stepping on its mouth cell; Hammer Of Forbiddance keeps the walk trigger.

**Architecture:** #4138's `data/trap-placement.json` entries gain a `trigger` (`open | outsideOpen | pickLock | walk`) under the same hash pin and ratchet. Placement stamps the trap token with `trapDoorWallId`. A new leaf `scripts/door-trap-triggers.mjs` reacts to `updateWall` and to a Pick a Lock chat card, both wired by one-line call-throughs in `module.mjs`. `walkOverKinds` (`trap-combat.mjs:50`) reports no walk-over for the three event triggers. The post-decision part of `handleTrapTokenMove` (`trap-combat.mjs:626`, the `isTrigger` branch) is extracted into one helper both paths call, once-only through the existing `trapTriggered` flag.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-28-door-trap-triggers-design.md` (Refs #4140, #4138, #2311).

**Depends on:** #4138's code (plan PR #4141, code NOT on `main`: `scripts/trap-placement.mjs`, `data/trap-placement.json`, `trapCellFor` and the door-cell placement do not exist yet). The ticket carries `blocked` until it merges; the dispatcher unblocks it.

## Global Constraints

- **Mapping (trigger texts from each hazard's action item, pf2e 8.7.2):**
  - Electric Latch Rune: `open` ("A creature grasps the door latch directly or with a tool"), fired on door CLOSED to OPEN.
  - Hallucination Powder Trap: `open` ("The latch is opened or the tube is broken"; breaking the tube is a named limit).
  - Pharaoh's Ward: `outsideOpen` ("The seal on the tomb is broken from the outside"): CLOSED to OPEN with the opener on the side away from the trap's room (the specifier's call; an unknown side means any opener).
  - Hammer Of Forbiddance: `walk` ("attempts to enter through the entrance"): keeps #4138's mouth-cell walk trigger.
  - Poisoned Lock: `pickLock` ("tries to unlock or Pick the Lock"): a chat card whose `flags.pf2e.context.options` holds `action:pick-a-lock` (`pf2e.mjs:118329`) from a party actor within 5 ft of the linked locked door, fired before the check resolves; the module's own room-resolution unlock never fires it.
- **Who counts (the specifier's call, flagged for the owner):** the trigger creature is the party token that opened the door: the acting user's controlled or owned party token nearest the door within two squares. A GM open with no party token near fires nothing. A non-party creature opening it fires nothing and whispers the GM a "resolve by hand" card (as the walk trigger is party-only).
- **Link:** `trapDoorWallId` (the id of the door wall the trap sits on, a flag on the trap token in the module's scope, set when `populateSlotTrap` places a door trap). #4138's plan places the trap on the door's mouth cell but does not record the wall; this plan adds the stamp in Task 2. A door wall that cannot be found means the trap is not placed there (it is filtered out of the pool as `door` tags are when there is no door).
- **Once-only:** the existing `trapTriggered` actor flag; a disabled trap spends without effect, as today. Reset-on-shut for Pharaoh's Ward is a named limit.
- **Hook rules:** the `module.mjs` lines obey the module-load test (no `game` or socket reads at load; registration through `safeRegister`). The `updateWall` handler runs on the active GM client only, as `handleTrapTokenMove` does (`game.users?.activeGM?.isSelf`). `updateWall` carries the acting user id, not the token (Task 1 reads it); `module.mjs:1107` already remembers the previous door state in a map because `updateWall` cannot see it: reuse that, never a second map.
- **Named limits:** breaking the powder tube; grasping "with a tool" versus by hand; reset-on-shut for Pharaoh's Ward.
- Tests and fixtures use made-up names except where a hash-pinned pack name is the existing precedent. `dungeon-combat.mjs` is not touched. Agents never bump `module.json`. Generated docs are never edited.
- Architecture impact: a new leaf, hook wiring and changed imports; `docs/architecture.md` prose and `GROUPS` refreshed in the same merge. Deployment impact: world reload (module scripts and data only).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| `updateWall` args | `(wall, changes, options, userId)`; `changes.ds`; previous state from `module.mjs:1107`'s map | Task 1 |
| Pick a Lock card | `flags.pf2e.context.options` includes `action:pick-a-lock`; `speaker` token and actor | Task 1 (live card) |
| Trap token flags | `trapHazard`, new `trapDoorWallId`; actor flags `trapTriggered`, `trapDisabled` | `trap-combat.mjs`, Task 1 |
| Door wall | id, `ds` (`CONST.WALL_DOOR_STATES`), endpoints, face for the room-side test | #4138 Task 1 reads |
| Detection when walk is off | whether the proximity detection roll (`handleTrapTokenMove`'s else branch) still runs for a trap whose walk trigger is off | Task 1 |

## Review Focus

- Opening a door from inside the room does not fire Pharaoh's Ward; from outside it does; unknown side fires.
- A GM-only open with no party token near fires nothing; a non-party opener whispers the GM and does not fire.
- Stepping on the mouth cell fires none of the event traps and still fires Hammer Of Forbiddance.
- A second open of the same door does not fire again (`trapTriggered`); a disabled trap spends silently.
- The module's own room-resolution unlock (LOCKED to CLOSED) never fires Poisoned Lock; only a Pick a Lock card does.
- A Pick a Lock card from an actor more than 5 ft from the linked door fires nothing.
- A trap with no `trapDoorWallId` (an older scene) keeps today's walk behavior.
- The ratchet fails when a pack text changes or a `trigger` is missing.

## File Structure

- Modify `data/trap-placement.json`, `data/schema/trap-placement.schema.json`, `scripts/trap-placement.mjs` (validator, `triggerOf`), `tools/gen-trap-placement.mjs`, `scripts/dungeon-scene.mjs` (the stamp), `scripts/trap-combat.mjs` (`walkOverKinds`, the extracted helper), `scripts/module.mjs` (two call-throughs), `docs/architecture.md`.
- Create `scripts/door-trap-triggers.mjs`, `tests/door-trap-triggers.test.mjs`; extend `tests/trap-placement.test.mjs`.

### Task 1: Live reads (read-only; the ops-verifier does any live query in the zz scratch scope, `noRewards`, `holdAi`)

**Files:** none changed; findings go in the PR body.

- [ ] **Step 1:** Read the `updateWall` arguments including the user id, and how `module.mjs:1107`'s previous-state map is filled and consumed. Read a real Pick a Lock card's `flags.pf2e.context.options` and speaker.
- [ ] **Step 2:** Read whether the detection branch of `handleTrapTokenMove` still runs when the walk-over is off, and whether `classifyTrap(...).automatable` (which reads `walkOverKinds(...).walkOver`, `trap-combat.mjs:89`) should stay true for an event trap so `triggerTrap`'s strike and basic-save branches still run. Decide and record: the event traps keep `automatable` from the pure classification; only the walk-over decision changes.
- [ ] **Step 3:** Confirm #4138's merged placement code (`populateSlotTrap`, `trapCellFor`) and where it holds the door wall, so Task 2's stamp is one flag write on the spawned token.

### Task 2: The `trigger` field, the stamp and the shared firing helper

**Files:**
- Modify: `data/trap-placement.json`, `data/schema/trap-placement.schema.json`, `scripts/trap-placement.mjs`, `tools/gen-trap-placement.mjs`, `scripts/dungeon-scene.mjs`, `scripts/trap-combat.mjs`
- Test: `tests/trap-placement.test.mjs`, `tests/trap-combat-*.test.mjs`

**Interfaces:**
- Consumes: #4138's `placementFor`, `validateTrapPlacementTable`.
- Produces: `TRAP_TRIGGERS = ["open", "outsideOpen", "pickLock", "walk"]`; `triggerOf(hazardActor): string` in `trap-placement.mjs` (the entry's `trigger`, `"walk"` for a trap with no entry or a drifted hash); `fireTrap({ hazardToken, hazardActor, scene, mover: { actor, token, name }, deps }): Promise<void>` exported from `trap-combat.mjs` (the once-only flag set, the sound, the announcement, `triggerTrap`, `joinTriggeredHazard`, `markTrapSpent`, the unhide and the `onTripWire` reaction hook: exactly the body of `handleTrapTokenMove`'s `isTrigger` branch).

- [ ] **Step 1: Write the failing tests:**
  - `it("every entry has a trigger; the five door traps map as in the spec; a missing trigger fails the validator")`
  - `it("the ratchet covers trigger: a changed pack text fails")`
  - `it("fireTrap is once-only through trapTriggered and spends a disabled trap without effect")`
  - `it("handleTrapTokenMove's walk trigger behaves exactly as before through fireTrap")` (the existing `tests/trap-combat*.test.mjs` pass unchanged)
  - `it("walkOverKinds reports no walk-over for open, outsideOpen and pickLock traps and keeps it for walk traps")`
  - `it("populateSlotTrap stamps trapDoorWallId on a door trap's token")`
- [ ] **Step 2:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/trap-placement.test.mjs tests/door-trap-triggers.test.mjs` and the trap-combat tests (`ls tests | grep -i "^trap-combat"`). Expected: new cases FAIL.
- [ ] **Step 3: Implement** the `trigger` field (generator, schema, validator, JSON with the five mappings; every other entry is `walk`), `triggerOf`, `walkOverKinds` (a table-trigger other than `walk` makes `walkOver` false; the hazard-reaction kinds still apply), the extraction of `fireTrap` (a pure move of the branch, no behavior change), and the `trapDoorWallId` stamp in `populateSlotTrap`.
- [ ] **Step 4:** Rerun Step 2's commands plus `tests/hazard-reactions.test.mjs`, `tests/trap-edge-id-state.test.mjs` and the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5:** Commit `feat(#4140): trap trigger field, door link and a shared firing helper`.

### Task 3: The door and Pick a Lock triggers

**Files:**
- Create: `scripts/door-trap-triggers.mjs`
- Modify: `scripts/module.mjs` (two call-through lines), `docs/architecture.md`
- Test: `tests/door-trap-triggers.test.mjs`

**Interfaces:**
- Consumes: `triggerOf`, `fireTrap`, `isPartyActor`, `mouthTile`.
- Produces: `handleDoorTrapUpdate(wall, changes, previousDs, userId, deps = {}): Promise<void>` (the `updateWall` path: `open` and `outsideOpen`); `handleDoorTrapChat(message, deps = {}): Promise<void>` (the Pick a Lock path); `openerTokenFor(scene, wall, userId): TokenDocument | null`; `openerSide(wall, token): "inside" | "outside" | null`. Neither handler throws.

- [ ] **Step 1: Write the failing tests** (live-shaped fixtures from Task 1, made-up creature names):
  - `it("opening fires an open trap linked to that wall")` (Electric Latch and Hallucination shapes)
  - `it("Pharaoh's Ward fires from outside, not from inside; an unknown side fires")`
  - `it("a Pick a Lock card within 5 ft of the linked locked door fires Poisoned Lock; farther does not")`
  - `it("the module's own LOCKED to CLOSED unlock fires nothing")`
  - `it("a GM open with no party token near fires nothing; a non-party opener whispers the GM")`
  - `it("stepping on the mouth cell fires none of the event traps and does fire the walk trap")`
  - `it("once-only holds across a second open; only the active GM client acts")`
  - `it("a trap with no trapDoorWallId is untouched")`
- [ ] **Step 2:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/door-trap-triggers.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the leaf; add the one-line call-through in the existing `updateWall` hook (`module.mjs:1115`, using the previous-state map it already keeps) and one `Hooks.on("createChatMessage", ...)` beside the hazard-reaction ones (`module.mjs:1922`), both through `safeRegister` style the file already uses.
- [ ] **Step 4:** Rerun Step 2 and Task 2's commands plus `tests/module-load-safety.test.mjs`, `tests/combat-module-cycles.test.mjs` and the scan guards. Expected: PASS.
- [ ] **Step 5:** Update `docs/architecture.md` prose and `GROUPS` for `door-trap-triggers.mjs` (imports `trap-combat.mjs`'s `fireTrap`, `trap-placement.mjs`; imported by `module.mjs`).
- [ ] **Step 6:** Commit `feat(#4140): door-bound traps fire from their real triggers`.

## Gate

Targeted tests green; `test` green on the PR. Live check by the ops-verifier (zz scratch scope, `noRewards`, `holdAi`): a generated door trap does not fire when a token steps on its mouth cell, fires when the door opens, and Poisoned Lock fires on a Pick a Lock card beside its locked door. Deployment impact: world reload. PR body "Refs #4140, stays open" (no closing keyword). The ticket is not `1.0.0`.

## Self-review

- Spec coverage: `trigger` field and ratchet (Task 2), `trapDoorWallId` (Task 2), the leaf with both hooks (Task 3), walk-off (Task 2), shared helper (Task 2), who-counts rule (Global Constraints, Task 3 tests), named limits, live reads (Task 1).
- Spec vs plan: the spec says #4138 stamps `trapDoorWallId`, but #4138's plan places the trap without recording the wall, so the stamp is added here (Task 2 Step 3).
- Spec vs code: `classifyTrap`'s `automatable` reads `walkOverKinds(...).walkOver` (`trap-combat.mjs:89`), so turning the walk-over off would also make an event trap non-automatable and skip `triggerTrap`'s strike branch; Task 1 Step 2 settles keeping `automatable` from the pure classification.
- Types: `triggerOf`, `fireTrap`, `handleDoorTrapUpdate`, `handleDoorTrapChat` and `trapDoorWallId` are named the same throughout.
- Proportion: one table field, one extraction, one leaf.
