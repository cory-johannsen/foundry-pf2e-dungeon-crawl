# United Companion Token Seams Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A united minion companion, which has no combatant, is found by the reaction seam (unblocking #4089's Defend Our Union) and gets its Unified Stance extra Stride-or-Strike through a lord's-turn "Command the companion" candidate.

**Architecture:** Keep the system's rule that a minion has no combatant (`EncounterPF2e.createEmbeddedDocuments` refuses it; the Minion trait gives it no turn of its own). Two seams, both through the token stand-in `{ id, token, actor, tokenOnly: true }` that `united-companions.mjs` already builds (`tokenOnlyPartnerOf`): (1) `moduleCombatFor` (`reaction-intercept.mjs:651`) falls back to the damaged token's scene and returns the lord's combat with the stand-in as `target`; (2) a new leaf `scripts/command-companion.mjs` offers and executes "Command the companion" through an injected offer closure, exactly the `shieldOffer` / `battleFormOffer` pattern (#4026, #3958). `seedRestrictedExtraActions` and `combatantOpponents` are not touched.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-27-united-companion-token-seams-design.md` (Refs #4113, #4015, #4077, #4089, #2960; owner approved 2026-12-27).

**Depends on:** nothing unresolved. #4015's code is on `main` (`unitedCompanionOf` and `sharingPartnerOf` in `united-companions.mjs`, `scripts/unified-stance.mjs`), as are #3985 and #4077.

## Global Constraints

