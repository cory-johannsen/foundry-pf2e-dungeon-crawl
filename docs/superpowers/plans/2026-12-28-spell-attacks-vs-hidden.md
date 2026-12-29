# Spell Attacks Against Hidden Opponents Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A single spell attack (`castAttack`), Cascading Ray, Split Shot and Split Hex can be offered against and executed on an opponent the light model reads as hidden, with the DC 11 flat check rolled first by the executors that already roll it.

**Architecture:** No new flat-check code (#4081 and #4107 put `lightFlatCheckMisses(..., { attackName: "spell attack" })` in every spell-attack executor). The change is the target pool and the resolver: pass `hiddenOpponents` to `buildAttackSpellCandidates`; swap `resolveOpponentForTurn` for `resolveAttackTargetForTurn` (`combat-leaves-4.mjs:381`) at four execution sites; feed the hidden foes to Cascading Ray's entry builder only. Executors that roll no flat check keep the observed-only resolver.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-27-spell-attacks-vs-hidden-design.md` (Refs #4108, #4075, #4081, #4107; #4130 is the single Elemental Blast and is not duplicated).

**Depends on:** nothing unresolved (#4075, #4081, #4107 and #4130 code is on `main`).

## Global Constraints

- **Rule (Hidden):** a creature targeting a hidden creature "with an attack, spell, or other effect" must first succeed at a DC 11 flat check. A failed check spends the action and rolls no attack.
- **Sites (locate by symbol):**
  1. `buildCandidateList` in `scripts/agent-candidates.mjs` (~2346): `buildAttackSpellCandidates({ readyAttackSpells, opponents: [...opponents, ...hiddenOpponents], ... })`, as Strike gets (~2336). Remove the stale comment "not hiddenOpponents: castAttackSpellAndApplyRoll rolls no DC 11 flat check". The candidate summary uses `hiddenNote` (`agent-candidates.mjs:246`, "[hidden: DC 11 flat check first]") as the Strike summary does. `withinRangeAndSight` is unchanged.
  2. `applyAgentDecision`'s `castAttack` branch in `scripts/combat-agent-loop.mjs` (~857): `resolveAttackTargetForTurn` (already imported at line 61).
  3. `scripts/spellshape-extra-targets.mjs`: the three `(core?.resolveOpponent ?? resolveOpponentForTurn)` defaults (~88 `legalSecond`, ~122 `castSplitShot`, ~177 `castSplitHex`) become `resolveAttackTargetForTurn` (the import at line 13 changes). `castSplit` is called without `core.resolveOpponent` from the loop, so the default is what runs.
  4. Cascading Ray: the `cascadingRay` branch of `computeSpellstrikeVocabularyEntries` (`combat-leaves-4.mjs` ~2006) also iterates hidden foes (a new `ctx.hiddenOpponents`, the `featTargets` row of `hiddenOpponentFacts`, passed from `combat-agent-turn.mjs` ~369 as `hiddenFacts.featTargets`); the other Spellstrike kinds (`magusAnalysis` etc.) keep `foes` only. The executor (`combat-npc-abilities.mjs` ~1098) resolves with `resolveAttackTargetForTurn`; the two imports change (`combat-leaves-4.mjs` exports it).
- **Unchanged:** `cast`, `castDebuff`, area spells and every other executor keep `resolveOpponentForTurn`, so a model-supplied id naming a hidden creature is still refused there. Stealth-matrix hidden, undetected or unnoticed opponents stay unlisted (#4075's named limit).
- **Named limit (flagged for the owner; tracked as #4132):** single-target save-based and debuff spells (`cast`, `castDebuff`) roll no flat check and are not offered against hidden foes, though RAW covers "an attack, spell, or other effect". Out of scope: it is ticket #4132 (in spec), a named limit and NOT a task here. The worker must not touch the `cast` or `castDebuff` candidate builders or executors in this PR; the "cast and castDebuff are still not offered" tests only pin today's behavior.
- **Doc comments to update:** `lightHiddenOpponents` in `combat-leaves-3.mjs` (~198: "a spell attack does not, so it is not offered") and `resolveAttackTargetForTurn` (`combat-leaves-4.mjs` ~377: "ONLY the Strike execution calls it") list the new callers.
- Tests and fixtures use made-up names (the repo is public). `dungeon-combat.mjs` is not touched. Agents never bump `module.json`.
- Architecture impact: none (no new imports between modules beyond existing ones). Deployment impact: world reload (module scripts only).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| Hidden summary | `{ id, name, distanceSquares, hp, hasLineOfSight, visibility: "hidden" }` | `hiddenOpponentFacts` (`combat-leaves-4.mjs:395`), Task 1 |
| Hidden feat target | adds `tokenUuid, token, distanceFeet, actor` | same |
| Spell candidate range | `readyAttackSpells[].rangeSquares` vs the summary's `distanceSquares` | Task 1 |
| Resolver | `hiddenTargets(combat, combatant)` returns Combatants (not summaries) | `combat-leaves-4.mjs:386` |

## Review Focus

- A hidden foe beyond the spell's range or with no line of sight: not offered.
- A failed flat check: the action is spent, no attack rolled, no damage; a pass rolls the attack once.
- Split Shot / Split Hex with a hidden primary and observed second, and the reverse: each target rolls its own check.
- `cast` and `castDebuff` against a hidden foe: not offered, and a model-supplied hidden id is refused.
- A stealth-matrix hidden foe, and a downed player character (`hiddenTargets` already excludes it): still not offered.
- Cascading Ray: only `cascadingRay` entries gain hidden foes; `magusAnalysis` does not.

## File Structure

- Modify `scripts/agent-candidates.mjs`, `scripts/combat-agent-loop.mjs`, `scripts/spellshape-extra-targets.mjs`, `scripts/combat-leaves-4.mjs`, `scripts/combat-npc-abilities.mjs`, `scripts/combat-agent-turn.mjs` (one argument), `scripts/combat-leaves-3.mjs` (a comment).
- Create `tests/hidden-spell-attack-candidates.test.mjs`; extend `tests/agent-candidates-hidden-targets.test.mjs`.

### Task 1: Live reads (read-only; the ops-verifier does any live query in the zz scratch scope, `noRewards`, `holdAi`)

**Files:** none changed; findings go in the PR body.

- [ ] **Step 1:** Read a hidden opponent summary and a `readyAttackSpells` entry live in a darkened scene (caster without darkvision), and confirm the spell's `rangeSquares` check against the summary's `distanceSquares` offers it.
- [ ] **Step 2:** Confirm `castAttackSpellAndApplyRoll` (`combat-self-and-casts.mjs` ~1418), `castSplitShot`/`castSplitHex` (`spellAttackFlatMiss`, ~110) and the Cascading Ray executor (~1117) each roll the check before the attack roll, and that a miss still spends the action (read the code; the spec says yes).

### Task 2: Single spell attacks and Split Shot / Split Hex

**Files:**
- Modify: `scripts/agent-candidates.mjs`, `scripts/combat-agent-loop.mjs`, `scripts/spellshape-extra-targets.mjs`, `scripts/combat-leaves-3.mjs` (comment)
- Test: `tests/hidden-spell-attack-candidates.test.mjs` (new), `tests/agent-candidates-hidden-targets.test.mjs`

**Interfaces:**
- Consumes: `resolveAttackTargetForTurn(combat, combatant, id)`, `hiddenNote(opponent, text)`.
- Produces: `buildAttackSpellCandidates` accepts hidden summaries in `opponents` and names the flat check in their summary; no new exports.

- [ ] **Step 1: Write the failing tests** (live-shaped summaries from `hiddenOpponentFacts`, caster in total darkness):
  - `it("a castAttack spell is offered against a hidden foe with the DC 11 note")` (in `agent-candidates-hidden-targets.test.mjs`)
  - `it("a hidden foe out of range or out of sight is not offered a castAttack")`
  - `it("cast and castDebuff candidates never name a hidden foe")`
  - `it("applyAgentDecision resolves a castAttack on a hidden foe, rolls the flat check first; a miss spends the action and rolls no attack")`
  - `it("Split Shot and Split Hex pair a hidden primary with an observed second and the reverse; each target rolls its own check")`
  - `it("a model-supplied hidden id is refused by cast and castDebuff")`
  - `it("a stealth-matrix hidden foe is still not offered")`
- [ ] **Step 2:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hidden-spell-attack-candidates.test.mjs tests/agent-candidates-hidden-targets.test.mjs`. Expected: new cases FAIL.
- [ ] **Step 3: Implement** sites 1 to 3 of Global Constraints and the `lightHiddenOpponents` / `resolveAttackTargetForTurn` comments.
- [ ] **Step 4:** Rerun Step 2's command plus `tests/spellshape-extra-targets*.test.mjs`, `tests/hidden-blast-candidates.test.mjs`, `tests/spell-attack-flat-check*.test.mjs` (find with `ls tests | grep -i "flat\|split"`), and the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5:** Commit `feat(#4108): spell attacks may target a light-hidden foe`.

### Task 3: Cascading Ray

**Files:**
- Modify: `scripts/combat-leaves-4.mjs` (~2006), `scripts/combat-agent-turn.mjs` (~369), `scripts/combat-npc-abilities.mjs` (~1098)
- Test: `tests/hidden-spell-attack-candidates.test.mjs`

**Interfaces:**
- Consumes: `hiddenFacts.featTargets`, `resolveAttackTargetForTurn`.
- Produces: `computeSpellstrikeVocabularyEntries(actor, opponents, actionsRemaining, ctx)` reads optional `ctx.hiddenOpponents` (Array, default `[]`) in the `cascadingRay` branch only.

- [ ] **Step 1: Write the failing tests:**
  - `it("Cascading Ray names a hidden foe within 120 ft and line of sight")`
  - `it("magusAnalysis does not name a hidden foe")`
  - `it("the Cascading Ray executor rolls the flat check for a hidden target; a miss rolls no ray")`
  - `it("a hidden foe the Spellstrike already damaged is not offered")`
- [ ] **Step 2:** Run the Task 2 command on the test file. Expected: FAIL.
- [ ] **Step 3: Implement** site 4: iterate `[...foes, ...hiddenFoes]` in the `cascadingRay` branch only, with the summary noting the DC 11 flat check; pass `hiddenOpponents: hiddenFacts.featTargets` in the ctx; swap the executor's resolver.
- [ ] **Step 4:** Rerun the Task 2 Step 4 command plus `tests/spellstrike*.test.mjs` and `tests/cascading-ray*.test.mjs` (`ls tests | grep -i "spellstrike\|cascad"`). Expected: PASS.
- [ ] **Step 5:** Commit `feat(#4108): Cascading Ray may target a light-hidden foe`.

## Gate

Targeted tests green; `test` green on the PR. Live check by the ops-verifier (zz scratch scope, `noRewards`, `holdAi`): a caster in total darkness with an attack spell against a foe is offered it with the DC 11 note, and the card shows the flat check before the attack. Deployment impact: world reload. PR body "Refs #4108, stays open" (no closing keyword).

## Self-review

- Spec coverage: candidates (Task 2), castAttack resolver (Task 2), Split Shot/Hex first and second target (Task 2), Cascading Ray pool and executor (Task 3), doc comments (Task 2 Step 3), non-goals (Global Constraints).
- Spec vs code: the spec says the Cascading Ray builder pool "needs the hidden foes"; `computeSpellstrikeVocabularyEntries` serves every Spellstrike kind from one `foes` list, so a separate `ctx.hiddenOpponents` read only in the `cascadingRay` branch keeps `magusAnalysis` and the others observed-only.
- Types: `resolveAttackTargetForTurn`, `ctx.hiddenOpponents` and `hiddenFacts.featTargets` are named the same throughout.
- Proportion: five one-line swaps and one loop change.
