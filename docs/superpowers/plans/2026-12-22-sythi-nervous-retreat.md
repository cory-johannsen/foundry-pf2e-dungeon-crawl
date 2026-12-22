# Sythi's Nervous Retreat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When an ally of the Saboteur ends a move action adjacent to it, the Saboteur Steps to another square adjacent to that ally and gains +2 circumstance AC against the next attack that targets it; the bonus ends after that attack.

**Architecture:** A new reaction trigger `allyMoveEnd` offered by a new leaf `scripts/ally-move-reactions.mjs` (one call-through line in `dungeon-combat.mjs` beside the `strideEnd` call); a new reaction kind `stepThenSelfEffect` and row `nervous-retreat` in the `npc-reactions.mjs` registry; a module-built `Effect: Sythi: Nervous Retreat` (+2 circumstance `FlatModifier` on `ac`) stamped through #3599's `stampIncomingEnds` with a table row pinned to the module's own description text.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-sythi-nervous-retreat-design.md` (Refs #3626, #3599, #3610, #1156).

**Depends on:** nothing blocking: #3599's `scripts/incoming-attack-lifecycle.mjs` (`stampIncomingEnds`, `incomingEndsFor`, `data/effect-incoming-attack-ends.json`) is on `main`.

## Global Constraints

- **Text (8.7.2; The Saboteur (3-4) and (5-6), identical; read from `pfs-season-2-bestiary`, never from memory):** "Sythi: Nervous Retreat" (reaction, no traits). Trigger: an ally ends a move action adjacent to Sythi. Effect: Sythi "hides behind his ally. He Steps to another square adjacent to the triggering ally and gains a +2 circumstance bonus to his AC against the next attack that targets him. (Sythi only.)" **Who "Sythi" is:** no actor named Sythi exists; the Saboteur is one statblock bundling abilities named after scenario characters, so the reactor is the Saboteur's own token ("Sythi" is a label; a reading of the statblock, stated in the row's reviewer text). No linked effect item exists: the row is pinned to the action's text and the effect is built by the module.
- **`allyMoveEnd` trigger:** after a module-driven Stride or Step ends, `offerAllyMoveEndReactions(combat, mover)` collects reactors: agent-controlled allies of the mover, other than the mover, with an unused reaction, **adjacent to the mover's end square**, whose own reaction row matches. Player-driven moves are not seen (as for `strideEnd`); the movers are the NPC's own allies, so nothing is missed. `"allyMoveEnd"` is added to `REACTION_TRIGGERS` (`npc-reactions.mjs:63`) and its doc comment.
- **`stepThenSelfEffect` kind and `nervous-retreat` row:** match `^Sythi: Nervous Retreat`, trigger `allyMoveEnd`, always automatic (`policy: always`), `subject`: the moving ally (relation ally, not self), priority below other reactions it cannot compete with (it competes with none today), hash-pinned to the action text (`descriptionHash` of the pack item description, computed with `npc-prose-table.mjs`, never typed).
- **The Step (specifier call):** the destination is a free square within 5 ft of the reactor and adjacent to the triggering ally, not the reactor's current square; **the one farthest from the nearest enemy, ties to the first.** No such square: the reaction is not offered and the slot is not spent. Use the #1156 Scuttle Away route precedent (`planScuttleMove`, `walkScuttleMove` with reactions suppressed, `dungeon-combat.mjs:~6040`, `combat-leaves-2.mjs:~1736`) and its `strideTowards`-free step walker; read it and reuse the planner shape rather than writing a new pathfinder.
- **The effect:** `Effect: Sythi: Nervous Retreat` built by the module on the reactor: one `FlatModifier` `{ selector: ["ac"], type: "circumstance", value: 2 }`, **no expiry other than the lifecycle** (the text gives no duration): it lasts until the next attack that targets him or the end of the combat (`cleanupAgentSelfEffects`). It is stamped with `stampIncomingEnds(source, reactorActorId)` (`attackKinds: ["strike","spell"]`, `attacker: "any"`). The table row in `data/effect-incoming-attack-ends.json` is keyed by the module effect's slug and its `descriptionHash` pins the module's own fixed description constant (`NERVOUS_RETREAT_TEXT`), not a pack text. A second use replaces the first (delete the existing one before creating).
- **Audit:** remove "Sythi: Nervous Retreat" from `LEFT_OUT` in `incoming-attack-lifecycle.mjs`; any other "an ally ends a move adjacent to me" ability the implementer finds goes in the audit list of the new module (`grep -rn "ends a move\|ends a Stride\|ally.*move action" ~/pf2e-data/packs/pf2e` over reaction items) as a note, not a row.
- `dungeon-combat.mjs` is frozen (#2388): only the one call-through line and a wrapper for the `FLYER_CORE`-style collaborators if the new module needs them (`ALLY_MOVE_CORE`, one frozen const). Source-pin tests `readFileSync` `dungeon-combat.mjs` and `npc-reactions.mjs`: run them after the edit. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| reactor item | an NPC `action` item, `system.actionType.value: "reaction"`, name `Sythi: Nervous Retreat` | pack Saboteur item | pack read |
| reaction slot | combat flag `reactionUsed[combatantId] = round` (`getReactionUsed`/`markReactionUsed`) | n/a | combat-leaves.mjs:1019 |
| positions | token `x/y` pixels; cells via `tokenCell(token, gridSize)`; adjacency by Chebyshev squares (`chebyshevSquares`) | n/a | combat-primitives |
| sides | `combatantAllies(combat, c)`, `combatantOpponents(combat, c)` return combatants; `agentControlled` a combatant flag | n/a | combat-leaves-3.mjs |
| effect source | an `effect` item source: `system.rules` an Array with the `FlatModifier`, `system.duration` `{ unit: "unlimited", value: -1 }`, `flags[MODULE_ID].endsOnIncomingAttack` after stamping | n/a | incoming-attack-lifecycle.mjs:100 |

## Review Focus

- An ally's Stride ending adjacent to the Saboteur offers and resolves the reaction; one ending two squares away does not; a move by the Saboteur itself or by an enemy does not.
- The Saboteur Steps to a free square adjacent to the ally and farthest from the nearest enemy; the reaction slot is spent exactly once.
- With no free square the reaction is not offered and the slot stays available.
- The +2 applies to the next attack against him (even a miss) and the effect is then gone; an attack on someone else leaves it; a second use replaces the first (one +2, not two).
- A changed pack text disables the row; a changed module description constant disables #3599's row for the effect.
- An unreadable position or a combat with no grid never throws and offers nothing.

## File Structure

- Create `scripts/ally-move-reactions.mjs`, `tests/ally-move-reactions.test.mjs`, `tests/npc-nervous-retreat.test.mjs`.
- Modify `scripts/npc-reactions.mjs` (trigger, kind, row), `scripts/dungeon-combat.mjs` (the call-through, `ALLY_MOVE_CORE`), `scripts/incoming-attack-lifecycle.mjs` (`LEFT_OUT`), `data/effect-incoming-attack-ends.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: The trigger and the Step

**Files:** Create `scripts/ally-move-reactions.mjs`; Modify `scripts/npc-reactions.mjs`; Test `tests/ally-move-reactions.test.mjs`.

**Interfaces:**
- Produces: `"allyMoveEnd"` in `REACTION_TRIGGERS`; the registry row `nervous-retreat` (`kind: "stepThenSelfEffect"`); `allyMoveEndReactors(combat, mover): Combatant[]` (pure: agent-controlled allies of the mover, not the mover, unused reaction, adjacent to the mover's end square, each owning a matching reaction item); `nervousRetreatSquare(combat, reactor, ally): { x, y } | null` (the destination rule above); `offerAllyMoveEndReactions(combat, mover, core): Promise<void>` (collects options, runs them through `resolveReactions` with trigger `allyMoveEnd`, never throws).

- [ ] **Step 1: Write the failing tests** (live-shaped: an unlinked Saboteur with the real reaction item as `action`/`reaction`, an ally token and an enemy, `combatantAllies` shaped as the module writes): an ally Stride ending adjacent offers the reaction; ending two squares away, the Saboteur's own move, an enemy's move, a used reaction and a defeated reactor offer nothing; `nervousRetreatSquare` picks the free square adjacent to the ally within 5 ft of the reactor that is farthest from the nearest enemy, ties to the first, skipping occupied and wall squares, and is null when none; the trigger name is in `REACTION_TRIGGERS` and a registry row for it validates.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/ally-move-reactions.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the trigger, the row and the module (the signatures and tests determine the bodies; read `runOtherDeathReactions`/`collectOtherDeathOptions` in `combat-leaves-2.mjs:~1690-1745` for the collector shape and `executeOtherDeathReaction` for resolution; hash by a throwaway script).
- [ ] **Step 4: Run to verify pass:** the file, `tests/npc-reactions*.test.mjs`, `tests/dungeon-combat-npc-reactions.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3626): an allyMoveEnd reaction trigger"`.

