# Split the Recursive Group Out of dungeon-combat.mjs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Break the 69-symbol recursive group (largest strongly connected component, 2,068 lines, 116 internal call edges) in `scripts/dungeon-combat.mjs` with a small set of late-bound seams, move the three shared module-level bindings into a state leaf, then extract the freed layers one PR at a time, toward a core under about 2,400 lines plus its import block (#2388 option B).

**Architecture:** A frozen registry leaf `scripts/combat-seams.mjs` (`registerSeam(name, fn)`, `seam.<name>(...)`, a fixed pinned name list, a clear throw before registration); the core registers the seam functions at the top of its module body and every call to one of them from inside the group goes through `seam.<name>(...)`. A leaf `scripts/combat-state.mjs` owns the three shared bindings behind accessors. Later PRs follow `.claude/skills/extract-combat-cluster` layer by layer.

**Tech Stack:** Foundry VTT 14, ESM `scripts/*.mjs`, `tools/combat-symbol-graph.mjs`, `tools/check-combat-modules.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-combat-recursive-group-split-design.md` (Refs #2728, #2388). The owner's approval was the repeated "2728" and is the owner's to correct (recorded in the spec; repeat it in the first PR body).

**Depends on:** nothing unmerged. This is a series: Task 2 is PR 1, Task 3 is PR 2, Task 4 is PRs 3 to N. The dispatcher serialises each PR against tickets touching the same ranges (as for #2388).

## Global Constraints

- **Verbatim moves, no behaviour change:** code moves with no renames, refactors or reformatting beyond import paths; moved symbols keep their names; every export that leaves the core is re-exported from it. Never two instances of one binding (`.claude/skills/extract-combat-cluster` Rules).
- **No upward imports:** no `combat-*.mjs` module imports `./dungeon-combat.mjs`; `combat-seams.mjs` and `combat-state.mjs` import nothing from the combat core (the cycle guard `tools/check-combat-modules.mjs` and `tests/combat-module-cycles.test.mjs` enforce it).
- **Seams:** the registry holds exactly the declared names (pinned by test); each is registered once at load, at the top of the core's module body (function declarations hoist, so `registerSeam("x", x)` can precede the declaration); a call before registration throws a clear error naming the seam. The spec's greedy cut was seven symbols: `applyDefeatIfReducedToZero` (13 internal callers), `rollAndApplyStrikeAtVariant`, `strideByPosture`, `resolveAllyProtection`, `executeInvokingReaction`, `executeCounterStrikeReaction`, `rollSaveWithReactions` (368 lines). **Task 1 replaces this with the true minimum cut; the name list in this plan is the fallback if the minimum equals it.**
- **Shared state:** `moduleSaveRollDepth`, `moduleConditionDepth`, `spellshapeDeps` move into `combat-state.mjs` with accessors (`enterModuleSaveRoll`, `leaveModuleSaveRoll`, `getSpellshapeDeps`, `setSpellshapeDeps` and the like; exact set from the read/write sites); the 8 single-band bindings move with their one band.
- **Stop rule:** if a layer's extraction needs more than two more seams, that PR stops and returns to the owner; adding a seam is a visible change to the pinned name list.
- **Rejected:** leaving the group as an ES-module import cycle (breaks the cycle guard and load order for hook registrations).
- **Source-pin tests:** many tests `readFileSync` `dungeon-combat.mjs`; every PR here runs them (`grep -ln "dungeon-combat.mjs" tests/*.test.mjs | xargs grep -l readFileSync`), keeping pinned lines verbatim or updating only their import paths.
- **Left out:** splitting large functions; any behaviour change. Agents never bump `module.json`; the generated graph block and `docs/dungeon-combat-clusters.md` are never edited (CI regenerates them after the merge, #2806). Deployment impact: world reload for each PR.

## Live data shape

Not applicable: no live data is read or written; the change is module structure only. The hook registrations at module load are the live-visible surface (Review Focus).

## Review Focus

- A seam called before registration throws a clear error; a name outside the pinned list cannot be registered; double registration throws.
- The core's load-time hook registrations (`hooksRegisteredOnLoad`, `tests/helpers/combat-module-load.mjs`) are identical before and after each PR, same events, same order.
- Every previously exported name still resolves from `dungeon-combat.mjs` (`tests/dungeon-combat-reexports.test.mjs`).
- After PR 1 the symbol-graph tool reports no component larger than 1.
- No shared binding exists twice (a depth counter incremented in one module is the one read in another).

## File Structure

- Create `scripts/combat-seams.mjs`, `scripts/combat-state.mjs`, `tests/combat-seams.test.mjs`, `tests/combat-state.test.mjs`, `tests/combat-recursive-group.test.mjs` (the no-cycle guard), one `scripts/combat-<cluster>.mjs` per later PR.
- Modify `scripts/dungeon-combat.mjs` (registrations, seam call sites, moved ranges removed, re-exports), `tests/fixtures/dungeon-combat-exports.json` (`node tools/check-combat-modules.mjs --write-fixture`), `docs/architecture.md` prose and `GROUPS` per PR.

---

### Task 1: Find the true minimum cut (read-only, own PR or the body of PR 1)

**Files:** none changed; findings are written into PR 1's body (and the pinned name list of Task 2).

- [x] **Step 1:** Run `node tools/combat-symbol-graph.mjs` and extract the 69-symbol component's internal edges (the tool's dependency data: `components(deps)`, exported from the tool). Compute a minimum feedback vertex set (the fewest symbols whose removal leaves no cycle; cost = seams, tie-break by fewest call sites to rewrite and smallest symbols). Compare with the greedy seven. Re-check the 8-symbol and 3-symbol components in the report, which overlap the 69-symbol one, so the final cut leaves every component at size 1. Record the chosen names, their internal call-site counts and the resulting layer count.
- [x] **Step 2 (superseded: vacuous for the core, see Amendment):** Run the module's own load once for a baseline: `hooksRegisteredOnLoad("../scripts/dungeon-combat.mjs")` event list and order, saved as the expected list in Task 2's load test.

### Task 2 (PR 1): The seam foundation

**Files:** Create `scripts/combat-seams.mjs`, `tests/combat-seams.test.mjs`, `tests/combat-recursive-group.test.mjs`; Modify `scripts/dungeon-combat.mjs`.

**Interfaces:**
- Produces: `SEAM_NAMES: readonly string[]` (the Task 1 names); `registerSeam(name: string, fn: Function): void`; `seam: Readonly<Record<SeamName, Function>>` whose entries throw `Error("combat seam <name> called before it was registered")` until registered.

- [ ] **Step 1: Write the failing tests:** `combat-seams.test.mjs`: the registry holds exactly `SEAM_NAMES` (pinned list literal in the test); calling an unregistered seam throws the named error; registering an unknown name throws; registering twice throws; a registered seam forwards arguments, `this` and the return value (sync and async). `combat-recursive-group.test.mjs`: running the symbol-graph tool's component function on `dungeon-combat.mjs` reports no component of size above 1; each pinned name is registered once at load, before any other module-body statement that could call it, and the load-time hook list equals Task 1's baseline.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/combat-seams.test.mjs tests/combat-recursive-group.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (imports nothing), then in `dungeon-combat.mjs`: import `{ registerSeam, seam }`, add one `registerSeam("<name>", <name>);` per seam at the top of the module body, and rewrite every call to a seam name made from a symbol inside the group to `seam.<name>(...)` (calls from outside the group stay direct). The functions themselves stay where they are.
- [ ] **Step 4: Run to verify pass:** the two new tests, `tests/dungeon-combat-reexports.test.mjs`, `tests/combat-module-cycles.test.mjs`, `tests/combat-symbol-graph.test.mjs`, `node tools/check-combat-modules.mjs`, the source-pin tests that read `dungeon-combat.mjs`, every test that exercises a rewritten call site (`grep -ln` each seam name in tests), and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf, its imports, `GROUPS`); never the generated graph block or the clusters file.
- [ ] **Step 6: Commit** `git commit -m "refactor(#2728): seam foundation for the recursive combat group"`; PR body: Refs #2728 and #2388, stays open; the chosen cut and why; the call sites rewritten; the owner-approval note.

### Task 3 (PR 2): The shared state leaf

**Files:** Create `scripts/combat-state.mjs`, `tests/combat-state.test.mjs`; Modify `scripts/dungeon-combat.mjs` and the readers/writers of the three bindings.

**Interfaces:**
- Produces: accessor functions over `moduleSaveRollDepth`, `moduleConditionDepth`, `spellshapeDeps` (the exact signatures follow from each site's use; read-modify-write sites become one accessor, never a get/set pair that can interleave across an `await`).

- [ ] **Step 1: Write the failing tests:** the depth counters enter/leave symmetrically and never go below 0, a leave without an enter does not corrupt; `setSpellshapeDeps` then `getSpellshapeDeps` round-trips; one instance (a second import of the leaf sees the first's writes).
- [ ] **Step 2: Run to verify failure** (same command pattern, `tests/combat-state.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the leaf and replace every direct read/write of the three bindings (list them first with `grep -n`; the 8 single-band bindings stay put until their band moves).
- [ ] **Step 4: Run to verify pass:** as Task 2 Step 4 plus the tests that cover module saves, conditions and spell shapes (`grep -ln` each accessor's call sites). Expected: PASS.
- [ ] **Step 5: Docs and commit** as Task 2 Steps 5-6 (`refactor(#2728): shared combat state leaf`).

### Task 4 (PRs 3 to N, one per layer): Layered extraction

**Files:** per PR, one new `scripts/combat-<cluster>.mjs`, the core, the exports fixture, the cluster's tests (import paths only).

- [ ] **Step 1:** After PR 2 merges, read the CI-regenerated `docs/dungeon-combat-clusters.md`; take the lowest layer whose dependencies are all outside the core or already extracted; run `node tools/combat-symbol-graph.mjs --needs <cluster>`.
- [ ] **Step 2:** Follow `.claude/skills/extract-combat-cluster` recipe steps 2-9 verbatim (moves, re-exports, `--write-fixture`, cycle check, load test if hooks register, targeted tests, architecture prose). Moved modules call the seams through `seam.*`, never by import of the core.
- [ ] **Step 3:** Stop rule: if the layer needs more than two additional seams, stop, comment on #2728 and tell the owner. Otherwise open the PR (origin line ranges and counts, exports re-exported, state moved, tickets touching those ranges; Refs #2728, stays open).
- [ ] **Step 4:** Repeat per layer until the core is under about 2,400 lines plus its import block; update the ticket's progress line (layers merged N of M, line count) each time.

## Gate

- Per PR: the named targeted tests, the cycle and re-export guards, the source-pin tests, the whole-`scripts/` scan guards and CI `test` pass; the post-merge regeneration of the graph and clusters docs is CI's.
- **Deployment impact:** world reload for each PR. Architecture: documented in each PR (prose and `GROUPS` only).
- The ticket stays open across the series; it goes to `verification` only after the last PR, with one live smoke by the ops-verifier (zz scratch scope, `noRewards`, `holdAi`): a scratch combat running a strike, a save with reactions, a stride and a defeat, with no console error.

## Self-review

- Spec coverage: seam registry and pinned names (Task 2); shared state leaf (Task 3); layered extraction and stop rule (Task 4); true minimum cut (Task 1); the guard that no component exceeds 1 (Task 2); the load-order test and risk mitigation (Task 2); owner-approval note (header, PR body).
- Plan-level decisions: Task 4 is deliberately a repeatable recipe, because the layer order comes from the tool's regenerated report after PR 1, which does not exist yet; each iteration is its own PR and its own targeted-test list.
- Left to code reads at implementation: Task 1's minimum cut and the seam name list; the exact accessor set of Task 3.
- Types: `SEAM_NAMES`, `registerSeam`, `seam` are named the same in every task.

## Amendment (PR 1, #2728 Task 1 result, supersedes the greedy seven above)

Task 1 computed the true minimum cut from the tool's data (`components(symbolDeps(...))`, exact search over each component's feedback vertex sets). The greedy seven is **not** used. The cut is **eight seams**, one set per strongly connected component, and the three components are disjoint SCCs (the 8- and 3-symbol components do not overlap the 69-symbol one; they are separate cycles that each need their own seam):

| Component | Seams | In-group call sites rewritten to `seam.<name>` |
|---|---|---|
| 69 symbols | `applyDefeatIfReducedToZero` (14), `strideByPosture` (5 value sites; the two `strideByPosture:` destructuring keys stay as written but are quoted so the identifier scan does not count a property name as a reference), `executeAllyProtectionBody` (1), `executeAttackTriggeredReaction` (1), `interceptSpellCasting` (1) | 22 |
| 8 symbols | `armAgentTimeout` | 5 |
| 3 symbols | `computeNpcSelfEntries`, `executeNpcSelfCandidate` | 1 line each, both members of the frozen `ALLY_REACTION_GRANT_CORE` |

- **`ALLY_REACTION_GRANT_CORE` is a frozen const object, not a function, so it is not itself a seam (verbatim-safe rule).** Its two function members are seamed by value: `allyAbilityEntries: seam.computeNpcSelfEntries, runAllyAbility: seam.executeNpcSelfCandidate`. The object stays frozen and in place; the wrapper is a stable function, safe to read at load. The functions' own references to the const (the other half of that cycle) stay direct.
- Values passed by reference inside the group (`applyDefeat: applyDefeatIfReducedToZero`, `armTimeout = armAgentTimeout`, the `?? strideByPosture` defaults) become `seam.<name>` values; the stable wrapper makes this safe even when read before registration.
- After the rewrite the tool reports no component above one symbol (guard: `tests/combat-recursive-group.test.mjs`).
- The group is a chain of about 23 layers, so Task 4 extracts by **layer ranges** (several adjacent layers per PR, subject to the stop rule), not one layer per PR.
- **Shared state for Task 3** (replaces "`spellshapeDeps` moves"): `moduleSaveRollDepth`, `moduleConditionDepth` and `timedStrikeSeam` span bands and move into `combat-state.mjs` behind enter/leave accessors (never a get/set pair, none spans an `await`); `spellshapeDeps` is single-band and stays with its band.
- **The hook baseline was vacuous** (`hooksRegisteredOnLoad` is `[]` for the core, which registers no hooks at load). It is replaced by a registration-order load test: with the four injecting modules mocked, each seam is registered exactly once and before `registerTurnStartFeatDeps`, `setTrapSaveCover`, `installInstantBackup` and `installAllyReactions`.
- Source-pin reality: 43 test files pin a one-line shape of `dungeon-combat.mjs`, 74 read it more broadly; every PR runs all 74.
- Source pins read the core through `tests/helpers/combat-source.mjs` (#2728 prep): each extraction PR appends its module to `SERIES_MODULES` in that helper, and the guard `tests/combat-source-guard.test.mjs` fails on a pin that reads the core alone.