- **No combatant is created** (rules ground: the system drops a minion or eidolon combatant, and the Minion trait text says "Your minion acts on your turn in combat, once per turn, when you spend an action to issue it commands"). Never use `Combat.create` with combatants or a static `Combatant.createDocuments`.
- **Reaction seam:** `moduleCombatFor(actor, args)` keeps its current behavior first. Only when it finds no combatant, and the damaged token is a united companion of a combatant in a module combat (pair flags both ways: `unitedCompanionOf`'s test, read from the lord's side), it returns `{ combat, target: <stand-in> }`. A hit on a minion that is not a united companion still returns null. The three callers (lines ~679, ~732, ~793) all read `target.name` or pass `target` on; Task 1 checks the stand-in has what they read (`name`).
- **Command the companion** (lord's turn): offered only when the lord's united companion token has the Unified Stance effect (flag `unifiedStanceCompanion`, `unified-stance.mjs`; the effect carries `restrictedQuickened`, `restrictTo` Stride/Strike), the companion has not Commanded this turn, and it can Stride toward a foe or has one in reach. Executing it spends ONE lord action (the Command), then runs the companion's Stride or Strike through the stand-in; the companion's extra action is once per turn (the restriction of #2960's merged seeds). The companion Strikes with its own best Strike at variant 0, no multiple attack penalty of its own (the specifier's calls, flagged for the owner).
- **Named limits:** AI foes still do not target the companion (`combatantOpponents`, `combat-leaves.mjs:664`, unchanged); the companion has no turn of its own; no other minion type (summons, eidolons). If Task 1 finds the Stride and Strike primitives refuse a stand-in, Task 3 is dropped: ship Task 2 only and state "Command the companion" as a named limit in the PR and on #4113.
- Tests and fixtures use made-up names (the repo is public). `dungeon-combat.mjs` is frozen (#2388): this plan needs no edit to it; if one proves necessary it is a one-line call site, followed by the source-pin tests that `readFileSync` it. New `module.mjs` hook lines (none expected) obey the module-load test. Agents never bump `module.json`.
- Architecture impact: a new leaf and changed imports; Task 3 refreshes `docs/architecture.md` prose and the `GROUPS` list (`update-architecture-docs`); the generated graph and `docs/dungeon-combat-clusters.md` are never edited. Deployment impact: world reload (module code under `scripts/`).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| Companion token | a scene token whose actor has the `minion` trait and no combatant in `combat.combatants` | Task 1 |
| `args.token` in `interceptDamage` | placeable or document; `args.token.id` / `.document.id` | Task 1 (existing line 652) |
| Pair flags | `pairOf(actor)` `{ actorId, tokenId }`, both ways; an unlinked token's actor id is the base actor's | `united-companions.mjs` |
| Stand-in | `{ id: token.id, token, actor, isDefeated: false, tokenOnly: true }`; no `name` field today | Task 1 |
| Unified Stance effect | the companion actor's effect with flags `unifiedStanceCompanion` and `restrictedQuickened` | `unified-stance.mjs:45`, Task 1 live read |
| Stride/Strike primitives | what `strideByPosture` (`combat-death-and-movement.mjs:716`) and the Strike executors read off the combatant (`combatant.token`, `combatant.actor`, flags, `combat.combatants`) | Task 1 |

## Review Focus

- A hit on a minion token that is NOT a united companion: no combat found, nothing changes.
- A hit on a united companion while the lord is defeated or absent from the combat: null, not a crash.
- Two unlinked companion tokens sharing one base actor: the recorded `tokenId` decides, never the actor id alone.
- Command offered without the Unified Stance effect, with the companion at 0 HP, or already Commanded this turn: not offered.
- The companion's Strike on a foe the lord cannot reach: the companion's own reach and position decide, not the lord's.
- `combatantOpponents` still excludes the companion (a foe never picks it).

## File Structure

- Modify `scripts/reaction-intercept.mjs` (`moduleCombatFor`), `scripts/united-companions.mjs` (one exported helper).
- Create `scripts/command-companion.mjs` (offer, execute); modify `scripts/agent-candidates.mjs` (one offer parameter), `scripts/combat-agent-turn.mjs` and the executor dispatch beside the Shield-cantrip lines of #4026 (`git show 33ce78cc4 --stat` lists the touched files: `combat-agent-loop.mjs`, `combat-leaves-3.mjs`, `agent-action-display.mjs`, `form-state.mjs`).
- Create `tests/united-companion-token-seams.test.mjs`, `tests/command-companion.test.mjs`.

### Task 1: Live reads (read-only; the ops-verifier does any live query in the zz scratch scope, `noRewards` and `holdAi`; the worker does no live writes)

**Files:** none changed; findings go in the PR body.

- [ ] **Step 1:** Read what `moduleCombatFor` and `interceptDamage` see for a hit on a united minion token (`args.token`, `args.token.id`), and the live shape of the companion's Unified Stance effect.
- [ ] **Step 2:** Read the code of `strideByPosture`, `executeStrideStrikeChain` (`combat-death-and-movement.mjs:716, 829`), `strikeInReach`/`inStrikeReach` (`combat-leaves-2.mjs:433, 2597`) and the Strike executor, listing every combatant field and `combat.combatants` lookup each reads. Decide: accepts a stand-in as is; or accepts it after the stand-in gains named fields (then Task 2 adds them to `tokenOnlyPartnerOf`); or refuses it (then Task 3 is dropped, see Global Constraints). Record the decision.
- [ ] **Step 3:** Read how the three `moduleCombatFor` callers use `target` (`name`, passed to `adjustmentsFor`, `interceptDamage`'s reaction collector) and list what the stand-in must carry.

### Task 2: The reaction seam

**Files:**
- Modify: `scripts/united-companions.mjs`, `scripts/reaction-intercept.mjs:651`
- Test: `tests/united-companion-token-seams.test.mjs` (new)

**Interfaces:**
- Consumes: `pairOf(actor)`, `unitedCompanionOf(actor, scene, opts)`, `tokenOnlyPartnerOf(combat, combatant)` (private today), `combatantForTokenId(combat, tokenId)`, `isModuleCombat(combat)`.
- Produces: `companionStandInFor(combat, token): { combatant, standIn } | null` exported from `united-companions.mjs` (the lord's combatant and the stand-in for `token`, or null); the stand-in gains a `name` (the token's name) and any field Task 1 Step 3 lists. `moduleCombatFor` returns `{ combat, target: standIn }` through it.

- [ ] **Step 1: Write the failing tests** in `tests/united-companion-token-seams.test.mjs` with live-shaped fixtures (minion actor type `npc` with the `minion` trait, tokens with ids, pair flags both ways, combat with one lord combatant, module combat flag):
  - `it("a hit on a united companion token finds the lord's combat and the stand-in")`
  - `it("a hit on a minion that is not a united companion finds nothing")`
  - `it("two unlinked companion tokens of one base actor: the recorded token id decides")`
  - `it("a lord that is not in a module combat finds nothing")`
  - `it("a real combatant still wins over the fallback")`
- [ ] **Step 2:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/united-companion-token-seams.test.mjs tests/united-companions.test.mjs tests/reaction-intercept.test.mjs`. Expected: new cases FAIL.
- [ ] **Step 3: Implement** `companionStandInFor` (never throws; null on any doubt) in `united-companions.mjs`, reusing `tokenOnlyPartnerOf` from the lord's side (find the lord's combatant by the companion's pair flag, then the stand-in); extend `moduleCombatFor` with the fallback after its current logic returns null.
- [ ] **Step 4:** Rerun Step 2's command plus the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), `tests/combat-module-cycles.test.mjs` and `tests/module-load-safety.test.mjs`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(#4113): a united companion is found by the reaction seam`.

### Task 3: Command the companion (only if Task 1 Step 2 accepts a stand-in)

**Files:**
- Create: `scripts/command-companion.mjs`
- Modify: `scripts/agent-candidates.mjs` (`buildCandidateList` gains `commandOffer = null`, spliced before endTurn beside `shieldOffer`), `scripts/combat-agent-turn.mjs` (the closure, beside `shieldOffer: shieldOfferFor(combatant)`), the executor dispatch and display files #4026 touched, `docs/architecture.md`
- Test: `tests/command-companion.test.mjs` (new)

**Interfaces:**
- Consumes: `unitedCompanionOf`, `companionStandInFor` (Task 2), `strideByPosture`, the Strike executor used by `ally-reaction-grants.mjs` (#1949), injected as core functions as that leaf does.
- Produces: `commandOfferFor(combatant): (candidates, actionsRemaining) => Candidate[]`; `executeCommandCompanion(combat, combatant, candidate, core): Promise<{ performed: boolean }>`; `COMMAND_COMPANION_KIND = "commandCompanion"`.

- [ ] **Step 1: Write the failing tests** (live-shaped lord and minion with no combatant, Unified Stance effect on the companion):
  - `it("offered with the effect and a foe in Stride range or reach")`
  - `it("not offered without the effect, with the companion at 0 HP, or after Commanding this turn")`
  - `it("executing spends exactly one lord action and the companion acts once")`
  - `it("the companion's Stride and Strike run through the stand-in; the Strike is variant 0 with the companion's own best Strike")`
  - `it("combatantOpponents still excludes the companion")`
- [ ] **Step 2:** Run `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/command-companion.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the three exports; the candidate carries the target foe chosen by the companion's own position (nearest foe in reach, else the nearest to Stride toward); the one-action cost is the candidate's; once-per-turn is recorded in the turn state the way the `restrictedQuickened` extra action expires (`expiresAt`).
- [ ] **Step 4:** Wire the offer parameter, closure and executor dispatch by copying the `shieldOffer` wiring of commit 33ce78cc4 file by file; if any edit lands in `dungeon-combat.mjs`, run the source-pin tests (`grep -l "dungeon-combat.mjs" tests/*.test.mjs`).
- [ ] **Step 5:** Update `docs/architecture.md` prose and `GROUPS` for the new leaf; run `tests/architecture-docs*.test.mjs` if present and Step 2's command plus the scan guards. Expected: PASS.
- [ ] **Step 6:** Commit `feat(#4113): Command the companion`.

## Gate

Targeted tests green; `test` green on the PR. Live check by the ops-verifier (zz scratch scope, `noRewards`, `holdAi`): a GM-driven hit on the united minion reaches the reaction collector with the lord as reactor; Command spends one lord action and the companion Strides or Strikes once. Deployment impact: world reload. PR body "Refs #4113, stays open" (no closing keyword). When the code merges, the dispatcher unblocks #4089.

## Self-review

- Spec coverage: reaction seam (Task 2), Command candidate (Task 3), AI-foe limit (Global Constraints, `combatantOpponents` test), stand-in fallback (Task 1 Step 2 and the Task 3 gate), live-shaped tests, architecture refresh.
- Spec vs code: the #4089 plan said `unitedCompanionOf` was not on `main`; it is now (`united-companions.mjs:194`), so #4089's dependency becomes this seam only (its plan is patched in this PR).
- Types: `companionStandInFor`, `commandOfferFor`, `executeCommandCompanion` and `COMMAND_COMPANION_KIND` are named the same throughout.
- Proportion: two seams and one leaf.
