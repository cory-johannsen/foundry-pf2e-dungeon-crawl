# Forced Reaction Decision Test Hook Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM-only, scratch-only `module.api.testing` hook that forces a decision-row reaction (Icy Protection #2149 and every other `decision: true` row) to accepted or declined without the agent service.

**Architecture:** A new leaf `scripts/forced-decisions.mjs` holds the in-memory rules and the log. `resolveReactions` (`scripts/combat-leaves-3.mjs`) asks the leaf for a forced `requestDecision` at the one line where it picks the requester, and passes the answer through `decideReaction` untouched; one more call marks the returned decision `source: "forced"`. The leaf also builds the three `testing` functions, which `module.mjs` spreads into the existing `testing` object.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-forced-reaction-decision-hook-design.md` (#4188, PR #4200).

## Global Constraints

- GM only (`game.user.isGM`), the same `assertGM` shape as `scratch-dungeon.mjs`. No agent-service call for a forced decision, no settings write, rules in memory only, keyed by combat id.
- Scratch = a #4177 scratch scene (`isScratchScene`: flag AND `zz-scratch` prefix) OR a `noRewards` scene (`noRewardsScene`) that is not real play (`!isRealPlayScene`). Checked when arming (throws, arms nothing) and again at decision time (the normal path runs when it no longer holds).
- Never applies to a player-controlled reactor (`!reactor.getFlag(MODULE_ID, "agentControlled")`): their prompt path is unchanged.
- `uses` default 1, cap 5 (a larger or non-integer value throws). `accept` default true. Matching: the rule's `defId` must be among the group's offered def ids; `reactorId`, when given, must equal the reactor's id. A rule that matches nothing changes nothing.
- Rules are dropped on combat deletion, by `deleteScratchDungeon`, by `clearForcedDecisions`, and after `uses` decisions.
- The decision comes back `source: "forced"`, rationale `"test hook"`. Log row: `{ defId, reactorId, round, outcome: "accepted" | "declined" }`.
- `decideReaction` (`npc-reactions.mjs`) is untouched. `scripts/dungeon-combat.mjs` is not edited (#2388). `combat-leaves-3.mjs` gets one-line call sites only; run its source-pin tests after the edit.
- New `module.mjs` lines obey the module-load test: no `game` or socket read at load, and hook registration through `safeRegister`. Foundry 14 only. Agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Group option | `{ reactor, def, ctx }`; `def.id` is the registry id, `def.decision` a boolean | `resolveReactions` source, `REACTION_DEFS` |
| Candidate id | `reaction:<defId>:<reactorId>` from `optionCandidateId(option, reactorId)` (do not rebuild by hand; see `reactionCandidateId`, `npc-reactions.mjs`); `decline` for a decline | `decideReaction` source |
| `requestDecision({ candidates })` | resolves `{ candidateId, rationale }` or null; `decideReaction` maps a picked id to `source: "model"` | `decideReaction` source |
| Reactor | a Combatant: `reactor.id`, `reactor.token`, `reactor.getFlag(MODULE_ID, "agentControlled")` (true for AI) | `resolveReactions` source |
| Scene of a combat | `combat.scene` (Scene document) or `game.scenes.get(combat.sceneId)`; scene flags via `scene.getFlag(MODULE_ID, key)` or `scene.flags[MODULE_ID][key]` | `scratch-rewards.mjs`, `scratch-dungeon.mjs` |
| Combat round | `combat.round` (number) | `getReactionUsed(combat, id, combat.round)` |

Task 1's fixtures use these shapes (a combatant with `getFlag`, a scene with both `getFlag` and `flags` forms), and Task 3 reads the live shape once, read-only, via the ops-verifier.

## Review Focus

- Arming on a real-play combat or a non-GM user throws and arms nothing (Task 1).
- The scene stops being scratch between arming and the decision: the normal path runs, no use is consumed, nothing is logged (Task 1).
- A rule for a def that is not offered, or a different `reactorId`, leaves the reaction to the normal path (Task 1).
- Several options offered with one rule: only the named one is picked, not another (Task 1).
- Two reactors with the same def and a rule without `reactorId`: the first decision consumes the use, the second reactor runs the normal path (Task 1).

## File Structure

- Create `scripts/forced-decisions.mjs`: the rule store, matching, the forced requester, the log, `createForcedDecisionApi(deps)`.
- Modify `scripts/combat-leaves-3.mjs` (`resolveReactions`): two one-line call sites.
- Modify `scripts/scratch-dungeon.mjs` (`deleteScratchDungeon`): an optional `afterDelete` dep.
- Modify `scripts/module.mjs`: spread the API into `testing`, one `deleteCombat` line.
- Modify `docs/architecture.md` and the `GROUPS` list (via the `update-architecture-docs` skill).
- Tests: `tests/forced-decisions.test.mjs`, `tests/forced-decisions-resolve.test.mjs`, `tests/forced-decisions-wiring.test.mjs`.

### Task 1: The leaf `forced-decisions.mjs`

**Files:**
- Create: `scripts/forced-decisions.mjs`
- Test: `tests/forced-decisions.test.mjs`

**Interfaces:**
- Consumes: `isScratchScene` (`scratch-dungeon.mjs`), `noRewardsScene` and `isRealPlayScene` (`scratch-rewards.mjs`), `optionCandidateId` or `reactionCandidateId` (`npc-reactions.mjs`; use whichever `decideReaction` uses, and import it from there). If importing `scratch-rewards.mjs` makes `tests/combat-module-cycles.test.mjs` fail, inject the scene check instead: export `setScratchSceneCheck(fn)` and have `module.mjs` call it in a `ready` hook.
- Produces:
  - `MAX_FORCED_USES = 5`.
  - `isForcedScratchScene(scene): boolean`.
  - `forcedRequesterFor({ combat, reactor, group, isPlayerReactor }): { request: ({ candidates }) => Promise<{ candidateId, rationale }>, mark: (decision) => decision } | null`. Null unless a rule matches, the reactor is AI-controlled and the combat's scene is scratch right now. Consumes one use when it returns non-null, and `mark` appends the log row and returns the decision with `source: "forced"`. A `mark` for a decision whose choice does not match the forced outcome returns it unchanged.
  - `clearForcedDecisions(combatId): void`; `clearForcedDecisionsOnScene(sceneId): void`.
  - `createForcedDecisionApi(deps): { forceReactionDecision(combatId, spec), clearForcedDecisions(combatId), forcedDecisions(combatId) }` with `deps.getCombat(id)` (default `game.combats.get`).

- [ ] **Step 1: Write the failing tests** in `tests/forced-decisions.test.mjs` (fake names only, e.g. `fake-ward`; fixtures with the live shapes above):
  - `arming on a scratch scene stores a rule; forcedDecisions returns the empty log`.
  - `arming throws for a non-GM, an unknown combat id, a real-play scene (an encounterScene flag, a dungeonRuns entry), a scene that is neither scratch nor noRewards, uses 0, uses 6 and a non-string defId, and arms nothing`.
  - `a noRewards scene counts, a noRewards scene that is real play does not, and a zz-scratch scene counts`.
  - `a rule picks the named option: candidates include the named def and decline; request resolves { candidateId: "reaction:<defId>:<reactorId>", rationale: "test hook" }`; with `accept: false` it resolves `{ candidateId: "decline", rationale: "test hook" }`.
  - `a defId not offered returns null and consumes nothing`; `reactorId filtering: a different reactor returns null`.
  - `several options offered: only the named one is picked`.
  - `a player reactor (agentControlled false) returns null`.
  - `the scene is re-checked at decision time: a scene that lost its flag returns null and keeps the use`.
  - `uses run out: after N decisions the rule is gone and forcedRequesterFor returns null`; `two reactors with one rule and no reactorId: the second gets null`.
  - `mark sets source "forced", appends { defId, reactorId, round, outcome } and the log is returned as a copy`; the outcome is `accepted` for accept, `declined` for decline.
  - `clearForcedDecisions(combatId) and clearForcedDecisionsOnScene(sceneId) drop the rules` (the log of a cleared combat is also dropped).
  - `the agent-service requester is never called`: pass a spy as an unused collaborator in the Task 2 test, not here.

- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/forced-decisions.test.mjs`. Expected: FAIL (module missing).

