# Path-Damage Gaps (Dance of Burning War, Candidate Counts, Ordering) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish #1037's deferred work: enemy/ally counts and score ordering for path-damage move options, and a Dance of Burning War chain executor.

**Architecture:** Pure helpers (`scorePathHits`, the chain recognizer, `runStrideStrikeChain`) live in `npc-move-parse.mjs` / `npc-move-trailing.mjs` with injected deps; `dungeon-combat.mjs` wires them (entries, executor, shared damage-and-save helper); `agent-candidates.mjs` orders options before the vocabulary cap. Planning (`planNpcMove`) is unchanged.

**Tech Stack:** Foundry VTT module (ES modules), vitest.

**Spec:** `docs/superpowers/specs/2026-12-03-path-damage-gaps-design.md` (#1388).

## Global Constraints

- Rules as written: every creature the path hits is damaged, allies and neutrals included. No house rule excluding allies.
- Dance's recognizer is all-or-nothing: any non-matching sentence yields no plan (null).
- Counts are advisory estimates at planning positions; execution recomputes from the walked path.
- Deployment impact: none (`scripts/` only). Architecture impact: none (no import changes; the shared helper stays in `dungeon-combat.mjs`, so `update-architecture-docs` is not needed unless a new file is added).
- Bump `module.json` `version` (patch from current main; it changes per merge, read it at PR time) — CLAUDE.md.
- Real Dance text (fixture `DANCE_OF_BURNING_WAR` in `tests/npc-move-parse.test.mjs:329`): note the enricher is `@Damage[3d6[fire],3d6[electricity]]{3d6 fire damage and 3d6 electricity damage}` — it carries a `{label}`.

## Review Focus

- A path-damage move with zero creatures on the path: summary reads "no enemies" (not "0 enemies, 0 allies" noise) and the option still sorts last, never dropped.
- Equal scores keep their existing order (stable) so non-path-damage ranking is untouched.
- A multi-part `@Damage[a,b]` on any other ability still returns null (no regression into misparse).
- Dance when the first Strike misses: no further Stride, save still rolled for that one hit creature only if it was hit (a miss on strike 1 → no hits → no damage roll, no save).
- A creature hit twice saves once.

---

### Task 1: `scorePathHits` and the `hits` suffix in `describeNpcMove`

**Files:**
- Modify: `scripts/npc-move-parse.mjs` (add export near `affectedCreaturesAlongPath`; extend `describeNpcMove` signature/path-damage rider)
- Test: `tests/npc-move-parse.test.mjs`

**Interfaces:**
- Produces: `scorePathHits(affected: Array<creature>, isEnemy: (c) => boolean): { enemies: number, allies: number }`; `describeNpcMove(plan, { ..., hits = null })` where `hits = { enemies, allies }`.

- [x] **Step 1: Write failing tests**
  - `scorePathHits([e1,e2,a1,n1], c => c.hostile)` → `{ enemies: 2, allies: 2 }` (neutral counts as allies); `scorePathHits([], …)` → `{0,0}`.
  - `describeNpcMove(flamingStrafePlan, { mode:'fly', feet:60, posture:'approach', targetName:'Goblin', hits:{enemies:3,allies:1} })` contains `; ≈3 enemies, 1 ally` after the `(basic reflex DC 37)` rider; `{enemies:1,allies:2}` → `≈1 enemy, 2 allies`; `{enemies:0,allies:0}` → `≈no enemies`; `{enemies:0,allies:2}` → `≈no enemies, 2 allies`.
  - Same plan without `hits`, and a non-path-damage plan with `hits`, produce unchanged text (existing tests must pass untouched).
- [x] **Step 2:** Run `npx vitest run tests/npc-move-parse.test.mjs` → FAIL (missing export).
- [x] **Step 3:** Implement both in `npc-move-parse.mjs`; the suffix is appended inside the `plan.pathDamage` rider string only when `hits` is given.
- [x] **Step 4:** Run the same file → PASS.
- [x] **Step 5:** Commit `#1388: scorePathHits and hit counts in path-damage summaries`.

### Task 2: Compute `hits` per option in `computeNpcMoveEntries`

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`computeNpcMoveEntries`, ~line 13066; `describe` callback ~line 11548)
- Test: `tests/dungeon-combat-npc-path-damage.test.mjs`