### Task 2: The effect, the wiring, docs and the live check

**Files:** Modify `scripts/dungeon-combat.mjs`, `scripts/incoming-attack-lifecycle.mjs`, `data/effect-incoming-attack-ends.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`; Test `tests/npc-nervous-retreat.test.mjs`.

**Interfaces:**
- Produces: `nervousRetreatEffectSource(reactorActorId): object` (the module-built effect source with the `FlatModifier`, `NERVOUS_RETREAT_TEXT` as its description and #3599's stamp); `executeStepThenSelfEffect(args, deps)` (the Step, then the effect, spending the slot only after both are possible).

- [ ] **Step 1: Write the failing tests:** the Step runs with reactions suppressed and lands on the planned square; the effect is created on the reactor with the +2 circumstance `ac` rule and the stamp; the next attack against the reactor (a simulated attack message through #3599's handler) deletes it after the roll, with the +2 applied to that attack; an attack against another token leaves it; a second use leaves exactly one effect; with no square nothing is created and the reaction slot is not spent; a changed `NERVOUS_RETREAT_TEXT` disables the table row; the table row loads and its hash matches the constant.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-nervous-retreat.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the executor and effect source in the new module; add `offerAllyMoveEndReactions` as one line at the three `strideEnd` sites that follow a module-driven Stride or Step (`dungeon-combat.mjs:5854`, `8714`, `15176`; confirm each is an NPC/AI move the allies should see, and note any not wired), `ALLY_MOVE_CORE` as one frozen const beside `FLYER_CORE`; add the table row; remove the `LEFT_OUT` entry.
- [ ] **Step 4: Run to verify pass:** the file, `tests/incoming-attack-lifecycle.test.mjs`, `tests/ally-move-reactions.test.mjs`, the source-pin tests for `dungeon-combat.mjs` and `npc-reactions.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `ally-move-reactions.mjs` imported by `dungeon-combat.mjs`, importing `npc-reactions.mjs` and `incoming-attack-lifecycle.mjs`; GROUPS and prose; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a Saboteur with an ally and an enemy: the ally Strides to end adjacent, the Saboteur Steps behind it and shows +2 AC; the enemy's first attack on it lands against AC+2 and the effect is gone; a second ally move offers the reaction again next round.
- [ ] **Step 7: Commit** `git commit -m "feat(#3626): Sythi's Nervous Retreat, a Step reaction with a next-attack AC bonus"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the `allyMoveEnd` trigger and its collector (Task 1); the `stepThenSelfEffect` kind and row, always automatic, hash-pinned (Task 1); the Step rule and no-square case (Tasks 1-2); the module-built +2 AC effect with no expiry other than the lifecycle, stamped for #3599, a second use replacing the first (Task 2); the audit and the `LEFT_OUT` removal (Task 2); the five spec tests (Tasks 1-2).
- Left to code reads at implementation: which of the three `strideEnd` sites need the call-through, the exact collector shape, and the pack item's hash.
- Types: `allyMoveEnd`, `stepThenSelfEffect`, `allyMoveEndReactors`, `nervousRetreatSquare`, `offerAllyMoveEndReactions`, `nervousRetreatEffectSource`, `executeStepThenSelfEffect`, `NERVOUS_RETREAT_TEXT` are named the same in every task.
