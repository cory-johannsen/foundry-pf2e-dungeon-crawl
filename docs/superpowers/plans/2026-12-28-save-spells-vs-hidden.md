# Save and Debuff Spells Against Hidden Targets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The single-target save and debuff spells (`cast`, `castDebuff`, `castDualHarm`) and Split Hex's save mode can be offered against a light-hidden opponent, and roll the Hidden flat check (DC 11; concealed DC 5) after the cast and before any save.

**Architecture:** Mirror #4108. (1) The hidden pool joins the three builders. (2) The executors resolve through `resolveAttackTargetForTurn` (`combat-leaves-4.mjs:381`). (3) `lightFlatCheckMisses(combat, combatant, target, { attackName: "spell" })` runs after `castSpellEntry` spends the action and before the save; a miss runs no save and applies nothing. `castSpellAndApplySave` serves both `cast` and `castDualHarm`, so one check there covers both. The reviewed-row debuff route needs a per-target hook inside `castSpellDegreeRow`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-28-save-spells-vs-hidden-design.md` (Refs #4132, #4108, #4075, #4081, #4107).

**Depends on:** #4108's code (plan PR #4133, code NOT on `main`; dispatched to worker-1). It edits the same files: `agent-candidates.mjs` (`buildCandidateList` lines), `combat-agent-loop.mjs` (the `castAttack` branch), `spellshape-extra-targets.mjs` (the `resolveAttackTargetForTurn` defaults and the import) and the two doc comments. This plan assumes those changes are on `main`. The ticket carries `blocked` until #4108's code merges; the dispatcher unblocks it.

## Global Constraints

- **Rule (pf2e 8.7.2 condition text):** Hidden: the creature "must succeed at a flat check (DC 11) when targeting you with an attack, spell, or other effect or it fails to affect you. Area effects aren't subject to this flat check." Concealed is DC 5, same exemption.
- **Sites (locate by symbol):**
  1. `buildCandidateList` (`agent-candidates.mjs` ~2344, ~2347): `buildSpellCandidates` and `buildDebuffSpellCandidates` receive `opponents: [...opponents, ...hiddenOpponents]`; the summary uses `hiddenNote` (`agent-candidates.mjs:246`) as Strike's does. `castDualHarm` is different: `buildDualNatureSpellCandidates` takes no opponents, its `tier.harmTargets` are computed in `combat-agent-turn.mjs` (~845, `readyDualNatureSpells`): Task 1 reads that code; Task 2 adds the hidden foes there (harm side only, never `healTargets`) and the `hiddenNote` to the harm summary.
  2. `combat-agent-loop.mjs` branches `cast` (~832), `castDebuff` (~867) and `castDualHarm` (~973): `resolveAttackTargetForTurn` replaces `resolveOpponentForTurn` (import at line 61). `castDualHeal` and every other branch are untouched.
  3. `spellshape-extra-targets.mjs`: Split Hex's `isSave` branch (`resolveOne`, ~196) rolls the flat check per target before `applySaveSpellOutcome`, as its attack mode does (#4107, `spellAttackFlatMiss`). Its attack-mode label is "spell attack"; the save-mode call uses `attackName: "spell"`.
  4. Flat check in `castSpellAndApplySave` (`combat-self-and-casts.mjs:1322`): after `castSpellEntry`, before `applySaveSpellOutcome`. In `castDebuffSpellAndApplyCondition` (`combat-strike-reactions.mjs:1090`): after `castSpellEntry`, before `rollSaveWithReactions`.
  5. Reviewed-row route: `castSpellDegreeRow` (`spell-degree-cast.mjs:272`) gains `opts.skipTarget?: (target) => Promise<boolean>`, called per target after the cast and the immunity-window skip and before `rollSaveWithReactions`; a true answer records the line "<name>: unaffected" and `continue`s (no result entry). `castDebuffViaDegreeRow` (`cast-debuff-degree-route.mjs:17`) passes `skipTarget` built from `lightFlatCheckMisses`; the hazard caller (`hazard-routine-cast.mjs:160`) passes none, so hazards are unchanged. A spell with a reviewed row must not skip the check.