**Interfaces:**
- Consumes: `scorePathHits`, `affectedCreaturesAlongPath(combat, mover, path, { feet, gridSize, gridDistanceFt })`, `planNpcMove(...)` result `{ ok, walk }` with `walk.start` and `walk.waypoint.steps`.
- Produces: each `validPostures` element becomes `{ posture, targetId, hits?: { enemies, allies } }`; `hits` present only when `plan.pathDamage`. The condition for computing `validPostures` becomes `plan.strideStrikes || plan.pathDamage || terrain`.

- [ ] **Step 1: Write failing tests** (reuse the fixture helpers in this file): in a terrain-free scene a Spine Rake entry now has `validPostures` whose `approach` option for a target has `hits` `{ enemies: 1, allies: 0 }` when only that enemy is adjacent to the walked path; placing an ally on the path gives `allies: 1`; an ability without `pathDamage` has no `hits` key and keeps `validPostures` undefined in a terrain-free scene. Enemy test = `combatantOpponents(combat, combatant)` membership by id (use the existing helper; hostile-to-mover is the same relation `affectedCreaturesAlongPath` callers use).
- [ ] **Step 2:** `npx vitest run tests/dungeon-combat-npc-path-damage.test.mjs` → FAIL.
- [ ] **Step 3:** Implement. Pass `hits` through the `describe` callback: `describe: (entry, { posture, targetName, count, hits }) => describeNpcMove(entry.plan, { …, hits })`.
- [ ] **Step 4:** Run → PASS; run `npx vitest run tests/dungeon-combat-npc-move-execution.test.mjs tests/agent-candidates-npc-move.test.mjs` → PASS (no regressions).
- [ ] **Step 5:** Commit `#1388: per-option enemy/ally counts for path-damage moves`.

### Task 3: Score ordering in `buildNpcMoveVocabulary`

**Files:**
- Modify: `scripts/agent-candidates.mjs` (`buildNpcMoveVocabulary`, ~line 1578; also forward `hits` to `describe`)
- Test: `tests/agent-candidates-npc-move.test.mjs`

**Interfaces:**
- Consumes: `entry.validPostures[i].hits`.
- Produces: for a `kind: 'move'` entry whose options carry `hits`, options are sorted by `enemies - allies` descending (stable; ties keep order) **before** `rank` is assigned by `forEach`.

- [ ] **Step 1: Write failing tests:** (a) three options with scores 0, 2, -1 come out in rank order 2, 0, -1; (b) ties keep original order; (c) with more options than `NPC_MOVE_VOCABULARY_CAP` (8), the highest-score option placed last in input survives the cap; (d) an entry without `hits` and a `strike`/`teleport` entry are untouched; (e) `describe` is called with the option's `hits`.
- [ ] **Step 2:** Run the file → FAIL.
- [ ] **Step 3:** After the `validPostures` filter, carry each option's `hits` from the matching `validPostures` element, then `options.sort` by score (Array.sort is stable). Destructure `hits` in the `forEach` and pass to `describe`.
- [ ] **Step 4:** Run the file → PASS.
- [ ] **Step 5:** Commit `#1388: order path-damage options by enemy-minus-ally score before the cap`.

### Task 4: Parse Dance of Burning War into `strideStrikeChain`

**Files:**
- Modify: `scripts/npc-move-parse.mjs` (new `parseStrideStrikeChain(item)` called first in `parseMovementAbilityUnsafe`, like `parseTrample`; extend `baseDescriptor` consumer and `describeNpcMove`; update the module doc comment for the plan shape)
- Test: `tests/npc-move-parse.test.mjs` (replace the test at line 355 that asserted null)

