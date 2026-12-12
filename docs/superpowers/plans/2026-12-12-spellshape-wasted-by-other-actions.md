# A pending spellshape is wasted by any other action Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pending `pendingSpellshape` record is dropped by every action other than the spell cast it was set for (a Stride, a Strike, any non-spell candidate, a reaction the caster uses on its own turn), as the Spellshape trait says.

**Architecture:** Two small edits to existing code. `applyCandidateToTurnState` (pure) drops the record for any candidate that is not the spellshape feat or a spell cast. `resolveReactions` (the one reaction dispatcher) drops the record of a reactor whose reaction just ran on its own turn. `applyPendingSpellshape` suffixes non-spell candidates with a "wastes the spellshape" note so the AI chooses knowingly. Nothing is hidden.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-spellshape-wasted-by-other-actions-design.md` (Refs #2190, stays open as the tracker).

## Global Constraints

- Rule text (pf2e 8.7.2 `PF2E.TraitDescriptionSpellshape`): "If you use any action (including free actions and reactions) other than casting a spell directly after, you waste the benefits of the spellshape action. The benefit is also lost if your turn ends before you cast the spell."
- A spell cast that fails to start keeps the record (`spellshapeCastFailed`, `dungeon-combat.mjs:~30651` returns before the transition runs); that path is untouched.
- The spellshape feat itself sets the record; the existing `endTurn` clearing stays.
- Foundry 14 only. Scripts and tests only: world reload after update, no restart. Runtime change: the worker bumps `module.json` `version` (fetch first, never reuse a number) and edits the manifest `download` URL to match. The plan PR itself is docs-only and does not bump.
- Commit/PR text: "Refs #2190, stays open". Never a closing keyword, even negated. After merge the ticket goes to `verification` (see Gate).

## Review Focus

- Dizzying Spell then Stride then cast: no benefit. Task 1 tests the pure transition for it, and Task 1 pins every candidate type.
- A Reactive Strike on the caster's own turn between the spellshape and the cast wastes it (Task 2). A reaction on someone else's turn must not touch the caster's record (Task 2).
- A reactor that is not the current combatant, or has no turn state, must not throw or write (Task 2).
- A cast that fails to start must still keep the record (Task 1, regression test).
- An `endTurn` candidate must not get the "wastes" note (it is not an action the AI picks to continue the shape) and still clears the record (Task 1).

## Planner findings

- The reaction hook belongs in `resolveReactions` (`dungeon-combat.mjs:4600`), right after `const result = await execute(chosen, decision)`. Every reaction path (movement, attack, death, player-prompted) funnels through it, so one hook covers them all. The spec's "where the reaction executor reads and writes the caster's turn state" (`:6453`, the counter-Strike read) is only one executor; hooking there would miss every other reaction.
- Free options (`def.free`, #1699) spend no reaction and are event abilities, not an action the caster takes. The hook skips them. This reads the spec's "reactions" literally. Flagged for owner review: the trait text also says "free actions", but the module has no free-action candidate, and a #1699 free option is a monster's passive trigger.
- The "two existing tests that assert survival" are `tests/agent-turn-state-spellshape.test.mjs:72` and `tests/spellshape-state.test.mjs:92` (both `applyCandidateToTurnState(..., stride)` expecting the record to survive). `tests/agent-candidates-spellshape-range.test.mjs` only builds candidates with a pending record; it asserts no survival and needs no change.
- `applyPendingSpellshape`'s docstring says "every non-spell candidate is untouched"; Task 1 changes that and updates the docstring. `tests/spellshape-pending.test.mjs:66-72` compares ids only, so it stays green.

---

### Task 1: The transition drops the record, and non-spell candidates carry the note

**Files:**
- Modify: `scripts/agent-candidates.mjs:2096` (`applyCandidateToTurnState`)
- Modify: `scripts/spellshape-pending.mjs:~126-153` (`applyPendingSpellshape` and its docstring)
- Test: `tests/spellshape-state.test.mjs:92`, `tests/agent-turn-state-spellshape.test.mjs:72` (invert), `tests/spellshape-pending.test.mjs` (note), `tests/agent-turn-state-spellshape.test.mjs` (pin)

**Interfaces:**
- Consumes: `isSpellCandidate(c)` (`spellshape-pending.mjs:67`, true for any type starting `cast`), `pendingRecord`, the existing `spellshape` feat check.
- Produces: `applyCandidateToTurnState(ts, c)` returns `pendingSpellshape: null` for every candidate that is not `feat`+`kind==='spellshape'`. Exported const `WASTES_SPELLSHAPE_NOTE = " [wastes the pending spellshape]"` in `spellshape-pending.mjs`. `applyPendingSpellshape` returns each non-spell, non-`endTurn` candidate as `{ ...c, summary: c.summary + WASTES_SPELLSHAPE_NOTE }`.

- [ ] **Step 1: Write the failing tests**
  - Invert `agent-turn-state-spellshape.test.mjs:72` and `spellshape-state.test.mjs:92`: the stride transition now gives `pendingSpellshape` `toBeNull()`. Rename the first test to "ending the turn or taking any other action clears an unused record".
  - Add to `spellshape-state.test.mjs`: `it("a Strike, a maneuver, a multiStrike and an npcMove each drop the record")` over `{type:'strike',cost:1}`, `{type:'maneuver',slug:'trip',cost:1}`, `{type:'multiStrike',cost:2,strikes:[{count:2}]}`, `{type:'npcMove',cost:1}`; assert `toBeNull()` for each.
  - Add `it("every candidate type either drops the record or is a spell cast")`: build the list of type strings by reading `scripts/agent-candidates.mjs` source with a regex `/type: '([A-Za-z]+)'/g` (the same set the builders emit: breathWeapon, cast*, endTurn, feat, maneuver, multiStrike, npcAbility, npcMove, npcSelf, npcStrike, seek, stride, strike). For each type that is not `feat`: transition with `{ type, cost: 1, strikes: [] }` and assert the record is null whether the type is a cast or not. For `feat` assert a `kind: 'elementalTransformation'` feat also drops it. This is the pin: a future type that kept the record would fail here.
  - Add `it("a cast that fails to start keeps the record")`: this is `spellshapeCastFailed` (`spellshape-pending.test.mjs` already covers it); add one assertion there only if absent, otherwise note it as covered in the commit.
  - Add to `spellshape-pending.test.mjs`: `applyPendingSpellshape([stride, strikeC, endTurn], pending(REACH))` gives summaries `Stride [wastes the pending spellshape]`, the strike's likewise, and the `endTurn` summary unchanged; the input objects are not mutated; ids unchanged; with nothing pending the same array comes back (existing test stays).
  - Add Dizzying Spell and Reach Spell sequences: for each of the two `pending(...)` records, `applyCandidateToTurnState(applyCandidateToTurnState(ts, spellshapeFeat), stride).pendingSpellshape` is null, and `...(spellshapeFeat) -> cast` also null (consumed). Use the real Dizzying Spell and Reach Spell modifications from `data/` (grep the spellshape allowlist entries in `tests/spellshape-state.test.mjs` fixtures; reuse `REACH` from `agent-candidates-spellshape-range.test.mjs:6`).
- [ ] **Step 2: Run to verify they fail**
  Run: `npx vitest run tests/spellshape-state.test.mjs tests/agent-turn-state-spellshape.test.mjs tests/spellshape-pending.test.mjs`
  Expected: FAIL (record survives a Stride; no note).
- [ ] **Step 3: Implement the transition**: at `agent-candidates.mjs:2095-2096` keep the `feat/spellshape` branch, and make the `else if` drop the record for every other candidate: `else if (turnState.pendingSpellshape) next.pendingSpellshape = null;` with a `// #2190: any other action wastes it` comment. Drop the now-unused `isSpellCandidate` import only if nothing else in the file uses it (grep first).
- [ ] **Step 4: Implement the note** in `spellshape-pending.mjs`: export `WASTES_SPELLSHAPE_NOTE`; in `applyPendingSpellshape` the non-spell branch pushes `c.type === 'endTurn' ? c : { ...c, summary: \`${c.summary}${WASTES_SPELLSHAPE_NOTE}\` }`. Update the docstring ("a non-spell candidate is offered with a note that taking it wastes the spellshape").
- [ ] **Step 5: Run to verify they pass**
  Run: `npx vitest run tests/spellshape-state.test.mjs tests/agent-turn-state-spellshape.test.mjs tests/spellshape-pending.test.mjs tests/agent-candidates-spellshape-range.test.mjs tests/dungeon-combat-spellshape.test.mjs tests/kinetic-spellshape-history.test.mjs tests/audit-kinetic-spellshape.test.mjs`
  Expected: PASS.