- **Result on a miss (the specifier's call, flagged for the owner):** these paths return save degrees, where "failure" means the target failed its save, so a flat miss must not return "failure". It returns the "unaffected" result: `"success"` with nothing applied (no damage, not the basic-save half), plus the chat card `lightFlatCheckMisses` already posts. For the degree-row route a skipped target yields `{ handled: true, outcome: "success" }` with nothing applied. Task 1 confirms every consumer of these return values (`combat-agent-loop.mjs` result handling, `recordCreatureEvent`, the action display, sound) reads it as no effect.
- **Named limits:** area spells (exempt by RAW); stealth-matrix hidden, undetected and unnoticed opponents (#4075); `castDualHeal` and self-targeted spells; non-spell effects that target a hidden creature (NPC prose abilities, feat actions). Executors that roll no check keep `resolveOpponentForTurn`, so a model-supplied hidden id is still refused there.
- Update the two comments #4108 edits (`lightHiddenOpponents` in `combat-leaves-3.mjs`, `resolveAttackTargetForTurn` in `combat-leaves-4.mjs`) to list these callers too.
- Tests and fixtures use made-up names (the repo is public). `dungeon-combat.mjs` is not touched. Agents never bump `module.json`.
- Architecture impact: none expected (`combat-strike-reactions.mjs` may gain an import of `lightFlatCheckMisses` from `combat-leaves.mjs`; if the import graph changes, update `docs/architecture.md` prose). Deployment impact: world reload (module scripts only).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| Hidden summary | `{ id, name, distanceSquares, hp, hasLineOfSight, visibility: "hidden" }` (`hiddenOpponentFacts`, `combat-leaves-4.mjs:395`) | Task 1 |
| Dual-harm tier targets | `tier.harmTargets[]` rows from `combat-agent-turn.mjs` ~845 | Task 1 |
| Degree-row result | `{ results: [{ targetId, name, outcome, applied }], notes, dc }`; `castDebuffViaDegreeRow` returns `{ handled, outcome }` | Task 1 |
| Save outcome strings | `"criticalSuccess" \| "success" \| "failure" \| "criticalFailure"` | `DEGREE_OUTCOMES` |

## Review Focus

- A failed flat check on a basic-save spell: no damage at all (not the half-on-success), the action spent, one chat card.
- A reviewed-row debuff (Paralyze, Enfeeble) against a hidden foe rolls the check before its save; a hazard's cast of the same row is unchanged.
- Split Hex save mode: each target rolls its own check; a miss on one does not stop the other.
- Concealed (DC 5) versus hidden (DC 11) picked by `lightFlatCheckMisses`'s own visibility read.
- Area spells, `castDualHeal`, a stealth-matrix hidden foe and a downed player character: unchanged.
- A pass rolls the save exactly once.

## File Structure

- Modify `scripts/agent-candidates.mjs`, `scripts/combat-agent-turn.mjs` (the dual-harm pool), `scripts/combat-agent-loop.mjs`, `scripts/combat-self-and-casts.mjs`, `scripts/combat-strike-reactions.mjs`, `scripts/spell-degree-cast.mjs`, `scripts/cast-debuff-degree-route.mjs`, `scripts/spellshape-extra-targets.mjs`, `scripts/combat-leaves-3.mjs` and `scripts/combat-leaves-4.mjs` (comments only).
- Create `tests/hidden-save-spell-candidates.test.mjs`.

### Task 1: Live reads and the consumer check (read-only; live queries go to the ops-verifier in the zz scratch scope, `noRewards`, `holdAi`)

**Files:** none changed; findings go in the PR body.

- [ ] **Step 1:** Read the live shapes in the table above, and where `tier.harmTargets` is built (`combat-agent-turn.mjs` ~845), recording how the range and line-of-sight test is applied so hidden foes can join it.
- [ ] **Step 2:** Read `castSpellDegreeRow` and confirm the `skipTarget` seam (after the cast, before the save) runs inside `withModuleRoll`/`withDialogsOff` and that a skipped target leaves `results` consistent for `castDebuffViaDegreeRow`'s `results[0]?.outcome` (it would be undefined: make the route return `"success"` itself when the skip fired).
- [ ] **Step 3:** List every consumer of the return values of `castSpellAndApplySave` and `castDebuffSpellAndApplyCondition` (`combat-agent-loop.mjs` after each branch, `recordCreatureEvent`, `agent-action-display.mjs` `SINGLE_SAVE_TYPES`, sound) and confirm `"success"` with nothing applied reads as "no effect". Record any consumer that reads it as "the target saved" and its consequence.

### Task 2: Offers and executors

**Files:**
- Modify: `scripts/agent-candidates.mjs`, `scripts/combat-agent-turn.mjs`, `scripts/combat-agent-loop.mjs`
- Test: `tests/hidden-save-spell-candidates.test.mjs` (new)

**Interfaces:**
- Consumes: `resolveAttackTargetForTurn(combat, combatant, id)`, `hiddenNote(opponent, text)`, `hiddenOpponentFacts`.
- Produces: `cast`, `castDebuff` and `castDualHarm` candidates may name a hidden foe (summary ends "[hidden: DC 11 flat check first]"); no new exports.

- [ ] **Step 1: Write the failing tests** (live-shaped hidden summaries; caster in total darkness):
  - `it("a single-target save spell, a debuff and a dual-harm harm tier are offered against a hidden foe with the DC 11 note")`
  - `it("a hidden foe out of range or sight is not offered")`
  - `it("castDualHeal never names a hidden foe; area spells never do")`
  - `it("applyAgentDecision resolves cast, castDebuff and castDualHarm on a hidden foe")`
  - `it("a model-supplied hidden id is still refused by castArea and castDualHeal")`
  - `it("a stealth-matrix hidden foe is still not offered")`
- [ ] **Step 2:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hidden-save-spell-candidates.test.mjs tests/agent-candidates-hidden-targets.test.mjs`. Expected: new cases FAIL.
- [ ] **Step 3: Implement** sites 1 and 2 and the comment updates.
- [ ] **Step 4:** Rerun Step 2's command and the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5:** Commit `feat(#4132): save and debuff spells may target a light-hidden foe`.

### Task 3: The flat check

**Files:**
- Modify: `scripts/combat-self-and-casts.mjs`, `scripts/combat-strike-reactions.mjs`, `scripts/spell-degree-cast.mjs`, `scripts/cast-debuff-degree-route.mjs`, `scripts/spellshape-extra-targets.mjs`
- Test: `tests/hidden-save-spell-candidates.test.mjs`, `tests/spell-degree-cast*.test.mjs`

**Interfaces:**
- Consumes: `lightFlatCheckMisses`.
- Produces: `castSpellDegreeRow`'s `opts.skipTarget: (target) => Promise<boolean>`; `castSpellAndApplySave`, `castDebuffSpellAndApplyCondition` and `castDebuffViaDegreeRow` return `"success"` (no effect applied) on a flat miss.

- [ ] **Step 1: Write the failing tests:**
  - `it("a flat miss spends the action, rolls no save and applies no damage (basic save: not even half)")`
  - `it("a flat pass rolls the save once, as before")`
  - `it("a concealed foe rolls DC 5")`
  - `it("castDebuff: a miss applies no condition; a pass applies the degree's condition")`
  - `it("a reviewed-row debuff rolls the check before its save; the hazard cast of the same row passes no skipTarget and is unchanged")`
  - `it("Split Hex save mode rolls the check per target; a miss on one leaves the other resolved")`
  - `it("an area spell rolls no flat check")`
- [ ] **Step 2:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hidden-save-spell-candidates.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement** sites 3 to 5 with the miss result of Global Constraints.
- [ ] **Step 4:** Rerun Step 2's command plus `tests/spell-degree-cast*.test.mjs`, `tests/cast-debuff-degree-route*.test.mjs`, `tests/hazard-routine-cast*.test.mjs`, `tests/spellshape-extra-targets*.test.mjs`, `tests/hidden-spell-attack-candidates.test.mjs` and the scan guards (find names with `ls tests | grep -i "degree\|debuff\|split\|hazard-routine"`). Expected: PASS.
- [ ] **Step 5:** Commit `feat(#4132): the flat check for save and debuff spells`.

## Gate

Targeted tests green; `test` green on the PR. Live check by the ops-verifier (zz scratch scope, `noRewards`, `holdAi`): a caster in total darkness with a save spell against a foe is offered it with the DC 11 note, and the flat check card comes before the save. Deployment impact: world reload. PR body "Refs #4132, stays open" (no closing keyword).

## Self-review

- Spec coverage: builders (Task 2), executors (Task 2), flat check in the three executors and Split Hex save mode (Task 3), reviewed-row seam picked as `skipTarget` (Global Constraints 5, Task 3), "unaffected" result confirmed by Task 1 Step 3, named limits, tests.
- Spec vs code: `castDualHarm` has no `opponents` parameter (its targets come from `tier.harmTargets` in `combat-agent-turn.mjs`), so the hidden pool is added there, not in the builder call; `castSpellAndApplySave` serves both `cast` and `castDualHarm`, so one check covers both.
- Dependency: same files as #4108; the plan assumes its code is on `main`.
- Types: `skipTarget`, `hiddenNote` and `resolveAttackTargetForTurn` are named the same throughout.
- Proportion: three pool changes, three resolver swaps, one check per executor and one hook.