**Interfaces:**
- Produces: `parseMovementAbility(item)` for Dance returns `{ cost: 3, frequency: item.system.frequency, rechargeFormula: null, mode: 'auto', plan }` with `plan = { kind: 'move', modes: ['land'], speedFactor: 1, repeat: 1, fixedFeet: null, bonusFeet: 0, straightLine: false, strike: null, suppressReactions: false, strideStrikes: null, pathDamage: null, postMoveSave: null, charge: null, strideStrikeChain: { maxStrikes: 3, damage: [{ formula: '3d6', type: 'fire' }, { formula: '3d6', type: 'electricity' }], save: 'reflex', dc: 34 } }`. Build the base shape by reusing `parseMoveSentence("Strides")` output merged with the null-riders, not by hand-copying, so later plan fields stay consistent.
- Recognizer: after the existing Frequency/`<hr>`/Effect stripping, flatten, split sentences, then require exactly: (1) a flavor sentence ending "…dance across the battlefield." (drop; match `/dance across the battlefield\.$/`); (2) `/^The [\w'’ -]+? Strides, then makes a melee Strike\.$/`; (3) `/^If the Strike hits, the \w+ can Stride again and Strike again, repeating this until (?:they|it) (?:have|has) either missed with a Strike or made (?<n>\w+) Strikes total\.$/` with `n` via `{ three: 3 }`; (4) `/^The \w+ then finishes the dance by calling down [\w ]+ through the cloud of ash\.$/`; (5) `/^Each creature hit by a Strike during the dance takes <damage-part>(?:\{[^}]*\})? with a @Check\[(?<save>\w+)\|dc:(?<dc>\d+)\|basic\] save\.$/`. The `@Damage[A[t],B[t]]` enricher must be parsed here, before the generic flatten (which would otherwise misread/reject it): split on `,` into `(\d+d\d+(?:[+-]\d+)?)\[(\w+)\]` parts. Any sentence not matching → return null (fall through to the generic parser, which still rejects the multi-part enricher).
- `describeNpcMove`: when `plan.strideStrikeChain`, return `Stride and Strike up to ${maxStrikes} times toward ${who}, ending on a miss; ${damage.map(d=>`${d.formula} ${d.type}`).join(' + ')} to each creature hit (basic ${Save} DC ${dc})` (spec wording; capitalize save as `Reflex`).

- [ ] **Step 1: Write failing tests:** the verbatim `DANCE_OF_BURNING_WAR` fixture parses to the plan above (`toMatchObject` on `strideStrikeChain`, `cost: 3`, `frequency`); dropping the "three Strikes total" sentence → null; changing `dc` text shape (non-basic) → null; the same two-part `@Damage` on `SPINE_RAKE`-style text (`@Damage[3d6[fire],3d6[electricity]]` in place of its single part) → null; `describeNpcMove` output for the plan equals the spec string with target name; `parsePathDamage` on the Dance save sentence is still null.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement; keep the recognizer self-contained so the guard "excludes strike/strideStrikes/postMoveSave/pathDamage" holds by construction (those stay null).
- [ ] **Step 4:** Run `npx vitest run tests/npc-move-parse.test.mjs tests/npc-move-parse-coverage.test.mjs` → PASS. The coverage test may enumerate the real long-tail fixture (`tests/fixtures/npc-strike-long-tail.json`); update any expected count/list there that now includes Dance.
- [ ] **Step 5:** Commit `#1388: parse Dance of Burning War as a Stride/Strike chain`.

### Task 5: `runStrideStrikeChain` loop

**Files:**
- Modify: `scripts/npc-move-trailing.mjs` (add export after `runStrideStrikes`)
- Test: `tests/npc-move-trailing.test.mjs`

