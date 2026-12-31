# explainDeathReactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A read-only `module.api.explainDeathReactions` that prints, for a subject's `died` and `reducedToZero` events, why each other-creature reaction was or was not offered, from the same code production runs (#4514, serving #4512 and #4431 item 8).

**Architecture:** The loop body of `collectOtherDeathReactionOptions` (`scripts/combat-leaves-2.mjs` ~1813) becomes a pure per-reactor evaluator that returns one verdict per row with its first failing gate and the measured facts. The collector keeps its behaviour and returns the offered rows; the hook calls the same evaluator, so the two cannot drift. The hook never reads the killer note (the killer is a parameter). The three executor-stage silencers (handled key, frequency, liveness) are reported separately.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-31-explain-death-reactions-design.md`

## Global Constraints

- Read-only: no flag, chat, combatant or item write; no roll. The hook never calls `takeDamageSource` (it clears the note on read), so a pending killer note survives a call.
- No change to which reactions fire. The collector's output is identical before and after (the existing collector tests pass unchanged).
- A not-offered row with no named gate prints `unexplained:` (the #2970 rule).
- `scripts/dungeon-combat.mjs` is untouched (frozen, #2388). New hook line in `module.mjs` obeys the module-load test: a lambda only, no `game` or socket read at load.
- Agents never bump `module.json`. Targeted tests only, plus the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.
- Fixtures use made-up names. Live-world checks belong to the ops-verifier under the "zz scratch scope", never the worker.

## Live data shape

| Field | Live shape | Compendium/disk shape | How checked |
|---|---|---|---|
| `subject.actor.system.traits.value`, `actor.traits` | `traits.value` is an Array of strings on the source, `actor.traits` a Set on the live actor (`isLivingActor` reads both) | Array | `npc-reactions-death.mjs` `isLivingActor` |
| Combatant `flags` | `reactor.getFlag(MODULE_ID, "agentControlled")`, `combat.getFlag(..., "deathReactionHandled")` | n/a | `combat-leaves-2.mjs` ~1830 |
| Troop segments | separate tokens sharing the base actor id; the subject is found by combatant id, not actor id | n/a | #4431 |
| `item.system.frequency` | `{ value, max, per }`, `value` a number | same | `npc-trigger-abilities.mjs` `frequencySpent` |
| `otherDeathHandled` | module-level `Set` of `combatId:subjectId:round:trigger` strings | n/a | `combat-primitives.mjs` 2234 |

At least one fixture per row uses a combatant with flags and a Set-valued `traits` beside the Array shape.

## Review Focus

- A killer of `undefined` (omitted `killerId`) reports `killedByReactor: unknown`, never false (Task 2).
- `trigger: "reducedToZero"` ignores the killer, as production does (Task 2).
- A subject with no token, or an unknown `subjectId`/`combatId`, returns `{ error }`, never throws (Task 2).
- A reactor whose row throws in the evaluator prints the error as that row's verdict and the other reactors still print (Task 1).
- A `self`-relation row is judged only against the reactor's own event; a non-self row never answers the subject itself (Task 1).

## File Structure

- Modify `scripts/npc-reactions-death.mjs`: add `firstFailingSubjectClause(filter, facts)` (returns the failing clause name or null); `subjectMatches` becomes `firstFailingSubjectClause(filter, facts) === null` (same truth table).
- Modify `scripts/combat-leaves-2.mjs`: add `evaluateOtherDeathReactors(combat, subject, trigger, { killerId, killerKnown, triggerTable })`; `collectOtherDeathReactionOptions` keeps `takeDamageSource` and returns the offered rows of it.
- Modify `scripts/npc-trigger-abilities.mjs`: export `frequencySpent` (no behaviour change).
- Modify `scripts/combat-primitives.mjs`: add `isOtherDeathHandled(key)` (`otherDeathHandled.has(key)`), a read-only accessor.
- Create `scripts/explain-death-reactions.mjs` (leaf; imports nothing at load, production functions arrive through `deps`): `explainDeathReactions(opts, deps)`, `formatDeathReactionVerdicts`.
- Modify `scripts/module.mjs`: one import and one line beside `explainNpcAbilityGates` (~916).
- Tests: `tests/npc-reactions-death-clause.test.mjs`, `tests/other-death-evaluator.test.mjs`, `tests/explain-death-reactions.test.mjs`.
- Docs: `docs/architecture.md` prose and the `GROUPS` list.

## Task 1: The shared evaluator

**Files:** `scripts/npc-reactions-death.mjs`, `scripts/combat-leaves-2.mjs`, tests `tests/npc-reactions-death-clause.test.mjs`, `tests/other-death-evaluator.test.mjs`.

**Interfaces:**
- Produces: `firstFailingSubjectClause(filter: object, facts: object): string | null`, one of `"relation" | "alive" | "killedByReactor" | "levelAtLeast" | "levelAtLeastReactor" | "wasLiving" | "within" | "perception"`, checked in the order `subjectMatches` uses today.
- Produces: `evaluateOtherDeathReactors(combat, subject, trigger, { killerId = null, killerKnown = true, triggerTable }): Verdict[]` where `Verdict = { reactor, ability: string | null, defId: string | null, offered: boolean, firstFailingGate: string | null, facts: object, option?: { reactor, def, ctx } }`. A reactor-level failure (defeated, no token or actor, not `agentControlled`, no row for this trigger and self-relation) yields one verdict with `ability: null`. With `killerKnown: false`, `facts.killedByReactor` is `"unknown"` and a `killedByReactor` clause is reported as `killedByReactor (killer unknown)`, never as a pass or a plain fail.
- `collectOtherDeathReactionOptions(combat, subject, trigger)` signature and return unchanged.

- [ ] **Step 1: Write the failing tests**
  - `firstFailingSubjectClause`: one case per clause (a filter that fails only that clause returns its name), and `null` for a filter that passes; a table-driven test over the filters used by the registry rows asserts `subjectMatches(f, facts) === (firstFailingSubjectClause(f, facts) === null)` (the truth table is unchanged).
  - `other-death-evaluator`: (a) the pin: for the fixtures of `tests/npc-reactions-trigger-abilities.test.mjs` Lifedrinker and Thus Always to Tyrants, `collectOtherDeathReactionOptions(...)` equals the `option` of the evaluator's offered verdicts; (b) one failing gate per kind, each asserting `firstFailingGate`: `defeated`, `not agentControlled`, `reaction spent` (and a free row ignoring it), `self relation`, each `subject:<clause>`, `kind:healOnDeath no healing formula`, `kind:healOnKill table hash mismatch` (changed description), `kind:healOnKill table trigger differs`; (c) a reactor whose `reactionItemsFor` throws gives a verdict with `firstFailingGate` starting `error:` and the next reactor still has its verdicts; (d) `killerKnown: false` reports `unknown`.
- [ ] **Step 2: Run to see them fail**
  Run: `npx vitest run tests/npc-reactions-death-clause.test.mjs tests/other-death-evaluator.test.mjs` Expected: FAIL (names not defined).
- [ ] **Step 3: Implement `firstFailingSubjectClause` in `npc-reactions-death.mjs`** and re-express `subjectMatches` through it.
- [ ] **Step 4: Implement `evaluateOtherDeathReactors` in `combat-leaves-2.mjs`**
  Move the loop body of `collectOtherDeathReactionOptions` (gates in the live order: defeated/no token/no actor; `agentControlled`; reaction spent for non-free rows; `self` relation; `subjectMatches`; the kind-specific check) into it, each `continue` becoming a verdict with its named gate and the facts measured so far (killedByReactor, sameSide, subjectLevel, reactorLevel, agentControlled, distanceFt, canSee, trigger-table match). The collector becomes: read `killerId` through `takeDamageSource` once (as today), call the evaluator, return the `option` of every offered verdict. The collector keeps its own `try/catch` warning behaviour via the evaluator's error verdicts (log the same `console.warn`). A not-offered verdict with no named gate is never produced: the final fall-through of an unknown `def.kind` is the gate `kind:unsupported`.
- [ ] **Step 5: Run the tests**
  Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-reactions-death-clause.test.mjs tests/other-death-evaluator.test.mjs tests/npc-reactions-trigger-abilities.test.mjs tests/npc-reactions-scuttle-away.test.mjs tests/dungeon-combat-other-death-reactions.test.mjs tests/dungeon-combat-own-event-cleanup.test.mjs tests/dungeon-combat-own-event-reactions.test.mjs` Expected: all PASS, the existing collector tests unchanged.