- [ ] **Step 6: Commit** `fix(#2190): any other action wastes a pending spellshape` (Refs #2190, stays open).

---

### Task 2: A reaction on the caster's own turn drops the record; version bump

**Files:**
- Modify: `scripts/dungeon-combat.mjs:~4655` (`resolveReactions`, after `const result = await execute(chosen, decision);`)
- Modify: `module.json` (`version` and `download` URL)
- Test: `tests/dungeon-combat-spellshape.test.mjs` (add a `describe`) or a new `tests/dungeon-combat-spellshape-reaction.test.mjs` if that file's fixtures do not fit; fixtures from `tests/helpers/feat-execution-fixture.mjs`.

**Interfaces:**
- Consumes: `getAgentTurnState`, `setAgentTurnState` (`dungeon-combat.mjs:11425`, `:11460`), `combat.combatant?.id`, `consumeSpellshape` (`spellshape-pending.mjs:108`, returns the state with `pendingSpellshape: null`; import it if not already imported in `dungeon-combat.mjs`).
- Produces: pure helper in `spellshape-pending.mjs`: `reactionWastesSpellshape({ currentCombatantId, reactorId, free })` returning `true` when `reactorId === currentCombatantId && !free`. Used by the hook so the rule is unit-testable.

- [ ] **Step 1: Write the failing tests**
  - Unit: `reactionWastesSpellshape` is true for own turn non-free; false for another creature's turn; false for a free option; false when `currentCombatantId` is undefined.
  - Integration (`resolveReactions` with a fake `execute`, the pattern in `tests/dungeon-combat-player-reactions.test.mjs`): a reactor who is the current combatant with `pendingSpellshape` set in the stored turn state: after the reaction runs, `getAgentTurnState(combat, reactor.id).pendingSpellshape` is null and the other fields (`actionsRemaining`, `mapIncrement`) are unchanged. A reactor on someone else's turn: no `setAgentTurnState` call (spy), record of the current combatant untouched. A reaction that is declined (`decision.choice` null): record kept. An `execute` that throws: record kept and the other reactors still resolve. A reactor with no stored turn state (a PC reactor on a monster's turn): no throw, no write.