**Interfaces:**
- Produces: `runStrideStrikeChain({ firstTarget, maxStrikes, start }, deps): Promise<{ attacks, strikeOutcomes, strikeRecords, hits: Array<opponent>, moveStatus: 'moved'|'disrupted', ended: string|null }>`.
- Deps: `canStrikeFrom(cell, opponent) -> action|null`; `nextTarget(cell, excludeIds?) -> opponent|null`; `strideTo(opponent) -> Promise<{ disrupted: boolean, cell }>`; `strike(opponent, action) -> Promise<outcome>` (outcome one of `criticalSuccess|success|failure|criticalFailure`); `isDown() -> boolean`.
- Loop (per round, up to `maxStrikes`): target = round 1 `firstTarget`, else `nextTarget(cell)`; null → `ended: 'no target'`. If `canStrikeFrom(cell, target)` already, skip the Stride; else `strideTo`; a disrupted Stride → `moveStatus: 'disrupted'`, `ended: 'move disrupted'`. After the Stride, `canStrikeFrom` null → `ended: 'out of reach'`. Strike; push outcome and record `{ slug: action.slug, targetId, outcome }`. `failure|criticalFailure` → `ended: 'miss'`; `success|criticalSuccess` → push to `hits` (deduped by `id`) and continue. Stop at `maxStrikes` (`ended: 'three Strikes'`) or when `isDown()`.

- [ ] **Step 1: Write failing tests** with stub deps: stops on a miss with no further `strideTo` call; stops at three Strikes; disrupted Stride ends it with `moveStatus: 'disrupted'` and no Strike that round; same creature hit twice appears once in `hits` but `attacks` is 2; follow-up targets chosen via `nextTarget` each round; `nextTarget` null after a hit → ends with the hits so far; Stride skipped when already in reach (`strideTo` not called); `isDown()` true stops before the next round; strikes are issued in order (spy call order, to prove MAP accumulates because each is a separate sequential Strike).
- [ ] **Step 2:** Run `npx vitest run tests/npc-move-trailing.test.mjs` → FAIL.
- [ ] **Step 3:** Implement per the loop above.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `#1388: runStrideStrikeChain loop`.

### Task 6: Dance entry offering and executor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`computeNpcMoveEntries`, `planNpcMove`, `executeNpcMoveCandidate`; new `executeStrideStrikeChain`; extract shared helper from `applyPathDamage`)
- Test: `tests/dungeon-combat-npc-path-damage.test.mjs` (or a new `tests/dungeon-combat-npc-dance.test.mjs` using `tests/helpers/feat-execution-fixture.mjs`)

