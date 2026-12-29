# Burst Placement Log Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Depends on:** #4190's code (`scripts/area-geometry-note.mjs`, `geometryLines`, the executors' `gmLines` call; plan `docs/superpowers/plans/2026-12-29-troop-area-geometry-note.md`). Task 1 and Task 2 do not need it; Task 3 renders through it. The ticket carries `blocked` until #4190's code is on `main`.

**Goal:** The GM note and the AI action record explain how a burst or emanation was placed: the chosen centre, the radius, who was in the template at what distance, and how many creatures each other candidate centre would have caught; a troop is tested per segment token.

**Architecture:** `computeAreaPlacements` (`scripts/combat-leaves.mjs`) gains a per-placement `measure: { centre, radiusFeet, test, rows }` beside the unchanged `affected`/`affectedAllies`, and tests every troop segment token (`troopTokens`). A pure `describePlacement` in `scripts/area-geometry-note.mjs` (the #4190 leaf) renders a `centre` row kind from the chosen placement and its sibling candidates. The executors that already append `geometryLines` pass the chosen placement through.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-burst-placement-log-design.md` (#4242, PR #4246).

## Global Constraints

- `measure` row: `{ id, name, side: "foe" | "ally", inTemplate: boolean, centreFeet: number, segment?: { index, count } }`; `centre` is `{ x, y }` in scene pixels plus a grid-cell label from `tokenCell`-style helper; `radiusFeet` is the burst radius. Rows: every affected token plus up to 12 nearest unaffected ones, sorted by `centreFeet`. `centreFeet` is the distance from the burst centre to that token's centre, in feet (grid-distance rounding as the module uses elsewhere, `pf2eDistanceFeet`-style).
- `affected` and `affectedAllies` are unchanged for non-troops (same ids, names and order). For a troop, each segment token (`troopTokens`) is tested on its own and the troop is affected when ANY segment centre is in the template (as `creaturesInShapeAt` does); the row names the segment (`segment 2 of 4`).
- The rule was read by the specifier (Player Core p. 428, Archives of Nethys Rules.aspx?ID=2384): a burst affects "each creature whose space (or even one square of its space) is within the burst"; a line affects each creature whose space it overlaps; emanation and cone have no inclusion sentence. The token-centre test in `computeAreaPlacements` therefore deviates for bursts and lines; that fix is #4256 (separate fast-track bug), NOT this plan. This plan changes which creatures are affected only through the troop-segment test, and the log reports the test the path actually uses at the time: `measure.test` is `"centre"` today (the token centre in the template); #4256's change sets it to whatever it ships (for example `"any-square"`), and the note prints it (`test: centre of token`). No separate-bug step, and no wording change in #4190's note beyond printing `measure.test`.
- The note is GM-only and also in the AI action record, through #4190's path; players never see it. One `centre` line per burst.
- `scripts/dungeon-combat.mjs` is not edited (#2388). Placements are also built by `npc-basic-burst-execute.mjs` and read by many tests with mocked `computeAreaPlacements`, so `measure` is OPTIONAL everywhere it is read (a placement without it renders nothing). Foundry 14 only; agents never bump `module.json`. Fixtures use made-up names.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Placement | `{ centerType: "opponent" \| "self", centerId, affected: [{id, name}], affectedAllies: [{id, name}] }` from `computeAreaPlacements` | `combat-leaves.mjs` ~1567 |
| Template shape | `canvas.templates.get(doc.id).shape.contains(dx, dy)` in template-local pixels (live `PIXI` shape), `canvasObject._computeShape()` when absent | same function |
| Token centre | `tokenCenter(token, gridSize)` pixels; token documents `x`, `y`, `width`, `height` in grid units | same file |
| Troop | actor `flags.pf2e.troop` / `isTroop(actor)`; `troopTokens(combatant)` returns the segment token documents; `segmentViews` a Proxy over the combatant per segment (`segmentTokenId`) | `scripts/troop-segments.mjs` |
| Candidates at the chooser | AI candidate lists hold `placements` per area spell/ability (`combat-agent-turn.mjs` 540/586/658; `combat-leaves-4.mjs` ~2568 `computeNpcAbilityVocabulary`) | read on `origin/main` |

Fixtures: a stand-in `canvas.templates` with a `shape.contains` closure (live shape is a PIXI circle; a plain circle test is the same call), token documents with grid-unit `width`/`height`, and a troop actor with `flags.pf2e.troop` and `otherSegments`.

## Review Focus

- A troop with three segment tokens, one inside, is affected, and its row names that segment (Task 1).
- A non-troop's `affected` and `affectedAllies` are byte-identical to today's (Task 1, regression against the existing area tests).
- More than 12 unaffected tokens: only the 12 nearest are listed (Task 1).
- A placement without `measure` (mocked callers) renders nothing and does not throw (Task 3).
- No template shape (viewed scene mismatch or unreadable): `measure` is absent, `affected` is `[]` exactly as today (Task 1).

## File Structure

- Modify `scripts/combat-leaves.mjs`: `computeAreaPlacements` (`measure`, per-segment test).
- Modify `scripts/area-geometry-note.mjs` (#4190's leaf): `describePlacement`, the `centre` row kind in `geometryLines`.
- Modify the call sites that already build `gmLines` for area casts and abilities (found in Task 3).
- Tests: `tests/area-placement-measure.test.mjs`, `tests/area-placement-note.test.mjs`; docs: `docs/architecture.md` only if an import edge is added.

### Task 1: Per-token rows and troop segments in `computeAreaPlacements`

**Files:**
- Modify: `scripts/combat-leaves.mjs`
- Test: `tests/area-placement-measure.test.mjs`

**Interfaces:**
- Produces: each returned placement gains `measure: { centre: { x, y }, radiusFeet, test: string, rows: Row[] }` (Row as in Global Constraints); `test` names the inclusion test in use (`"centre"` today).

- [ ] **Step 0: Coordinate with #4256.** Check whether #4256's code has merged (`git log origin/main --oneline -- scripts/combat-leaves.mjs`, `gh issue view 4256`). If it changed how `computeAreaPlacements` tests a token, read its new test and set `measure.test` and each row's `inTemplate` from that same test (one function, so the log cannot disagree with the placer); if not, `measure.test = "centre"`. Do not change the placer's test here.
- [ ] **Step 1: Write the failing tests** (`tests/area-placement-measure.test.mjs`, `canvas`/`game`/`scene` stubbed as `tests/guardian-defenses-area.test.mjs` does): rows carry the right `centreFeet` and `inTemplate` for a fixture circle (a token 15 ft away in, one 30 ft away out of a 20 ft burst); the cap (14 unaffected tokens give the affected rows plus the 12 nearest unaffected); a troop actor with three segment tokens, only segment 2's centre inside, is in `affected` once and its row has `segment: { index: 2, count: 3 }`; a troop with none inside is not affected and its nearest segment row is listed with `inTemplate: false`; a non-troop's `affected`/`affectedAllies` equal a recorded baseline; allies get `side: "ally"`; no shape gives no `measure`.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/area-placement-measure.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** in `computeAreaPlacements`: for each pool entry take `troopTokens(entry)` when it is a troop (else `[entry.token]`), test each token centre with `shape.contains`, compute `centreFeet` per token, build rows, then `measure`. Keep the existing `withBondedGuardians(...)` wrapping of `affected`/`affectedAllies` exactly. Reads are in `try`; a failure drops `measure` only.
- [ ] **Step 4: Run** the new test, `tests/guardian-defenses-area.test.mjs`, `tests/dungeon-combat-spell-region.test.mjs`, `tests/npc-basic-burst-*.test.mjs`, the source-pin tests that read `combat-leaves.mjs` (`grep -ln "readFileSync" tests/*.test.mjs` naming it) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4242): burst placements carry a per-token measure and test troop segments`.

### Task 2: Which score each chooser maximises (read-only, recorded)

**Files:** none changed; the finding goes in the PR description and `describePlacement`'s doc comment.

- [ ] **Step 1:** Read the choosers: `combat-agent-turn.mjs` ~540/586/658 (area spells, tiers), `combat-leaves-4.mjs` ~2568 (`computeNpcAbilityVocabulary`) and the model-facing candidate builders that consume `placements`, plus `npc-basic-burst-execute.mjs` 123 and 386. For each, record where a placement is picked (by the model, by a count, by a first match) and which value decides it (foes caught, allies caught, net).
- [ ] **Step 2:** Write the one-line "why" each chooser can honestly state (for example "most foes caught, fewest allies") into a small const table in the Task 3 test (`CHOOSER_WHY`), keyed by chooser. If a chooser lets the model pick the centre, the line says so ("chosen by the model; counts shown for comparison") rather than inventing a rule.
- [ ] **Step 3: Commit** nothing here (the findings are used by Task 3); note them on #4242.

### Task 3: Render the `centre` line

**Files:**
- Modify: `scripts/area-geometry-note.mjs`, the executors' `gmLines` call sites that run an area cast or ability from a chosen placement (find with `grep -n "geometryLines(" scripts/*.mjs`)
- Test: `tests/area-placement-note.test.mjs`

**Interfaces:**
- Consumes: Task 1's `measure`; #4190's `geometryLines`.
- Produces: `describePlacement(chosen, candidates, { why, label }): string[]` where `chosen` is a placement, `candidates` the sibling placements (up to 3 others by foes caught), `label` the spell/ability name; returns one line such as `Eclipse Burst: centre <cell>, 20 ft burst; caught 2 foes, 0 allies. Other centres: <cell> would catch 1 foe and 0 allies. Hero: 35 ft from centre (not in template). <why>` plus the rows (12 cap, segments named); `[]` when `chosen.measure` is absent. `geometryLines` appends it when its `area` input carries `placement` and `candidates`.

- [ ] **Step 1: Write the failing tests:** the example line for a chosen placement with two candidates; segment rows name the segment; a placement without `measure` gives `[]`; candidate counts come from each candidate's `affected`/`affectedAllies` lengths; at most 3 candidates; the AI action record carries the line and no player-visible result text does (as #4190's wiring test asserts); the `CHOOSER_WHY` strings from Task 2 appear.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/area-placement-note.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `describePlacement` (pure; imports only `troop-segments.mjs` labels already used there) and thread the chosen placement and its siblings to each `geometryLines(...)` call: the executor receives the chosen candidate (it already holds `placements`/centre id), so pass `area.placement` = the placement whose `centerId` matches and `area.candidates` = the other placements of the same candidate. If a call site cannot reach the placements, record that in the PR and leave it unwired rather than recomputing (the spec rejects a re-measure that could disagree).
- [ ] **Step 4: Docs.** If an import edge was added (`combat-leaves.mjs` importing `troopTokens` from `troop-segments.mjs` is likely new), run the `update-architecture-docs` skill (prose and `GROUPS`); do not edit the generated graph. Otherwise record "no import change" in the PR.
- [ ] **Step 5: Run** the new test, Task 1's tests, #4190's tests (`tests/area-geometry-note.test.mjs`, `tests/troop-area-note-wiring.test.mjs`), `tests/module-load-safety.test.mjs`, `tests/combat-module-cycles.test.mjs` and the scan guards, same `flock` command. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4242): the area note explains the chosen burst centre`.

## Gate

- All the test files above pass; the source-pin tests of every edited file, the cycle test, the module-load test and the scan guards pass.
- **Architecture impact:** none expected beyond #4190's leaf and one possible import (`troop-segments.mjs` into `combat-leaves.mjs`); Task 3 Step 4 updates prose and `GROUPS` if an edge is added.
- **Deployment impact:** `scripts/` changes, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4242, stays open").
- **Live check (the ops-verifier's, owner confirmation):** in a scratch combat (the #4177 route, `noRewards`, `holdAi`) the Karumzek Priest casts Eclipse Burst with a hero far from every troop segment (the #2530 case); the GM note names the centre, the radius, the hero's distance (not in template), the segment rows and the candidate counts, and a player sees none of it.

## Self-review

- **Spec coverage:** `measure` rows with the 12 cap (Task 1); per-segment troop test (Task 1); chosen-centre line with candidate counts and the chooser's rule (Tasks 2, 3); GM-only note through #4190's renderer (Task 3); the rule is recorded and the log reports the test in use, with #4256 owning the deviation fix (Constraints, Task 1 Step 0); tests as listed; live check (Gate).
- **Decisions beyond the spec:** `measure` is optional everywhere so mocked callers keep working; a call site that cannot reach the placements is left unwired and reported, never re-measured; the `CHOOSER_WHY` table is produced by reading the choosers (Task 2) because the spec leaves the rule per chooser open.
- **Type consistency:** `measure`, `rows`, `describePlacement`, `CHOOSER_WHY`, `centreFeet` are named the same in every task.
- **Proportion:** three tasks (placer, read-only chooser study, renderer).