- [ ] **Step 6: Commit** `feat(#4514): a shared evaluator for other-creature death reactions`.

## Task 2: The hook and the executor rows

**Files:** `scripts/explain-death-reactions.mjs` (new), `scripts/npc-trigger-abilities.mjs`, `scripts/combat-primitives.mjs`, `scripts/module.mjs`, test `tests/explain-death-reactions.test.mjs`.

**Interfaces:**
- Consumes: `evaluateOtherDeathReactors` (Task 1), `frequencySpent(item, entry)` (now exported), `isOtherDeathHandled(key)`, `matchTriggerEntry`, `getTriggerTable`.
- Produces: `explainDeathReactions({ combatId?, subjectId, killerId?, trigger? }, deps): Promise<{ combatId, subjectId, killer, triggers: { [trigger]: { rows: string[], executor: string[] } } } | { error: string }>`, plain JSON. `deps` = `{ game, evaluate, isHandled, frequencySpent, matchTriggerEntry, getTriggerTable, loadTriggerTable? }`. The combat is `combatId`, else `game.combat`. `trigger` is `"died"`, `"reducedToZero"`, or omitted (both). `killerId` applies to `died` only; omitted, the output says `killer: unknown`.
- Executor rows are labelled `executor:` and cover, per offered verdict: the handled key (`combat.id:subject.id:round:trigger`), `frequencySpent` for table-kind rows (`healOnKill`, `killAura`), and reactor liveness; each says what the live run would do next.
- Produces in `module.mjs`: `explainDeathReactions: (opts) => explainDeathReactions(opts, { game, evaluate: evaluateOtherDeathReactors, ... })` registered beside `explainNpcAbilityGates` (a lambda; `game` is read inside the call).