- [ ] **Step 2: Run to verify they fail**
  Run: `npx vitest run tests/dungeon-combat-spellshape.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement** the helper in `spellshape-pending.mjs` (export it; also re-export from `spellshape-state.mjs` only if that file re-exports its siblings, as it does for `spellshapeCastFailed`). In `resolveReactions`, after `ran.push(...)`: when `reactionWastesSpellshape({ currentCombatantId: combat.combatant?.id, reactorId: reactor.id, free: chosen.def?.free })` and `getAgentTurnState(combat, reactor.id).pendingSpellshape`, `await setAgentTurnState(combat, reactor.id, consumeSpellshape(getAgentTurnState(combat, reactor.id)))`. Wrap in the existing try so a failure logs and does not stop later reactors. Comment `// #2190: a reaction on the caster's own turn wastes a pending spellshape`.
- [ ] **Step 4: Bump the version.** `git fetch`; read `origin/main`'s `module.json` version and the highest released tag; use the next patch, never reuse; edit `download` to `.../releases/download/v<version>/module.zip`. Run `npx vitest run tests/module-manifests.test.mjs`. Expected: PASS.
- [ ] **Step 5: Run to verify they pass, then the reaction and spellshape suites**
  Run: `npx vitest run tests/dungeon-combat-spellshape.test.mjs tests/dungeon-combat-player-reactions.test.mjs tests/dungeon-combat-character-reactions.test.mjs tests/dungeon-combat-npc-reactions.test.mjs tests/dungeon-combat-own-event-reactions.test.mjs tests/spellshape-state.test.mjs`
  Expected: PASS. (One full-suite run on the branch, targeted only after a rebase.)
- [ ] **Step 6: Commit** `fix(#2190): a reaction on the caster's own turn wastes the spellshape (v<version>)`. Open the PR with `--auto`, merging with an explicit `--subject/--body` ("Refs #2190, stays open"), then comment and move the ticket to `verification`.

---

## Gate

- **Architecture impact:** none. No import added or removed (Task 2 may add one `spellshape-pending.mjs` import to `dungeon-combat.mjs`, which already imports from `spellshape-state.mjs`; if the import graph changes, run `update-architecture-docs` in the same PR).
- **Deployment impact:** `scripts/` and `tests/` only. World reload after the update; no restart, no `ops` ticket.
- **Verification (live, after merge, ticket to `verification`):** a caster with Reach Spell uses it, then a Stride, then tries a cast beyond normal range: refused or not offered. Same with Dizzying Spell, then a Strike, then a cast: no Dizzying rider.
- **Owner review points:** (1) free options (#1699) do not waste the spellshape; (2) non-spell candidates stay offered with the "wastes" note rather than being hidden.