**Interfaces:**
- New shared helper, same file: `async function rollSharedDamageAndSaves(combat, mover, victims, { parts: Array<{formula,type}>, save, dc, flavor }): Promise<{ results: [{ targetId, outcome, text }], lines }>` — the body of `applyPathDamage` after `affected` is computed, generalized so the `DamageRoll` formula is `(${f})[${t}]` for one part or `{(${f1})[${t1}],(${f2})[${t2}]}` for several (confirm in step 3 against how the pf2e system builds a typed multi-term roll; assert in the test that each type's total is tracked separately, so per-type resistance applies). `applyPathDamage` becomes `affected` + a call with `parts: [{ formula: rider.formula, type: rider.type }]`; its existing tests must pass unchanged.
- `planNpcMove`: for `plan.strideStrikeChain`, posture must be `approach`; require a ready melee strike (`npcMoveStrikeActions(actor, [], gridDistanceFt)` non-empty); `planPostureWalk` toward the target with the land budget; the first Stride-and-Strike must be feasible: either already in reach at start, or the walk's final cell has `npcMoveStrikeFrom` non-null; else `{ ok: false, reason: 'out-of-reach' }`. Return `{ ok: true, kind: 'move', budget, walk }` (so the existing `describe`/offering path works).
- `computeNpcMoveEntries`: Dance's entry is `kind: 'move'` with `validPostures` (approach only) — enable via the same `plan.strideStrikes || plan.pathDamage || plan.strideStrikeChain || terrain` condition; no `hits` (no counts for Dance). Also the existing 3-action / frequency / recharge gates already apply.
- `executeNpcMoveCandidate`: before the generic `planned.kind === 'move'` branch add `if (plan.strideStrikeChain) return executeStrideStrikeChain(combat, combatant, planned, plan, result, target, { gridSize, gridDistanceFt, suppressReactions })`. Frequency is already spent above that point (also for an interrupted dance).
- `executeStrideStrikeChain(...)`: wires `runStrideStrikeChain` deps — `canStrikeFrom` = `npcMoveStrikeFrom` with the actions above; `nextTarget(cell, …)` = nearest (Chebyshev squares via existing `chebyshevSquares`) of `detectableOpponents(combat, combatant)` not defeated for which `planPostureWalk(... 'approach' ...)` with the land budget yields a walk ending in strike reach, rejecting any whose route is only through allies (the walk's own pathing already treats allies as blocking; a failed walk = not reachable); `strideTo` = plan walk from current cell, `walkNpcMoveSteps`, return `{ disrupted, cell: tokenCell(...) }` (skip is handled by the loop); `strike` = `rollAndApplyStrikeAtVariant(combat, combatant, opponent, action.slug, mapIncrement)` with `mapIncrement` re-read from `getAgentTurnState` each Strike plus the Strikes already made this dance (so MAP accumulates; mirror how other multi-Strike executors bump it); `isDown` = `combatant.isDefeated`.
  After the loop: if `run.hits` is empty → no roll, rider "no creature hit". Else `rollSharedDamageAndSaves(combat, combatant, run.hits (skip any now missing from the scene), { parts: plan.strideStrikeChain.damage, save, dc, flavor })`. Set `result.moveStatus`, `attacks`, `strikeOutcomes`, `strikeRecords`, `results`, and `riders = [\`${n} Strikes at A, B; Reflex save: A full damage, B half\`]` (use `resolveCombatantName` and the same `TRAMPLE_OUTCOME_TEXT` as path damage); damage-roll failure lines go to `result.gmNote` as `applyPathDamage` does.

- [ ] **Step 1: Write failing tests** (mocked Foundry via the fixture): (a) Dance entry is offered with a ready melee Strike and an enemy reachable with Stride+Strike; not offered when out of reach, when frequency is 0, or with no melee Strike; (b) executing: Strike 1 misses → exactly one Strike, no damage roll, frequency spent; (c) Strike hits twice on the same creature then misses → one damage roll, one save for that creature; (d) two different creatures hit → one roll, two independent saves with their own degrees; (e) damage roll carries both fire and electricity types; (f) first Stride disrupted → frequency spent, no damage roll; (g) first Stride cannot begin at execution (target moved away) → `{ performed: false }`, frequency NOT spent; (h) `applyPathDamage` regression: existing Flaming Strafe/Spine Rake tests still pass after the helper extraction.
- [ ] **Step 2:** Run the test file(s) → FAIL.
- [ ] **Step 3:** Implement per Interfaces (helper extraction first, run existing path-damage tests green, then Dance).
- [ ] **Step 4:** Run `npx vitest run` (full suite) → PASS.
- [ ] **Step 5:** Commit `#1388: Dance of Burning War chain executor`.

### Task 7: Live verification notes, version bump, docs check

**Files:**
- Modify: `module.json` (`version` patch bump over current `main` at PR time)
- Modify: `README`/feature docs only if they list supported NPC move abilities (grep `Flaming Strafe` under `docs/` and README; add Dance and the counts line wherever #1037's abilities are listed).

- [ ] **Step 1:** `grep -rn "Flaming Strafe" README.md docs --include=*.md | grep -v superpowers` and update any capability list.
- [ ] **Step 2:** Re-read `module.json` on fresh `origin/main`, bump patch, never reuse a number.
- [ ] **Step 3:** `npx vitest run` → all PASS.
- [ ] **Step 4:** Commit and open the PR; merge with `--subject/--body` that has no closing keyword (issue goes to `verification` for the live checks: phoenix shows counts and orders options by score; caldera oni's dance stops on a miss and burns only the creatures it hit). No `ops` ticket: deployment impact none.

## Self-Review

- Spec coverage: counts (T1–T2), ordering before cap (T3), Dance parse incl. two-part enricher (T4), loop (T5), entry/executor/shared helper/frequency/error handling (T6), tests mapped per spec Testing section, live verification (T7).
- "Left to the builder" items are pinned: helper lives in `dungeon-combat.mjs` as `rollSharedDamageAndSaves`; option field is `hits`; typed roll form confirmed in T6 step 3.
- Names consistent: `scorePathHits`, `hits`, `strideStrikeChain`, `runStrideStrikeChain`, `executeStrideStrikeChain`, `rollSharedDamageAndSaves`.
