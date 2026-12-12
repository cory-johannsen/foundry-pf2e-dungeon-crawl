# Punishing Momentum and Shoving Shield Wall Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Model Punishing Momentum (Bloom Wyvern, Minognos-Ushad, Bloodwing: a half-Speed Fly carrying the creature Grabbed by Powerful Dive this turn and dropping it at the end, or a stinger Strike at +2) and Shoving Shield Wall (Arboreal Copse: a Stride with 5d6 basic Fortitude DC 25 path damage that carries a creature that fails the save for the rest of the Stride). Treasure Dive is #2217, out of scope.

**Architecture:** Three new optional carry-table fields: `requires` (an event-log predicate list, the #1688 vocabulary), `dropAtEnd` (the carry ends at the movement's end and the creature lands there) and a `pathDamage` block with `carryOnFailure`. Punishing Momentum is a carry `action` row offering a Fly carry candidate plus a stinger Strike candidate; Shoving Shield Wall is a carry `action` row whose descriptor reuses #1388's `plan.pathDamage` walk and tows failed-save creatures.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-punishing-momentum-and-shield-wall-design.md` (Refs #1864, stays open).

## Global Constraints

- pf2e 8.7.2. Punishing Momentum, 1 action: "Requirements The wyvern Grabbed a creature this turn using Powerful Dive. Effect The wyvern can Fly at half Speed while holding the creature in its claws, carrying that creature along with it and dropping it at the end of its movement. Alternatively, the wyvern can Strike the creature with its stinger with a +2 circumstance bonus." One text per creature family (pronouns differ), so up to three rows, each pinned by `descriptionHash`.
- Shoving Shield Wall, 2 actions (Arboreal Copse, a troop): "Strides. All enemies whose square the copse begins in or passes through during their movement take 5d6 bludgeoning damage (Fortitude DC 25, basic). On a failed saving throw, the arboreal copse carries the creature along on their shields, moving them in the same distance and direction for the rest of their Stride." Troop segments (HP thresholds, troop movement) are not modelled, as for the other troop abilities.
- The requirement is read from the #1688 event log (`scripts/creature-events.mjs`) and fails closed: a missing or unreadable log means the ability is not offered.
- Falling damage on the drop is #1868's; until it lands the creature lands with no fall damage, and the table note records that limit.
- Foundry 14 only. Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. The plan PR itself is docs-only and does not bump.
- "Refs #1864, stays open"; no closing keyword even negated. The ticket goes to `verification` after merge.

## Review Focus

- Punishing Momentum offered only when the creature Grabbed something with Powerful Dive this turn AND that creature is still grabbed by it; not offered on the next turn, after Escape, or with an empty or malformed log (Task 2).
- The Fly carry moves at half Speed, the creature lands at the movement's end with the grab and the Grabbed condition removed, and a disrupted or zero-length move still releases cleanly (Task 2).
- The stinger Strike is offered alongside the Fly option, not instead of it, takes a +2 circumstance bonus to the attack roll only, and targets only the held creature (Task 2).
- Shield Wall: one shared damage roll, one basic Fortitude save per enemy on the path, allies untouched ("enemies"), a creature not on the path untouched (Task 3).
- A failed save tows the creature the same distance and direction for the rest of the Stride; a success does not; a blocked square (wall, occupied) stops the creature short and does not throw; a creature that is Immobilized or Grabbed elsewhere is not towed (Task 3).
- A critical failure takes double damage as basic saves do and is towed like a failure (Task 3).
- Malformed new fields are rejected at load, the rest of the table loads (Task 1).

## Planner findings

- **Neither ability exists in code today.** `Shoving Shield Wall` appears nowhere in `scripts/`, `data/` or the fixtures, and the move parser (`npc-move-parse.mjs`) has no "begins in or passes through" clause, so the ability is not offered. The carry table is the only reviewed place a move ability with a rider is authored, so both go there. Punishing Momentum is listed in `tests/fixtures/npc-carry-ability-slice.json` under `excluded` ("damage and carry-push (#1864)").
- **The table has no requirement field.** Carry rows are gated only by a live grab (`carryActionDescriptor`, `dungeon-combat.mjs:17302`). Task 1 adds an optional `requires: [predicate]` validated by `predicateProblems` (`creature-events.mjs:194`) and evaluated in the descriptor builder from `getCreatureLog(combat, combatant.id)` (`:242`). The existing predicate types are `lastActionWas`, `usedAbilityRecently` and `heldCreatureTookDamage`. `usedAbilityRecently` matches only `kind === "ability"` events (`:156-170`), while a Powerful Dive move is logged by `kindOf` (`:30`) as `move` (`npcMove`). Task 2 Step 1 is a gate that reads what event Powerful Dive actually writes (`recordCreatureEvent` in `applyAgentDecision`) and, if it is `move`, adds an optional `kind` field to `usedAbilityRecently` (default `"ability"`, so every existing table row is unchanged) rather than guessing.
- "Grabbed this turn using Powerful Dive": the event proves the use; the grab record (`currentGrabTarget(combat, combatant)`, `dungeon-strike-riders.mjs`) proves the creature is still held; both are required.
- Path damage is `rollSharedDamageAndSaves` through `applyPathDamage` (`dungeon-combat.mjs:18696`, `~18720`), invoked for a plan's `pathDamage` after the walk (`:~18864`). `affectedCreaturesAlongPath` (`npc-move-parse.mjs:435`) takes `feet` (`"adjacent"` or a number); a creature whose square the copse "begins in or passes through" is `feet: 0`, i.e. a gap of zero (confirm that `feet: 0` includes a footprint overlap and not only adjacency; if not, use `"adjacent"` and note it).
- `rollSharedDamageAndSaves` returns `results: [{ targetId, outcome, text }]`, which carries the outcome the tow needs; the damage helper itself is not changed.
- Towing a non-grabbed creature is new: `finishCarry` (`:~17430`) and `carryDestination` work from a grab record and the carrier's start cell. Task 3 adds a small `towCreature` that moves each failed-save creature by the carrier's remaining displacement from the point of contact, one square at a time, stopping at the first blocked square (use the same `isFree`/wall/forbidden-cell checks `finishCarry` builds, factored into a helper both call).
- Serialize with #1862, #1863 (same carry table, fixture, `npc-carry.mjs` validation and `dungeon-strike-riders.mjs`) and #1865 (grab store shape), and #1868 (fall damage on the drop) if in flight.

---

### Task 1: The new carry-table fields, the rows and the fixture

**Files:**
- Modify: `scripts/npc-carry.mjs` (`entryProblems` `:22-47`)
- Modify: `data/npc-carry-abilities.json` (the Punishing Momentum rows, the Shoving Shield Wall row, the `note`)
- Modify: `tests/fixtures/npc-carry-ability-slice.json`
- Test: `tests/npc-carry.test.mjs`

**Interfaces:**
- Produces: optional entry fields, all validated by `validateCarryTable` with a problem naming the field:
  - `requires: Predicate[]` (non-empty array; each passes `predicateProblems` from `creature-events.mjs`; only on `kind: "action"`).
  - `dropAtEnd: boolean` (only with `mode` including `"fly"`).
  - `strikeOption: { limb: string, circumstanceBonus: positive integer }` (an alternative Strike candidate; only on `kind: "action"`).
  - `pathDamage: { formula: dice string, type: string, save: "fortitude"|"reflex"|"will", dc: positive integer, carryOnFailure: boolean }` (only on `kind: "action"`).
  A Shield Wall row needs no `conditions` (it carries creatures without a grab condition), so `conditions` becomes optional when `pathDamage.carryOnFailure` is true and stays required otherwise.

- [ ] **Step 1: Write the failing tests** in `tests/npc-carry.test.mjs`: the shipped table loads with no problems; the Punishing Momentum rows (one per distinct 8.7.2 text, `heldBy` the real actor lists: Bloom Wyvern, Minognos-Ushad, Bloodwing) have `speedFraction: 0.5`, `mode: "fly"`, `dropAtEnd: true`, `strikeOption: { limb: "stinger", circumstanceBonus: 2 }` and a `requires` of the Powerful Dive predicate from Task 2's gate; the Shoving Shield Wall row has `pathDamage: { formula: "5d6", type: "bludgeoning", save: "fortitude", dc: 25, carryOnFailure: true }`, `mode: "stride"`, `speedFraction: 1`; each malformed variant (empty `requires`, an unknown predicate type, `dropAtEnd` on a stride-only row, `strikeOption.circumstanceBonus: 0`, `pathDamage.dc: "x"`, `pathDamage` on a passive row) fails with its field name; the fixture moves Punishing Momentum from `excluded` to `entries`.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-carry.test.mjs` FAIL.
- [ ] **Step 3: Implement** the validation and author the rows from the real items (`~/pf2e-data/packs/pf2e`; grep `Punishing Momentum` and `Shoving Shield Wall`; hash with `descriptionHash`). Update the `note` (drop the "abilities that deal damage are excluded" wording for these, and record the no-fall-damage limit).
- [ ] **Step 4: Run to verify they pass.** `npx vitest run tests/npc-carry.test.mjs tests/npc-carry-vocabulary.test.mjs tests/npc-carry-move.test.mjs` PASS.
- [ ] **Step 5: Commit** `feat(#1864): requires, dropAtEnd, strikeOption and pathDamage on carry rows` (Refs #1864, stays open).

---

### Task 2: Punishing Momentum

**Files:**
- Modify: `scripts/creature-events.mjs` (only if the gate says so: an optional `kind` on `usedAbilityRecently` and in `predicateProblems`)
- Modify: `scripts/dungeon-combat.mjs` (`carryActionDescriptor` `:17302`: honour `requires`; the move vocabulary builder: add the stinger Strike entry; `finishCarry` caller: `dropAtEnd`)
- Test: `tests/npc-carry-move.test.mjs`, `tests/npc-carry-vocabulary.test.mjs`, `tests/creature-events.test.mjs`, a new `tests/npc-punishing-momentum.test.mjs`

**Interfaces:**
- Consumes: Task 1's fields; `getCreatureLog`, `usedAbilityRecently`; `currentGrabTarget`.
- Produces: `carryRowGates(combat, combatant, entry) -> boolean` (pure-ish): true when every `requires` predicate holds against the creature's log (fail closed on a missing log or a thrown predicate). The descriptor builder returns null when it is false. `dropAtEnd` rows: after `finishCarry` places the creature, `releaseGrab(combat, combatant)` runs (Grabbed removed, record cleared; `settleCarry` restores elevation). The stinger option is a separate move-strike candidate (Stride-free: a Strike against the held creature) built from `strikeOption`, with `circumstanceBonus` added to the attack roll through the same extras channel `rollAndApplyStrikeAtVariant` already takes for a charge bonus.

- [ ] **Step 1 (gate): read what Powerful Dive logs.** Run the existing test harness for a Powerful Dive execution (`grep -rn "Powerful Dive" tests/`) or read `recordCreatureEvent`/`kindOf` and record in a comment: the event `kind` and `name` for a Powerful Dive that grabbed its target. If it is `move`, add the optional `kind` field to `usedAbilityRecently` (`creature-events.mjs:156`, default `"ability"`) and to `predicateProblems`, with tests; the row's predicate is then `{ type: "usedAbilityRecently", name: "Powerful Dive", window: "turn", kind: "move" }`. If the event does not record that the grab happened, the requirement also needs the grab record from `currentGrabTarget` (always checked) and the plan proceeds with that.
- [ ] **Step 2: Write the failing tests:** offered with a Powerful Dive event this turn and the creature still grabbed; not offered with no event, with the event in the previous turn, with no grab record, with an unreadable log (`getCreatureLog` throws or returns a non-object), after Escape; the Fly carry moves at half Speed (`speedFraction` applied by `carryCappedBudget`) and ends with the creature on the destination square, no Grabbed condition and no grab record; a disrupted move ends the carry cleanly (the creature is placed where the carrier stopped and released); the stinger Strike candidate targets only the held creature, is offered together with the Fly candidate, and its attack roll carries `+2` circumstance (assert the extras passed to `rollAndApplyStrikeAtVariant`) and nothing on damage; the vocabulary lists both; an actor with a drifted text gets neither; existing `creature-events` predicate tests are unchanged.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-punishing-momentum.test.mjs tests/npc-carry-vocabulary.test.mjs tests/creature-events.test.mjs` FAIL.
- [ ] **Step 4: Implement** `carryRowGates`, the descriptor gate, the `dropAtEnd` release after `finishCarry` in `executeNpcMoveCandidate` (`:~18860`) and the stinger candidate.
- [ ] **Step 5: Run to verify they pass.** Same command plus `tests/npc-carry-move.test.mjs` PASS.
- [ ] **Step 6: Commit** `feat(#1864): Punishing Momentum`.

---

### Task 3: Shoving Shield Wall and the version bump

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`carryActionDescriptor` for a `pathDamage` row; `executeNpcMoveCandidate` after `applyPathDamage` `:~18864`: the tow; a `towCreature` helper sharing `finishCarry`'s placement checks)
- Modify: `module.json` (`version`, `download`)
- Test: a new `tests/npc-shield-wall.test.mjs`, `tests/npc-carry-move.test.mjs`

**Interfaces:**
- Consumes: Task 1's `pathDamage` row; `applyPathDamage`'s `results[]` (`{ targetId, outcome }`).
- Produces: `shieldWallDescriptor(combat, combatant, item) -> descriptor | null`: a parse-shaped move descriptor like `carryActionDescriptor`'s with `plan.pathDamage = { formula, type, save, dc, feet: 0, carryOnFailure: true }` (no live grab required; null on drifted text); `towCreature(combat, creature, { path, fromIndex, gridSize }) -> { moved: boolean, stoppedShort: boolean }`, never throwing.

- [ ] **Step 1: Write the failing tests:** the Copse is offered the move with the 2-action cost and the path-damage advisory hits; execution rolls one shared 5d6 and one basic Fortitude save DC 25 per enemy on the path (allies and bystanders off the path untouched); a failed save tows the creature along the rest of the path, a critical failure too (double damage), a success or critical success does not; a creature the copse begins on (the first cell) is hit and towed for the whole Stride; a blocked square stops the tow short without throwing; a creature that is Immobilized, Paralyzed or held by another grab is not towed; defeated-by-the-damage creatures are not towed; a creature towed ends on a free square (never on another token); the Copse's own movement is unchanged.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-shield-wall.test.mjs` FAIL.
- [ ] **Step 3: Implement** `shieldWallDescriptor` (wired into the same `parseMovementAbility(...) ?? carryActionDescriptor(...)` chains), the tow after `applyPathDamage` for each result whose `outcome` is `failure` or `criticalFailure` and whose plan has `carryOnFailure`, and `towCreature` (factor the free-square and wall checks out of `finishCarry`). Confirm the `feet: 0` question from the findings with a test using a footprint overlap.
- [ ] **Step 4: Run to verify they pass.** `npx vitest run tests/npc-shield-wall.test.mjs tests/npc-carry-move.test.mjs` PASS.
- [ ] **Step 5: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 6: Run the neighbours.** `npx vitest run tests/npc-shield-wall.test.mjs tests/npc-punishing-momentum.test.mjs tests/npc-carry.test.mjs tests/npc-carry-move.test.mjs tests/npc-carry-vocabulary.test.mjs tests/dungeon-strike-riders-carry.test.mjs tests/creature-events.test.mjs` PASS, plus the #1388 path-damage tests (`grep -ln pathDamage tests/`). One full suite on the branch before the PR.
- [ ] **Step 7: Commit** `feat(#1864): Shoving Shield Wall (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1864, stays open"), then comment and move the ticket to `verification`.

---

## Gate

- **Architecture impact:** none expected (edits to existing files). If a new `scripts/` file or import edge appears, run `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Bloom Wyvern Powerful Dives and grabs a PC, then Punishing Momentum: the carry at half Speed and the drop at the end, and the stinger option offered; an Arboreal Copse Shoving Shield Wall across two enemies: damage, saves and the tow for the one that fails.
- **Owner review points:** (1) the carried creature lands with no fall damage until #1868; (2) Shield Wall tows only the failed-save creatures and stops short at a blocked square; (3) troop segments are not modelled.