- [ ] **Step 1: Write the failing tests** (`tests/explain-death-reactions.test.mjs`)
  - one failing gate per kind surfaces in the output: agentControlled, `killedByReactor`, level, table hash mismatch; executor rows: handled key present, `frequencySpent` true, reactor defeated since;
  - **no state change:** a call makes no `setFlag`/`update`/`ChatMessage.create` call (spies), and a note placed with `noteDamageSource` is still returned by `takeDamageSource` afterwards;
  - omitted `killerId` prints `killer: unknown`; a `killerId` with trigger `reducedToZero` is ignored;
  - errors: unknown `combatId`, unknown `subjectId`, subject with no token each return `{ error }`;
  - wiring pin: `module.mjs` source matches `explainDeathReactions: (opts) =>` and the import line (same style as `tests/npc-ability-gates.test.mjs` ~395).
- [ ] **Step 2: Run to see them fail**: `npx vitest run tests/explain-death-reactions.test.mjs`
- [ ] **Step 3: Export `frequencySpent`, add `isOtherDeathHandled`** (one line each, no behaviour change).
- [ ] **Step 4: Implement the leaf** with the signature above; format each verdict as `reactor / ability: offered` or `reactor / ability: not offered at <gate> (<facts>)`. A not-offered verdict with no gate prints `unexplained:`.
- [ ] **Step 5: Add the `module.mjs` import and the one line.**
- [ ] **Step 6: Run** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/explain-death-reactions.test.mjs tests/npc-ability-gates.test.mjs tests/module-load.test.mjs $(grep -ln readdirSync tests/*.test.mjs)` Expected: all PASS. If a test pins the export list of `npc-trigger-abilities.mjs` or `combat-primitives.mjs`, add the new names.
- [ ] **Step 7: Commit** `feat(#4514): module.api.explainDeathReactions`.

## Task 3: Architecture docs

**Files:** `docs/architecture.md`.

- [ ] **Step 1:** Run the `update-architecture-docs` skill: add `explain-death-reactions.mjs` (a leaf, deps injected from `module.mjs`, never `dungeon-combat.mjs`) to the prose and the `GROUPS` list; note that `combat-leaves-2.mjs` gains `evaluateOtherDeathReactors`. Do not edit the generated graph block.
- [ ] **Step 2:** Run the architecture/GROUPS guard tests that name the file list (`grep -ln architecture tests/*.test.mjs`) and confirm PASS.
- [ ] **Step 3: Commit** `docs(#4514): architecture: explain-death-reactions`.

## Gate

- **Deployment impact:** `scripts/` changes are installed module code; the release job assigns a version on merge. No container restart.
- **Architecture impact:** a new leaf and a new evaluator in `combat-leaves-2.mjs`; Task 3 updates `docs/architecture.md` prose and `GROUPS`, and the `update-architecture-docs` check keeps them in step.
- **Live check (ops-verifier, "zz scratch scope", read-only):** on a scratch combat with a Thus Always to Tyrants reactor and a burst-killed subject, `explainDeathReactions({ subjectId, killerId, trigger: "died" })` names the failing gate and the Soul Feast row that fires; the killer note survives the call. This settles #4431 item 8 and #4512.

## Self-review

- Spec coverage: hook and parameters (Task 2); shared evaluator, collector keeps `takeDamageSource`, equality pin (Task 1); gates in live order with facts (Task 1); executor rows (Task 2); tests first, live shapes (Tasks 1-2); architecture (Task 3); `unexplained:` rule (Tasks 1-2).
- Departures: a `firstFailingSubjectClause` helper is added to `npc-reactions-death.mjs` because `subjectMatches` returns only a boolean and the spec wants the failing clause named without re-implementing it. The hook leaf takes production functions through `deps` (not imports) to stay load-light.
- Out of scope, as the spec allows: `collectDeathReactionOptions` (the reactor's own `reducedToZero`) and the `chariotDestroyed` trigger are not explained; the hook accepts `died` and `reducedToZero` only.
- Type consistency: `Verdict`, `evaluateOtherDeathReactors`, `firstFailingSubjectClause`, `isOtherDeathHandled` are named identically in every task.
