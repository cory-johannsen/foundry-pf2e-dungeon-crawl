# Telekinetic Swarm Trap: Per-Part State for the Parts Mechanism Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Telekinetic Swarm Trap (level 12) runs as a reviewed routine: three cloud tokens each Move up to 200 ft toward a designated creature, Strike it, and grow the damage by 1d12 per round up to 4d12+10; a destroyed cloud is rebuilt first (starting damage, no growth that turn); only a GM-disabled decoration is lost.

**Architecture:** Extend the #3451 parts mechanism (`scripts/hazard-parts.mjs`): a `parts.lostWhen: "disabled"` row field, a per-part token flag `hazardPartState { extraDice, targetId, home }`, two new `perPart` steps (`rebuild`, `grow`), `damageDice: "extra"` on a nested `trigger`, a `towardDesignated` move direction and a `designated` trigger target; the pure state, designation and rebuild logic goes in a new leaf `scripts/hazard-part-state.mjs`; `hazard-turn.mjs` gets small dispatch edits.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-telekinetic-swarm-trap-design.md` (Refs #3581, #3451, #3447, #3452, #3251).

**Depends on:** nothing unmerged: #3451's `hazard-parts.mjs`, #3447's `hazard-routine-move.mjs` and #3452's reset are on `main`.

## Global Constraints

