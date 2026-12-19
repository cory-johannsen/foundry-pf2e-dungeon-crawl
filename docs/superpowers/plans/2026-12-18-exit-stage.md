# Taljjae's Exit Stage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a Taljjae stat block (the eight in the pack) is reduced to 0 Hit Points and has its reaction, it keeps 1 HP with no Wounded, teleports to an empty square within 30 feet that is farthest from enemies, and breaks one of its masks (recorded on the #2130 cycle record).

**Architecture:** A new `reducedToZero` reaction row `exit-stage` (kind `exitStage`, policy `always`, priority 8) pinned by `descriptionHash`, handled by the existing #959 death-reaction machinery: `collectDeathReactionOptions` (`combat-leaves-4.mjs` ~2201) gets one branch that offers it when the pin holds, and `executeDeathReaction` (`dungeon-combat.mjs` ~5886) gets one `else if` calling a new module `scripts/exit-stage.mjs`, which holds all the logic with injected collaborators (a frozen `EXIT_STAGE_CORE`). The caller already treats `{ cancelled: true }` as "defeat cancelled" (`runDeathReactions` ~6524), so Exit Stage returns it like Ferocity's `executeFerocity` (`combat-leaves-3.mjs` ~1755) but without `increaseCondition("wounded")`. `dungeon-combat.mjs` gets only the call-through line and the import (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-exit-stage-design.md`. Refs #2458, #1931, #2130.

## Global Constraints

