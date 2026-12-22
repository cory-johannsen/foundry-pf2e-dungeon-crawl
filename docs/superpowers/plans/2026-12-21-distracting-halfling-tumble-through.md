# Distracting Halfling: Tumble Through Step and a Defender-Side Effect Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Krell's Distracting Halfling is offered after two actions this turn, Tumbles Through a creature with the system's own action, and on success leaves that creature Off-Guard to the next attack made against it before Krell's next turn.

**Architecture:** An `actionsTaken` predicate in `creature-events.mjs`; a reusable `scripts/tumble-through.mjs` (`tumbleThroughStep`) wrapping the existing `runManeuverCheck` (#909) around `game.pf2e.actions.tumbleThrough`; a module-built `Effect: Distracting Halfling` (a `GrantItem` of pf2e's Off-Guard condition) stamped by #3599's lifecycle; a `distracting-halfling` row in the event-history family with a rider `tumbleThenEffect`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-distracting-halfling-tumble-through-design.md` (Refs #3610, #3599, #909, #947).

**Depends on:** #3599's code (plan merged, code not): `scripts/incoming-attack-lifecycle.mjs`, its stamp at the effect-creation seam and `data/effect-incoming-attack-ends.json`, whose Distracting Halfling row is inert without an applied effect. The ticket gets `blocked` alongside `planned`; the implementer re-reads #3599's merged names. (#3356's `allyEvents` is on `main` already, so `creature-events.mjs` has its new predicate: add `actionsTaken` beside it.)

## Global Constraints

- **Text (8.7.2; Krell, level 2, 1 action; read it from `the-dead-gods-hand-bestiary`, never from memory):** "Requirements: Krell has taken 2 actions. Effect: ... He attempts to Tumble Through a single creature's space. If he's successful, that creature is Off-Guard to the next attack made against them before Krell's next turn." No pack effect exists (`tests/fixtures/npc-ally-buff-audit.json`: "no linked effect item (prose-only)").
- **`actionsTaken`:** `{ type: "actionsTaken", atLeast: 2 }` in `scripts/creature-events.mjs` (add to `PREDICATE_TYPES`; `predicateProblems` requires a positive integer `atLeast` and no other field). It counts executed action events in the creature's **current-turn** log (`current`), any kind. Unreadable log is false.
- **`tumbleThroughStep(combat, combatant, target): Promise<{ degree, success } | null>`:** calls `runManeuverCheck("tumbleThrough", combatant, target, { dc })` (`combat-leaves.mjs:3211`; the action is fire-and-forget, so its `callback` outcome is the only completion signal; `MANEUVER_DEFS["tumbleThrough"]` does not exist, so the Reflex DC is passed explicitly as `target.actor.getStatistic("reflex").dc.value`). Success means `success` or `criticalSuccess`. A null outcome (timeout, throw) returns `null` and the ability performs nothing and spends nothing. Reusable by other abilities; only Krell's is wired here.
- **Movement (specifier call):** on success Krell is placed in the nearest free square on the **far side** of the target within his Speed, by a scripted `token.update(to, { teleport: true })` (#141 pattern, as `combat-leaves-2.mjs:2193`). No free square: the check still resolves, the effect still applies and a GM line says "the GM places Krell". On failure no movement is applied.
- **The effect is built by the module:** `Effect: Distracting Halfling` on the target: a `GrantItem` rule of pf2e's Off-Guard condition (so it affects every attacker, and the condition is removed with the effect), expiring at the start of Krell's next turn (`turn-start` 1 round, as Create Opening's does). It carries #3599's stamp (`endsOnIncomingAttack: { attackKinds: ["strike","spell"], attacker: "any", sourceId }`). #3599's row for it is keyed by this module effect's slug and its hash pins **the module's own fixed description text** (a constant in the new module), not a pack text.
- **The row:** `event-history|distracting-halfling` in `data/npc-event-history-abilities.json`, hash-pinned to Krell's text, `cost: 1`, `requirements: [{ type: "actionsTaken", atLeast: 2 }]`, `rider: { kind: "tumbleThenEffect" }`; read the Keep Up With Me! row and `riderProblems` (`npc-event-history.mjs`) for the shape; the target is a single creature chosen as the other event-history targeted rows choose theirs. The row leaves the ally-buff audit's prose-only list (regenerate the fixture with its script).
- **Left out (audit):** the seven attacker-side relatives (Tumble Behind x2, Unexpected Angle, Disorienting Tumble x2, Shadowplay and one more) and Unexpected Angle's alternative trigger (a Leap above a foe), listed as sharing `tumbleThroughStep` with reasons; the reporter is asked to ticket them if the owner wants.
- `dungeon-combat.mjs` is frozen (#2388): the executor is the event-history one in `combat-leaves-4.mjs`/`npc-event-history-apply.mjs` (the `applyEventHistory` call at `dungeon-combat.mjs:13401` stays one line). Source-pin tests apply. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| creature log | combat flag per combatant `{ current: Event[], previous: Event[] }`; events `{ round, index, kind, name, outcome?, targetIds, turnKey }` | n/a | creature-events.mjs |
| maneuver outcome | the `callback({ outcome })` string of the system action: `"criticalSuccess" | "success" | "failure" | "criticalFailure"` | n/a | combat-leaves.mjs:3211 |
| target Reflex DC | `target.actor.getStatistic("reflex").dc.value` (number) | n/a | combat-leaves.mjs:3235 |
| effect rule | `system.rules` an Array; `{ key: "GrantItem", uuid: <Off-Guard condition UUID> }`; the Off-Guard condition UUID is read from the pf2e compendium (`Compendium.pf2e.conditionitems.Item.<id>`) | n/a | pf2e pack |
| Krell's actor | an unlinked NPC token; `system.attributes.speed.value` a number | pack NPC | pack read |

## Review Focus

- Not offered before 2 actions this turn; offered at 2 (actions from the previous turn do not count).
- A successful Tumble Through applies the effect to the target; a failed one applies nothing and spends nothing; a null outcome (timeout) does nothing.
- The first attack against the target, from any attacker, ends the effect and Off-Guard goes with it, and the -2 applied to that attack; an unused effect lapses at the start of Krell's next turn.
- With no free far-side square the effect still applies and a GM line posts; Krell is never placed in a wall or an occupied square.
- A changed pack text disables the row; a changed module description constant disables #3599's row for it.

## File Structure

- Create `scripts/tumble-through.mjs`, `tests/tumble-through.test.mjs`, `tests/npc-distracting-halfling.test.mjs`.
- Modify `scripts/creature-events.mjs`, `scripts/npc-event-history.mjs`, `scripts/npc-event-history-apply.mjs`, `data/npc-event-history-abilities.json`, `data/effect-incoming-attack-ends.json` (its row's slug and hash), `tests/fixtures/npc-ally-buff-audit.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: The predicate and the Tumble Through step

**Files:** Modify `scripts/creature-events.mjs`; Create `scripts/tumble-through.mjs`; Test `tests/tumble-through.test.mjs`, extend `tests/creature-events-ally-event.test.mjs`'s sibling for the predicate.

**Interfaces:**
- Produces: `actionsTaken(log, { atLeast }): boolean`; `"actionsTaken"` in `PREDICATE_TYPES` with `predicateProblems` support; `tumbleThroughStep(combat, combatant, target, deps?): Promise<{ degree, success } | null>` and `farSideSquare(combat, combatant, target): { x, y } | null` (the nearest free square on the far side of the target within Speed, wall-aware; null when none).

- [ ] **Step 1: Write the failing tests** (live-shaped logs; a fake `runManeuverCheck` injected through `deps`): `actionsTaken` is false for a log with one current action or only previous-turn actions, true at two; `predicateProblems` rejects a missing or non-integer `atLeast` and an extra field; `tumbleThroughStep` passes the target's Reflex DC explicitly and maps `success`/`criticalSuccess` to `success: true`, `failure`/`criticalFailure` to false, a null outcome to `null`; `farSideSquare` picks a free square beyond the target within Speed, skips occupied and wall squares, and returns null when none is free.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/tumble-through.test.mjs tests/creature-events*.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** (the signatures and tests determine the bodies; reuse the existing free-square and wall helpers: `grep -rn "freeSquare\|isOccupied\|hasWallBetween\|findPath" scripts/combat-primitives.mjs scripts/combat-leaves-2.mjs` and the Leap placement at `combat-leaves-3.mjs:1835` for the far-side search).
- [ ] **Step 4: Run to verify pass:** the same files and `tests/npc-event-history*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3610): an actionsTaken predicate and a reusable Tumble Through step"`.

### Task 2: The effect, the rider and the row

**Files:** Modify the event-history family files and the #3599 table; Test `tests/npc-distracting-halfling.test.mjs`.

**Interfaces:**
- Produces: rider kind `tumbleThenEffect` (validated in `riderProblems`: no extra fields); `distractingHalflingEffectSource(sourceActorId): object` (the module-built effect source, with the `GrantItem` rule, the `turn-start` duration, the fixed description constant `DISTRACTING_HALFLING_TEXT` and #3599's stamp); the `applyEventHistory` branch for the rider (tumble, then on success the far-side placement or the GM line, then the effect through the creation seam).

- [ ] **Step 1: Write the failing tests** (an unlinked Krell with the real pack action item, a target token, a fake `tumbleThroughStep`): not offered at one action and offered at two; success creates the effect on the target with the `GrantItem` rule and the stamp, and moves Krell to the far side; failure creates nothing and spends nothing; no free square still applies the effect and posts "the GM places Krell"; the first incoming attack from any attacker ends the effect through #3599's handler (an integration test with a simulated attack message) and the Off-Guard condition goes with it; an unused effect lapses at Krell's next turn start; a changed pack text disables the row; #3599's row for the module effect loads and its hash matches `DISTRACTING_HALFLING_TEXT`.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-distracting-halfling.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the rider validation, the apply branch, the effect source, and the row (hash from the pack text by `npc-prose-table.mjs descriptionHash` via a throwaway script, never typed; the Off-Guard UUID from the pf2e pack); set the #3599 row's `effectSlug` and `descriptionHash` for the module effect; regenerate the ally-buff audit fixture with its script (`grep -n "npc-ally-buff-audit" tools tests package.json`).
- [ ] **Step 4: Run to verify pass:** the file, `tests/incoming-attack-lifecycle.test.mjs`, `tests/npc-event-history*.test.mjs`, the ally-buff audit tests, the `dungeon-combat.mjs` source-pin tests and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `tumble-through.mjs` imported by the event-history executor; the predicate in `creature-events.mjs`; GROUPS and prose; no Mermaid edit. Add the audit list of the seven attacker-side relatives and Unexpected Angle's alternative trigger as a `LEFT_OUT` note in the new module.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** Krell takes two actions, then Distracting Halfling: the system Tumble Through roll posts; on success Krell stands behind the target and the target is Off-Guard; an ally's first attack against it lands with Off-Guard and the effect is then gone; a second attack has no penalty.
- [ ] **Step 7: Commit** `git commit -m "feat(#3610): Distracting Halfling via Tumble Through and a defender-side effect"`.

## Gate

- Targeted tests, the source-pin tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`. After merge, when the dispatcher says, a File request to the reporter for the seven attacker-side Tumble Through relatives.

## Self-review

- Spec coverage: the reusable step on the system action (Task 1); movement with the no-square fallback (Tasks 1-2); the `actionsTaken` predicate (Task 1); the module-built effect, #3599 stamp and row keyed to the module text (Task 2); the `tumbleThenEffect` row leaving the prose-only list (Task 2); the audit of the left-out relatives (Task 2 Step 5); the six spec tests (Tasks 1-2).
- Found beyond the spec: `MANEUVER_DEFS` has no `tumbleThrough`, so the Reflex DC is passed explicitly to `runManeuverCheck`; #3356's predicate code is already on `main`.
- Left to code reads at implementation: #3599's merged seam and stamp names, the free-square and wall helpers, the Off-Guard condition UUID and the final hash.
- Types: `actionsTaken`, `tumbleThroughStep`, `farSideSquare`, `tumbleThenEffect`, `distractingHalflingEffectSource`, `DISTRACTING_HALFLING_TEXT` are named the same in every task.