- [ ] **Step 3: Implement** `scripts/forced-decisions.mjs` to the interfaces above: a `Map` combatId → `{ sceneId, rules: [{ defId, reactorId, accept, uses }], log: [] }`. `forceReactionDecision` validates (GM, combat exists, scratch scene, `defId` non-empty string, `reactorId` string or undefined, `uses` integer 1 to `MAX_FORCED_USES`), then pushes a rule and returns `{ combatId, defId, uses }`. `forcedRequesterFor` takes the first matching rule in arming order. No `game` read at module load.

- [ ] **Step 4: Run the test** (as Step 2) plus `tests/combat-module-cycles.test.mjs`. Expected: PASS.

- [ ] **Step 5: Commit** `feat(#4188): forced-decisions leaf`.

### Task 2: The `resolveReactions` call sites

**Files:**
- Modify: `scripts/combat-leaves-3.mjs` (the `requestDecision` and `decideReaction` lines in `resolveReactions`, around line 626-638), its import block
- Test: `tests/forced-decisions-resolve.test.mjs`

**Interfaces:**
- Consumes: `forcedRequesterFor` from Task 1.
- Produces: nothing new.

- [ ] **Step 1: Write the failing tests** in `tests/forced-decisions-resolve.test.mjs`, driving the real `resolveReactions` with the harness of `tests/npc-reactions-decision.test.mjs` / `dungeon-combat-npc-reactions.test.mjs` (read how they build a `combat`, `event`, `execute`):
  - `an armed accept on a decision row alone runs execute with the chosen option and the decision source "forced"`; `requestDecisionFor` is a spy that is NEVER called (the agent-service requester stays unused).
  - `an armed decline: execute is not called, the decision has source "forced" and choice null`.
  - `no rule: the existing behaviour is unchanged` (the `requestDecisionFor` spy is called as today; a decision row with no service declines with source "fallback").
  - `two options, one rule: the named option executes`.
  - `a player reactor with a rule keeps the prompt path`.
  - `onDecision receives the forced decision`, and the offered-options log line (`logOfferedOptions` args) carries `source: "forced"`.

- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/forced-decisions-resolve.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Edit `resolveReactions`.** Import `forcedRequesterFor` (with a `// #4188` comment). Before `requestDecision`, add one line: `const forced = forcedRequesterFor({ combat, reactor, group, isPlayerReactor });`. Change the requester to `forced?.request ?? (...existing expression, unchanged...)`, and wrap the `decideReaction` result as `const decision = forced ? forced.mark(await decideReaction(...)) : await decideReaction(...)` (compute the call once, then mark). The `forced` request must also reach `decideReaction` for a decision row alone, so the existing condition `group.length > 1 || group[0].def.decision` is left as is: a non-decision single option takes the policy path and is never forced.

- [ ] **Step 4: Run** the new test, `tests/npc-reactions-decision.test.mjs`, `tests/dungeon-combat-npc-reactions.test.mjs`, `tests/combat-module-cycles.test.mjs`, and every test that `readFileSync`s `combat-leaves-3.mjs` (`grep -ln "combat-leaves-3" tests/*.test.mjs`) plus the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), through the same `flock` command. Expected: PASS.

- [ ] **Step 5: Commit** `feat(#4188): resolveReactions asks the forced-decision leaf`.

### Task 3: Wiring, cleanup hooks and docs

**Files:**
- Modify: `scripts/module.mjs` (the `testing:` property near line 848, plus one `deleteCombat` line), `scripts/scratch-dungeon.mjs` (`deleteScratchDungeon`), `docs/architecture.md`
- Test: `tests/forced-decisions-wiring.test.mjs`

**Interfaces:**
- Consumes: `createForcedDecisionApi`, `clearForcedDecisions`, `clearForcedDecisionsOnScene` from Task 1.
- Produces: `module.api.testing.{forceReactionDecision, clearForcedDecisions, forcedDecisions}`.