- **Pin:** Exit Stage, hash `1f0d8cb8e4e01f`, a reaction (`system.actionType.value: "reaction"`), traits primal, teleportation; on all eight Taljjae stat blocks (the plain Taljjae and the seven masks: Beast, General, Grandmother, Hermit, Hero, Nobleman, Wanderer, level 18). Pack text: "**Trigger** Taljjae is reduced to 0 Hit Points **Effect** Taljjae retains 1 Hit Point and teleports to an empty space within 30 feet. One of its masks remains behind and is broken." A changed text disables the row.
- **Reaction:** spends the reaction for the round (`markReactionUsed`, already done by `executeDeathReaction`); never offered when the reaction is already used (the shared gate in `collectDeathReactionOptions`). A second drop to 0 in the same round (no reaction left) leaves Taljjae defeated.
- **1 HP, no Wounded:** `actor.update({ "system.attributes.hp.value": 1 })`. The text does not give Wounded, so none is added (unlike Ferocity).
- **Teleport (the spec's call, an owner-review point):** within 30 feet = 6 squares (Chebyshev, the module's distance reading for the #932 teleport); a destination is an empty square in bounds that is not forbidden and has a clear line from where Taljjae stands (the same checks `planNpcTeleport` makes, `combat-leaves-4.mjs` ~3500); among those, the one that maximizes the distance to the nearest enemy; ties: the shorter jump, then the straighter jump, then grid position (so it is deterministic). The move is `token.update({ x, y }, { teleport: true })` as `walkLeapMove` does (a plain update is wall-collision constrained, #141), then `followSwallowed`. No empty square: it still keeps 1 HP and breaks the mask, and a GM note says it could not move.
- **Which mask breaks (the spec's call, an owner-review point):** in order of preference (1) an unbroken mask already removed this cycle (`record.wornThisCycle` members that are unbroken and not the worn one), (2) any other unbroken mask it is not wearing, (3) the mask it is wearing. Ties: the pack's order (`MASK_NAMES`). Recorded with `markActorMaskBroken(actor, mask)` (`change-characters.mjs` ~60). Once every mask is broken nothing more breaks; the card says so and a GM note records it. The plain Taljjae (no worn mask yet): `record.worn` is null, so the rule picks (1)/(2) from the unbroken masks it holds; none held: nothing breaks (GM note).
- **Masks it holds:** `masksOf(items)` (`change-characters-logic.mjs`), the mask items the actor carries (live shape below).
- **Display:** a chat card naming the destination square and the broken mask, with the GM note when applicable.
- **Left out:** a player choosing the mask; removing the broken mask's equipment from the token (the cycle record is the source of truth).
- Runtime change (`scripts/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2458, stays open; after the last task merges the ticket goes to `verification`. **Depends on #2130 (at `verification`, its code is merged: `markActorMaskBroken` exists on `main`).**

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| Exit Stage item | `type: "action"`, `system.actionType.value: "reaction"`, hash `1f0d8cb8e4e01f` | `reactionItemsFor(actor)` finds reaction items by the row's `match`; Task 1 Step 1 prints the item's `type`, `actionType`, `actions.value` (null) on a live Taljjae |
| change-characters record | n/a | flag `pf2e-dungeon-crawl.changeCharacters` = `{ worn, wornThisCycle, broken, uses, slots }`: `broken` and `wornThisCycle` are Arrays of mask item names (`Taljjae's Mask (The X)`); `readRecord(actor)` normalises it; Task 1 Step 1 prints one from a live Taljjae that has changed characters |
| masks held | mask items | `masksOf(actor.items)` over the live `EmbeddedCollection` (`itemList` handles `.contents`); names match `MASK_NAMES` |
| token position | n/a | `token.x`, `token.y` pixels (top-left), `token.width` squares; cells are `tokenCell(token, gridSize)` `{ gx, gy }`; `combat.scene.grid.size` |
| HP | `system.attributes.hp` `{ value, max }` | derived; a write to `value` is accepted (as Ferocity's is) |
| reaction used | combat flag | `getReactionUsed(combat, combatantId, round)` (existing) |

Type branches: with and without a worn mask; an empty or full set of broken masks; a free square or none; the plain Taljjae versus a masked one.

## Review Focus

- A drop to 0 leaves Taljjae at 1 HP with no Wounded and cancels the defeat (Task 1).
- The preferred mask breaks in the stated order, and nothing breaks once all are broken (Task 1).
- The teleport destination is empty, within 30 feet, and the farthest from enemies; with none it still keeps 1 HP and breaks the mask with a GM note (Task 2).
- A changed text or an already-used reaction means the row is not offered, and a second drop in the round leaves it defeated (Task 3).
- A mask already recorded broken is not recorded twice (Task 1).

## Wiring-red and mutation requirement

- **Wiring red:** Task 3's wiring test drives the real `runDeathReactions` path (the damage seam) with a Taljjae fixture whose HP drops to 0, a free square and two enemies; it must **fail** while the row, the option branch or the executor branch is absent, asserting 1 HP, the new position and the broken mask.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** adding Wounded (Task 1); picking the worn mask first (Task 1); picking the nearest square instead of the farthest (Task 2); dropping `{ teleport: true }` (Task 2); removing the hash pin (Task 3).

---

### Task 1: The mask rule and the executor

**Files:**
- Create: `scripts/exit-stage.mjs` (`EXIT_STAGE_PIN = { name: "Exit Stage", descriptionHash: "1f0d8cb8e4e01f" }`, `isExitStageItem(item)` (type action, name, `actionType.value === "reaction"`, hash), `chooseBrokenMask(record, masks) -> string | null`, `executeExitStage(combat, reactor, item, core) -> Promise<{ cancelled: true }>` which sets 1 HP, plans and performs the teleport through `core.planDestination` and `core.teleport`, records the mask through `core.markMaskBroken`, posts the card and the GM note)
- Test: `tests/exit-stage.test.mjs` (new)

**Interfaces:**
- Consumes: `masksOf`, `MASK_NAMES`, `readRecord`/`markActorMaskBroken` (injected as `core`), `descriptionHash` from `npc-prose-table.mjs`.
- Produces: `core = { planDestination(combat, combatant, rangeSquares) -> {gx,gy} | null, teleport(combat, combatant, cell) -> Promise<boolean>, readRecord(actor), markMaskBroken(actor, mask), postCard(html), gmNote(html) }` (injected, so the module imports no combat code).

- [ ] **Step 1 (live gate, worker, read-only):** on a live Taljjae print the Exit Stage item (`type`, `actionType`, hash), one `changeCharacters` record after a Change Characters, and `masksOf(actor.items)`. Record on the ticket.
- [ ] **Step 2: Write the failing tests** (compendium-shaped and live-shaped records and items): `isExitStageItem` true for the real item and false for a changed text; `chooseBrokenMask` follows the order (wornThisCycle unbroken first, then other unbroken not worn, then the worn one), ties in `MASK_NAMES` order, null when all are broken, null for the plain Taljjae with no masks held; `executeExitStage` sets HP 1 and adds no Wounded, calls `teleport` with the planned cell, calls `markMaskBroken` once with the chosen mask, returns `{ cancelled: true }`; with `planDestination` null it still sets HP and breaks the mask and calls `gmNote` once; all masks broken: HP and teleport only, GM note. Run `npx vitest run tests/exit-stage.test.mjs`: FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2458): Exit Stage rule and executor`.

---

### Task 2: The destination

**Files:**
- Modify: `scripts/combat-leaves-4.mjs` (export a `planFarthestTeleport(combat, combatant, rangeSquares)` beside `planNpcTeleport`, ~3500: the same candidate loop, bounds, occupancy, forbidden-cell and sight-line checks, scoring by the distance to the **nearest enemy** (`combatantOpponents`) descending, then jump, straightness, `gy`, `gx`; if the refactor is cleaner, extract the shared candidate loop into one helper both functions call; `planNpcTeleport`'s results must not change)
- Modify: `scripts/exit-stage.mjs` (`EXIT_STAGE_CORE`: the real `planDestination` = `planFarthestTeleport`, `teleport` = the `walkLeapMove` pattern with `{ teleport: true }` and `followSwallowed`)
- Test: `tests/exit-stage-destination.test.mjs` (new), `tests/npc-teleport-plan.test.mjs` or the existing `planNpcTeleport` test (`git grep -l planNpcTeleport tests`; run unchanged)

- [ ] **Step 1: Write the failing tests:** on a small grid fixture with two enemies, the chosen cell is empty, within 6 squares and has the greatest nearest-enemy distance; an occupied or forbidden square or one with no line is never chosen; ties break as specified; no free square returns null; the existing `planNpcTeleport` tests are unchanged. Run `npx vitest run tests/exit-stage-destination.test.mjs`: FAIL.
- [ ] **Step 2: Implement.** **Step 3: Run to verify they pass.** PASS.
- [ ] **Step 4: Commit** `feat(#2458): the farthest-square teleport`.

---

### Task 3: The reaction row, wiring and live check

**Files:**
- Modify: `scripts/npc-reactions.mjs` (the `exit-stage` row in `REACTION_DEFS` after Self-Destruct: `id: "exit-stage"`, `label: "Exit Stage"`, `match: /^Exit Stage$/i`, `triggers: ["reducedToZero"]`, `kind: "exitStage"`, `priority: 8`, `policy: always`), `scripts/combat-leaves-4.mjs` (`collectDeathReactionOptions`: `else if (def.kind === "exitStage") { if (!isExitStageItem(item)) continue; options.push({ reactor, def, ctx: { item } }); }`), `scripts/dungeon-combat.mjs` (`executeDeathReaction`: `else if (def.kind === "exitStage") result = await executeExitStage(combat, reactor, ctx.item, EXIT_STAGE_CORE);` plus the import; **those lines only**, #2388), `docs/architecture.md` via `update-architecture-docs` (the new file and its importers)
- Test: `tests/exit-stage-wiring.test.mjs` (new), `tests/npc-reactions-death.test.mjs` (neighbour: `git grep -l collectDeathReactionOptions tests`, run unchanged)

- [ ] **Step 1: Write the failing wiring test** (the wiring-red requirement): a Taljjae fixture hit to 0 through the real damage seam is left at 1 HP, moved, one mask recorded broken, reaction used; a second drop the same round leaves it defeated; a changed-text item is not offered. Run: FAIL before Tasks 1 to 3, PASS after.
- [ ] **Step 2: Add the row and the two branches; refresh the architecture docs;** run each mutation once by hand and note on the ticket.
- [ ] **Step 3 (live gate, worker, owner-confirmed for any Foundry write):** a Taljjae (a masked one after a Change Characters) is reduced to 0 on a test scene: it stands at 1 HP without Wounded, has teleported within 30 feet to the farthest empty square, one mask is in `changeCharacters.broken`, and the card names both. Record on the ticket.
- [ ] **Step 4: Commit** `feat(#2458): Exit Stage reaction`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2458, stays open"). Do not hand-bump `module.json`.

---

## Gate

- **Architecture impact:** one new `scripts/` file (`exit-stage.mjs`) imported by `dungeon-combat.mjs`; Task 3 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 3 Step 3.
- **Owner-review points:** (1) the mask preference order and the farthest-square teleport (the spec's calls; the text leaves both open); (2) the row has no table of reviewed values (a pinned reaction, so the umbrella rows rule does not apply); (3) "within 30 feet" read as 6 squares Chebyshev.
- **Ordering:** `dungeon-combat.mjs` seam beside the other open plans' branches and `combat-leaves-4.mjs`'s teleport planner: run one at a time. Depends on #2130's code, which is on `main`.

---

## Changes at execution (#2458)

- **`EXIT_STAGE_CORE` and `planFarthestTeleport` live in a new leaf `scripts/exit-stage-core.mjs`**, not in `combat-leaves-4.mjs` / `exit-stage.mjs`: `exit-stage.mjs` stays pure (no combat imports), and `combat-leaves-4.mjs` only gains the `isExitStageItem` branch (#2388). `planNpcTeleport` is untouched, so its results cannot change; `planFarthestTeleport` repeats its candidate checks (bounds, occupancy, forbidden cells, sight line).
- **Step 0 against the pack:** all eight Taljjae stat blocks carry Exit Stage with hash `1f0d8cb8e4e01f`, a reaction, traits primal and teleportation (`tests/fixtures/exit-stage-slice.json` is the real item).
- **Neighbour tests updated:** `tests/npc-reactions.test.mjs` (the row list, the kinds, the #959 death-reaction ids) and `tests/damage-taken-direct-writes.test.mjs` (the one new HP put-back, classified like Ferocity's).
- **Card text** is localised (`PF2EDC.Dungeon.Combat.ExitStage.*` in `lang/en.json`); the GM note is a whisper (`whisperGmContent`).
- Mutations run (7 of 7 plus 8 more, all killed): Wounded added, worn mask first, removed-this-cycle ignored, hash pin removed, mask not broken when it could not move, nearest square, occupancy, sight line, bounds, range, `{ teleport: true }` dropped, executor branch, option branch, row.
- Task 3 Step 3 (the live gate) is the ticket's `verification` check.