- **Text (pf2e 8.7.2, Telekinetic Swarm Trap, level 12; read from the pack, never memory):** three decorations on one actor, AC 33, hardness 22, 88 HP per telekinetic cloud; one Strike `Objects` +24, 2d12+10 bludgeoning. Routine (9 actions): each decoration uses 3 actions per turn and the trap loses 3 actions per disabled decoration; a decoration's actions are move the cloud up to 200 ft, Strike, or add objects (+1d12, max 4d12+10; at max it does nothing with that action). A destroyed cloud: "the decoration instead spends its first action to create a new cloud of objects inside the room (using the starting damage value) and then its second and third actions to have the cloud move and attack." Agitate: creatures in the room at trigger become the targets "even if they leave or others enter"; "Each decoration targets a different creature if possible"; a target at least 1 mile away ceases to be one and the decoration designates a new target. Disable (Thievery DC 27 / DC 32, Dispel Magic) stays with the GM.
- **A part is one cloud token** (unlinked, own 88 HP, as the Mannequins). A decoration is lost only when the GM flags its token `hazardPartDisabled`: `parts.lostWhen: "disabled"` makes `isPartLive` ignore 0 HP for this row (default unchanged: lost at 0 HP or disabled). A cloud at 0 HP still costs nothing: the rebuild spends its first action.
- **Per-part state** in one token flag `hazardPartState` = `{ extraDice: 0|1|2, targetId: string|null, home: { x, y } }`; `home` is the token's position when the hazard joined (its decoration's place). Read with `token.getFlag(MODULE_ID, "hazardPartState")` (never from an update diff: a v14 `unsetFlag` is a ForcedDeletion object there); written with one `setFlag`.
- **New perPart steps:** `{ action: "rebuild" }` runs first and only when the cloud is at 0 HP: restores the token actor to 88 HP (its `system.attributes.hp.max`), clears the defeated state, moves the token to `home`, resets `extraDice` to 0 and uses the part's first action; the part's `grow` is then skipped that turn (one action budget: rebuild + move + Strike, 3 actions). `{ action: "grow" }` adds 1 to `extraDice` up to 2 (damage 2d12+10 to 4d12+10); at the cap it does nothing. A normal turn's order: move, Strike, grow (3 actions).
- **`trigger`'s `damageDice: "extra"`:** the Strike rolls the base damage plus `extraDice` d12. Task 1 reads how the Strike runner takes its damage live (`triggerTrap` calls `rollStrikeDamage(strike, { target, outcome })` = `strike.damage()` / `strike.critical()`) and fixes the override before Task 3: the preferred route injects `deps.rollDamageOverride(strike, { formula, type }, outcome, combatant, target)` (the `rollStrikeDamageOverride` of `combat-leaves.mjs:2971`, which doubles on a critical) from `hazard-turn-runtime.mjs` so `trap-combat.mjs` imports nothing new; the row pins `parts.damage: { base: "2d12+10", die: "d12", type: "bludgeoning", maxExtra: 2 }` from the pack text (a changed pack text disables the row through its hash).
- **Designated target kind:** `move` gets `direction: "towardDesignated"` (up to the step's `feet`, 200 here; the path planner `nearestDirection(token, [theCreature], grid)` is reused with the one designated creature) and `trigger` gets `targets: "designated"` (the part's designated creature, only when within 5 ft reach after the move; otherwise no Strike, no substitute). `PART_TRIGGER_TARGETS` gains `designated`.
- **Designation:** at `joinHazard` time the creatures in the hazard's module room (`hazardAreaFor`) become the trap's target set (stored as the anchor token flag `hazardTargetSet`, an array of combatant token ids); each part is assigned one round-robin in token-id order, a different creature each when there are enough. A target is dropped when it is defeated or 1 mile (5,280 ft by `scene.grid.distance` units, `feetBetween`) or more from the trap; the part then takes another member of the set not already taken, else any member. An empty set hands over to #3452's deactivate-and-reset (10 minutes after no targets).
- **Stays with the GM:** the disable checks, the counteract, which decoration is disabled. Auto-placing part tokens (#3688), a disable control (#3689) and random spawn (#3690) are out of scope: the GM places three tokens in one module room, as the Mannequins row requires.
- `dungeon-combat.mjs` is not touched. Source-pin tests `readFileSync` `hazard-turn.mjs` and `hazard-parts.mjs`: run them after edits. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| part token | an UNLINKED token (`actorLink` false); `token.actor` a synthetic actor of the same hazard actor (`actor.id` equal); HP at `token.actor.system.attributes.hp.value` / `.max` | `hp` of the base actor | hazard-parts.mjs:6-8 |
| part flags | `token.getFlag(MODULE_ID, "hazardPartDisabled")` boolean; `hazardPartState` object (new) | n/a | hazard-parts.mjs:41 |
| combatants | `combat.combatants` Collection (`Array.from`); a part is passed to steps as `{ id, name, actor, token, isDefeated:false }` | n/a | hazard-parts.mjs runPerPart |
| Strike | `hazardActor.system.actions` entries `{ type: "strike", ready, variants[], damage(), critical() }` | n/a | trap-combat.mjs:219-250 |
| damage roll | `strike.damage({ target, createMessage })` resolves a `DamageRoll`; `DamageRoll` class from `CONFIG.Dice.rolls` | n/a | strike-damage.mjs, combat-leaves.mjs:2971 |
| distance | `scene.grid.distance` feet per square, `scene.grid.size` pixels; token `x`, `y`, `width`, `height` in squares | n/a | hazard-turn.mjs routineTargets |
| room | `roomTileOf(scene, token)` / `hazardAreaFor` (module room Tile) | n/a | hazard-area.mjs |

## Review Focus

- Each part Moves toward its own designated creature, Strikes only that creature when in reach after the move, and grows to the cap; a cloud at the cap does nothing with its third action.
- A destroyed cloud is rebuilt first with the starting damage (extraDice 0), then moves and Strikes without growing; a disabled decoration costs its 3 actions and nothing else runs for it.
- A cloud at 0 HP is NOT lost (`lostWhen: "disabled"`), while the Mannequins row still loses a part at 0 HP.
- Designation gives different creatures to different parts; a target 1 mile (5,280 ft) away or defeated is replaced; an empty target set resets the hazard (#3452).
- Fewer or more than three tokens, a changed hash, an unreadable HP, or a missing `home` leaves the row a GM card.
- The Strike's crit doubles the extra dice too (one roll, not two).
- The Mannequins row and every other row behave exactly as before (existing tests unchanged).

## File Structure

- Create `scripts/hazard-part-state.mjs`, `tests/hazard-part-state.test.mjs`, `tests/hazard-turn-swarm.test.mjs`.
- Modify `scripts/hazard-parts.mjs`, `scripts/hazard-routine-move.mjs` (the `towardDesignated` direction), `scripts/hazard-turn.mjs` (dispatch, `joinHazard` designation, `designated` target), `scripts/trap-combat.mjs` (the damage override seam), `scripts/hazard-turn-runtime.mjs` (inject `rollDamageOverride`), `data/hazard-routines.json`, `tests/fixtures/hazard-routine-audit.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Read the live Strike damage path and the part shapes

**Files:** none (read-only; the result is a ticket comment and a PR-body note).

- [ ] **Step 1: Read-only live check** (the ops-verifier or a read-only REST query; no writes): on a scratch Telekinetic Swarm Trap actor with three unlinked tokens in a module room, read `actor.system.actions` for the `Objects` Strike (its `variants`, whether `strike.damage()` accepts a formula override or extra dice parameter, and the live `DamageRoll` terms of the base roll), the three tokens' `actor.system.attributes.hp` (88 per token, not shared), `token.actorLink`, and the Telekinetic cloud item names. Decide and record: (a) the preferred `rollDamageOverride` route (a literal `(2d12+10+Nd12)[bludgeoning]` formula doubled on a critical by `doubleOnCrit`), valid when the live base damage is exactly 2d12+10 bludgeoning with no extra rule-element dice; (b) otherwise the extra dice rolled as a second `DamageRoll` added to the strike roll's terms. Task 3 implements the recorded choice.

### Task 2: The per-part state leaf and the new step kinds

**Files:** Create `scripts/hazard-part-state.mjs`, `tests/hazard-part-state.test.mjs`; Modify `scripts/hazard-parts.mjs`, `scripts/hazard-routine-move.mjs`; Test extend `tests/hazard-turn-parts.test.mjs`.

**Interfaces:**
- Produces: `PART_STATE_FLAG = "hazardPartState"`, `TARGET_SET_FLAG = "hazardTargetSet"`; `readPartState(token): { extraDice, targetId, home } | null`; `writePartState(token, state): Promise<void>` (one `setFlag`); `growState(state, max = 2): state` (pure; returns the same shape, `extraDice` capped); `needsRebuild(token): boolean` (HP at or below 0); `rebuildPart(token, state): Promise<{ rebuilt: boolean }>` (restores HP to max, clears defeated, moves to `home`, resets `extraDice`); `designateTargets(parts, targetSet, { scene, trapToken, taken }): Map<tokenId, targetTokenId>` (round-robin; drops defeated and 1-mile targets, falls back to any member); `isFarAway(scene, trapToken, targetToken, miles = 1): boolean`; `partsRowProblems` gains `parts.lostWhen` (only `"disabled"`) and `parts.damage { base, die, type, maxExtra }`; `validatePerPartStep` accepts `rebuild`, `grow` and `trigger.damageDice: "extra"` / `targets: "designated"`; `validateMoveStep` accepts `direction: "towardDesignated"` only inside a perPart.

- [ ] **Step 1: Write the failing tests** (unlinked hazard actor, three unlinked tokens, live-shaped synthetic part actors, `getFlag` live and plain `flags` variants): `growState` 0 to 1 to 2 and stays 2; `readPartState` returns null for a token with no flag; `needsRebuild` true at 0 HP; `rebuildPart` restores 88, moves to `home`, resets `extraDice`; `designateTargets` with three creatures gives three different ones, with two creatures reuses one, drops a defeated creature and one at 5,280 ft (`scene.grid.distance` 5, `size` 100: 1056 squares), and falls back to any member when none is free; `isPartLive` with `lostWhen: "disabled"` keeps a 0-HP token and drops a flagged one, while the default row still drops a 0-HP token; `validatePerPartStep` accepts the new kinds and rejects `rebuild` with extra fields, `grow` outside a perPart, an unknown `damageDice`; `partsRowProblems` rejects `lostWhen: "never"` and a missing `damage.base` when a step uses `damageDice: "extra"`; `validateMoveStep` rejects `towardDesignated` outside a perPart.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-part-state.test.mjs tests/hazard-turn-parts.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (imports nothing from Foundry or `dungeon-combat.mjs`) and the validation and `isPartLive` (`isPartLive(token, { lostWhen })`, `liveParts` and `actionBudget` taking the row's option) changes; `hazard-routine-move.mjs`: `MOVE_DIRECTIONS` gains `towardDesignated`, whose `runMoveStep` branch uses `deps.designated` (the one creature) with the existing `nearestDirection`; none designated or unreachable posts the existing "no creature to head for" line.
- [ ] **Step 4: Run to verify pass:** the same files plus `tests/hazard-turn-move.test.mjs` and `tests/hazard-turn-routine.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3581): per-part state, rebuild and grow steps for the parts mechanism"`.

### Task 3: Run the steps, the designated target, the damage and the row

**Files:** Modify `scripts/hazard-parts.mjs` (`runPerPart`), `scripts/hazard-turn.mjs` (`joinHazard`, `routineTargets`, dispatch), `scripts/trap-combat.mjs`, `scripts/hazard-turn-runtime.mjs`, `data/hazard-routines.json`, `tests/fixtures/hazard-routine-audit.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`; Test `tests/hazard-turn-swarm.test.mjs`, extend `tests/hazard-routine-audit.test.mjs`.

- [ ] **Step 1: Write the failing tests** (the real pack Telekinetic Swarm Trap actor shape with three unlinked tokens in a module room, creatures as combatants; `trigger` and `rollDamageOverride` injected as spies; `moveToken` a spy): each part Moves toward its own designated creature (the spy receives each part's own token and a path of at most 200 ft), Strikes it when within 5 ft after the move and not otherwise, and grows by 1 die per round to `extraDice` 2, and the Strike's damage override carries `(2d12+10+<extraDice>d12)` formula; a cloud at the cap runs move and Strike and nothing for the grow; a destroyed cloud is rebuilt first (HP 88, at `home`, `extraDice` 0), then moves and Strikes without growing; a disabled decoration runs nothing and the action budget drops by 3; a part at 0 HP is not dropped; the hazard with two creatures designates two of them to different parts and the third part shares; a target 5,280 ft away is replaced; an empty target set triggers #3452's reset; fewer than three tokens, a changed `descriptionHash` and an unreadable HP leave the row a GM card (`hazardTurn` returns `{ ran: false }` with the GM card); the Malevolent Mannequins row's existing tests are unchanged; `joinHazard` stores `hazardTargetSet` and each part's `hazardPartState.home` once.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/hazard-turn-swarm.test.mjs tests/hazard-routine-audit.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** `runPerPart` dispatches `rebuild` and `grow` (state read and written through the leaf, one `setFlag` per part per turn), passes the part's designated creature as `deps.designated` to the move and `routineTargets(..., "designated")` for the trigger (adds the `designated` branch to `routineTargets`, reading the part state's `targetId` among the live combatants and requiring 5 ft reach); the nested trigger with `damageDice: "extra"` passes `{ extraDice }` to `deps.trigger`; `trap-combat.mjs` `triggerTrap` uses the route recorded in Task 1 through `deps.rollDamageOverride` when `deps.extraDice > 0` (no behaviour change otherwise); `joinHazard` writes the target set and each part's initial state (designation and `home`); the row (hash from the pack text by `npc-prose-table.mjs descriptionHash` in a throwaway script, never typed): `parts: { count: 3, name: "Telekinetic Cloud", lostWhen: "disabled", damage: { base: "2d12+10", die: "d12", type: "bludgeoning", maxExtra: 2 } }`, step `perPart` with `[rebuild, move 200 towardDesignated, trigger designated damageDice extra, grow]`, reviewer line citing the pack text and this plan; `hazard-routine-audit.json` moves the trap from `gmCard` to `entered`.
- [ ] **Step 4: Run to verify pass:** the two files, `tests/hazard-turn-*.test.mjs`, `tests/hazard-action-trigger.test.mjs`, `tests/trap-combat*.test.mjs`, `tests/hazard-reset*.test.mjs`, the `hazard-turn.mjs` / `hazard-parts.mjs` source-pin tests (`grep -ln "hazard-turn.mjs\|hazard-parts.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: the new leaf imported by `hazard-parts.mjs` and `hazard-turn.mjs` (no cycle: the leaf imports nothing), the #3451 prose extended, `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Commit** `git commit -m "feat(#3581): the Telekinetic Swarm Trap routine"`.

### Task 4: Live check

**Files:** none.

- [ ] **Step 1: Ops-verifier (zz scratch scope, `noRewards`, `holdAi`):** a scratch trap with three tokens in a module room and two scratch creatures: the trap's turn moves each cloud toward its designated creature, Strikes those in reach and grows; after the third round the damage is 4d12+10; destroying one cloud makes it rebuild at its home next turn with 2d12+10; flagging a token disabled costs 3 actions; with no creatures left the hazard resets.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 4); the ticket goes to `verification`.

## Self-review

- Spec coverage: `lostWhen: "disabled"` and the per-part flag (Task 2); `rebuild` and `grow` and the one-action budgeting (Tasks 2-3); `damageDice: "extra"` after the live read (Tasks 1, 3); `towardDesignated` and `designated` and the Strike only at the designated creature in reach (Tasks 2-3); designation, the 1-mile drop and the empty-set reset (Tasks 2-3); the row, hash and audit move (Task 3); the live read first (Task 1); all spec tests (Task 3).
- Found beyond the spec: hazard `move` plans cardinal directions with `nearestDirection`, so `towardDesignated` reuses it with a one-creature list rather than a new path planner; the Strike runner rolls damage by `strike.damage()`, so the extra dice need the override route Task 1 fixes (the existing `rollStrikeDamageOverride` is injected, not imported, to keep `trap-combat.mjs` cycle-free); the row must carry its own base formula because the Strike's live damage has no per-part parameter.
- Left to code reads at implementation: the Task 1 route, the exact `joinHazard` edit lines, and the reviewer text.
- Types: `hazardPartState`, `hazardTargetSet`, `readPartState`, `writePartState`, `growState`, `needsRebuild`, `rebuildPart`, `designateTargets`, `isFarAway`, `lostWhen`, `towardDesignated`, `designated` are named the same in every task.