- [ ] **Step 1: Write the failing tests:**
  - `createScratchDungeonApi` calls an optional `deps.afterDelete(sceneId)` after a successful `deleteScratchDungeon` and not after a refused one (extend the `scratch-dungeon.test.mjs` style harness).
  - A source-pin test: `module.mjs` contains `createForcedDecisionApi`, spreads it into `testing`, and registers the `deleteCombat` line through `safeRegister`.
  - `the testing object still has the four #4177 functions and the three new ones` (import-free check of the object literal source, as the #4177 wiring test does).

- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/forced-decisions-wiring.test.mjs tests/scratch-dungeon.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Implement.** `deleteScratchDungeon` calls `deps.afterDelete?.(sceneId)` once after `deleteChain` resolves (a throw in it never fails the delete). In `module.mjs`: `testing: { ...createScratchDungeonApi({ ...existing deps, afterDelete: clearForcedDecisionsOnScene }), ...createForcedDecisionApi({}) }` and one line `Hooks.on("deleteCombat", (combat) => safeRegister-compatible wrapper calling clearForcedDecisions(combat?.id))` beside the other `deleteCombat` hooks (a hook body that throws must not break the others: wrap in `try`). Update the comment above `testing:` to list the new functions.

- [ ] **Step 4: Docs.** Run the `update-architecture-docs` skill: one sentence in `docs/architecture.md` for `forced-decisions.mjs` (imported by `combat-leaves-3.mjs` and `module.mjs`; imports `scratch-dungeon.mjs`, `scratch-rewards.mjs`, `npc-reactions.mjs`), and its place in the `GROUPS` list. Do not edit the generated graph block or `docs/dungeon-combat-clusters.md`.

- [ ] **Step 5: Run** the three test files, `tests/scratch-dungeon*.test.mjs`, `tests/module-load-safety.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (same `flock` command). Expected: PASS.

- [ ] **Step 6: Commit** `feat(#4188): module.api.testing forced reaction decisions`.

## Gate

- All the test files above pass, the source-pin tests of `combat-leaves-3.mjs` pass, and `module-load-safety` and the cycle test pass.
- **Architecture impact:** one new leaf (`forced-decisions.mjs`, imported by `combat-leaves-3.mjs` and `module.mjs`); Task 3 Step 4 updates the prose and `GROUPS`, and the `update-architecture-docs` check keeps them in step.
- **Deployment impact:** `scripts/` changes, so a world reload after the update; no restart.
- The PR carries no `module.json` change and no closing keyword ("Refs #4188, stays open").
- **Live check (not the worker's):** the ops-verifier, with the owner's confirmation, arms `defId` for Icy Protection in a scratch combat (`startCombat` with `noRewards` and `holdAi` on a scratch scene) and runs the #2149 acceptance: Szvetneera casts a cold-trait spell; the effect lands on a bodyguard with cold resistance 5 (High Matriarch) or 3 (Matriarch), ends at the start of her next turn, and a second grant replaces the first. These hooks do not drive the cast; the `startCombat` route and the existing scratch spell cast do. Limit: a scratch **dungeon** scene counts as real play (it has a `dungeonRuns` entry), so for `noRewards` it needs a plain scratch scene, while a `zz-scratch` dungeon scene is accepted through `isScratchScene`.

## Self-review

- **Spec coverage:** hook and log (Task 1, 3); call site and `source: "forced"` marking (Task 2); matching (Task 1); safety rules incl. GM, scratch twice, player reactor, caps, deletion cleanup (Task 1, 3); generic over decision rows (Task 2 test); tests list (Tasks 1 and 2); architecture update (Task 3).
- **Decisions beyond the spec:** the marking is done by `forced.mark` after `decideReaction` (which reports `source: "model"` for any requester answer), so `decideReaction` stays untouched. `uses` is consumed when a forced requester is built for a decision, not when execute runs. `deleteScratchDungeon` clears rules through a new optional `afterDelete` dep, and `noRewards` scenes count as scratch without the `zz` prefix, as the spec flags (the owner may require the prefix).
- **Type consistency:** `forcedRequesterFor`, `createForcedDecisionApi`, `clearForcedDecisionsOnScene` and the log row shape are named the same in all tasks.
- **Proportion:** three tasks: leaf, call site, wiring.
