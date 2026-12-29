# Troop Area Geometry Note Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a troop is on either side of an area (emanation or burst), the GM-only note and the AI log say, per target, which segment measured, the distance, the reach and the rule that applied (#2530's far-edge and any-part readings).

**Architecture:** `creaturesInEmanation` and `creaturesInShapeAt` (`scripts/combat-leaves-2.mjs`) record a measurement per caught view in a side table on the returned array. A new pure leaf `scripts/area-geometry-note.mjs` turns the area, the caught list and its measurements into note lines (`describeAreaGeometry`). The area executors append those lines to their existing `gmLines`, which already reach the GM note and the agent action record.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-troop-area-geometry-note-design.md` (#4190, PR #4206).

## Global Constraints

- Measurement record per caught view: `{ fromLabel, toLabel, feet, reachFeet, rule, los }`; `rule` is `"fully-within"` (a troop segment against an emanation, far edge) or `"any-part"` (a burst or any other target); `feet` is edge-to-edge in feet (squares times `grid.distance`); `los` boolean.
- The returned arrays keep their contents and order; every caller works unchanged. With no troop on either side nothing is measured for the note and no line is added (non-troop results identical).
- `describeAreaGeometry(combat, area, caught)` lists every combatant a troop touches (any target when the user is a troop, any troop target), one row each with the nearest measuring pair, the distance and a verdict: `caught`, `out of range by N ft`, `blocked line`, `half inside, segment rule`. Capped at 12 rows (a final `+N more` row).
- GM-only: the lines go into `gmLines` (GM note) and so into the agent action record; never into player chat. Read-only: no write, no setting, no agent-service call, no combat change.
- The note states the burst's centre cell, radius and who placed it (the AI's choice or the caster's token); it does not explain why the AI chose the centre.
- `scripts/dungeon-combat.mjs` is not edited (#2388). `combat-leaves-2.mjs` and the executor files get small, call-site-size edits; their source-pin tests run after. Foundry 14 only; agents never bump `module.json`. Fixtures use made-up names.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Troop segments | `combatant.tokens` (live it can hold ONE entry: the own token), other segments only via `actor.otherSegments` (npc actors, `[]` non-troop); `troopTokens(combatant)` and `segmentViews(combatant)` in `troop-segments.mjs` are the readers; a segment view is a Proxy with `token`, `actor`, `segmentTokenId`, `realCombatant`; a non-troop or single-segment view IS the combatant | `troop-segments.mjs` comments (#3047 live read) |
| `flags.pf2e.troop.id` | the system's troop group id on segment tokens | spec; Task 1 reads one live troop to confirm (ops-verifier, read-only) |
| Area executor result | `{ results: [{ targetId, text, tone }], gmLines: string[] }`; the GM note is `gmLines.join("\n")` | `executeStrikeWithAreaSave`, `executePointAreaSave` |
| Burst point | a token-like `{ x, y, width, height }` centre; `tokenCell(center, gridSize)` gives its cell | `executePointAreaSave` |

Fixtures in every task carry both the live troop shape (one `combatant.tokens` entry plus `actor.otherSegments`, built through `segmentViews`/`troopTokens` expectations) and plain single tokens.

## Review Focus

- A non-troop caster and non-troop targets: no extra line, results byte-identical to today (Tasks 1, 3).
- A troop segment half inside an emanation is reported "half inside, segment rule" and is not in the caught list (Task 2).
- A hero out of range of every segment but a troop caster is listed with the nearest pair and "out of range by N ft", not silently dropped (Task 2).
- More than 12 touched combatants: 12 rows plus `+N more` (Task 2).
- A throwing or unreadable token never breaks the area effect: the note is skipped, the saves still roll (Task 3).

## File Structure

- Modify `scripts/combat-leaves-2.mjs`: `creaturesInEmanation`, `creaturesInShapeAt` record measurements; export `measuresOf(caught)`.
- Create `scripts/area-geometry-note.mjs`: `describeAreaGeometry`, `geometryLines`.
- Modify `scripts/combat-strike-executors.mjs` (`executeStrikeWithAreaSave`) and `scripts/combat-spell-executors.mjs` (`executePointAreaSave`) and the other `gmLines` area callers Task 1 finds.
- Modify `docs/architecture.md` and `GROUPS` (skill `update-architecture-docs`).
- Tests: `tests/area-geometry-note.test.mjs`, `tests/troop-area-measure.test.mjs`, `tests/troop-area-note-wiring.test.mjs`.

### Task 1: Read-only survey of the call sites

**Files:** none changed.

- [ ] **Step 1: List every caller of `creaturesInEmanation` and `creaturesInShapeAt`** (`grep -n "creaturesInEmanation\|creaturesInShapeAt" scripts/*.mjs`) and write in the PR description which of them return `gmLines`/`gmNote` (`executeStrikeWithAreaSave`, `executePointAreaSave`, the combat-leaves-3 area-cast sites near lines 1539 and 1597, and the Eclipse Burst and Karumzek Priest paths). Expected: the set of executors to wire in Task 3. Callers with no GM note (`mandible-frenzy`, `npc-prose-allies`, `spellstrike-recharge-feats`, reactions) are left unchanged: the measurement is recorded for them but no note is built.
- [ ] **Step 2: Find where each of those `gmLines` reaches the agent action record** (`gmNote` into `recordAgentAction` / `describeAgentAction`) and confirm the record is GM-only (#2143's log). Expected: no new hook needed.

### Task 2: Measurements and the pure note builder

**Files:**
- Modify: `scripts/combat-leaves-2.mjs`
- Create: `scripts/area-geometry-note.mjs`
- Test: `tests/troop-area-measure.test.mjs`, `tests/area-geometry-note.test.mjs`

**Interfaces:**
- Produces:
  - `measuresOf(caught): Map<view, { fromLabel, toLabel, feet, reachFeet, rule, los }>` (empty Map for an array without measurements); the two area functions set a non-enumerable `measures` property (a Map) on their returned array so `out`'s contents and `.length` are unchanged and no combatant object is mutated (a non-troop view is the combatant itself, so the record is not written onto views).
  - `describeAreaGeometry(combat, area, caught): string[]` with `area = { kind: "emanation" | "burst", feet, user?: Combatant, centre?: { x, y, width, height }, placedBy?: "ai" | "caster", exclude?: string[] }`; returns `[]` when neither the user nor any touched target is a troop.

- [ ] **Step 1: Write the failing tests.**
  - `troop-area-measure`: an emanation from a 3-segment troop user: each caught view has `measure.fromLabel` "segment N of 3 of <name>", the nearest segment, `feet`, `reachFeet`, `rule`; a troop target segment caught by far edge reports `rule: "fully-within"`; a non-troop target reports `any-part`; a burst from a point reports `fromLabel` as the centre cell; a blocked line gives `los: false` for the not-caught probe; with no troops the returned array still equals today's (same ids, same order) and `measuresOf` is empty.
  - `area-geometry-note`: the example line (`Eclipse Burst: centre B7, 20 ft burst. Hero: nearest segment 3 of 5 at 15 ft (any part in the area): caught.`) shape for a burst; an emanation line for a troop user naming the measuring segment; out of range ("out of range by 10 ft"), blocked line, half inside ("half inside, segment rule"); `[]` with no troops; 13 touched combatants give 12 rows plus `+1 more`; cell labels from `tokenCell`; who placed the burst appears once in the heading.

- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/troop-area-measure.test.mjs tests/area-geometry-note.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Implement.** In `combat-leaves-2.mjs`, record the measurement inside the existing loops only when a troop is involved (`sources.length > 1` or the target view has `segmentTokenId`), reusing the numbers already computed (`farEdgeSquares` / `chebyshevSquares` times `gridDistanceFt`), so the geometry itself does not change; attach through `Object.defineProperty(out, "measures", { value: map })`. `area-geometry-note.mjs` imports only `troop-segments.mjs` (`troopTokens`, `isTroop`, `segmentViews`, `segmentLabel`); the not-caught rows re-measure with the same edge-to-edge helper exported from `combat-leaves-2.mjs` (add `areaDistanceSquares(source, token, gridSize, { far })` there if `farEdgeSquares` / `chebyshevSquares` need sharing; the leaf receives it as an injected `measure` function so it imports no combat module). Every read is in `try`; a failure returns `[]`.

- [ ] **Step 4: Run the tests** (as Step 2) plus `tests/troop-segments-geometry.test.mjs`, `tests/troop-area-segments.test.mjs`, `tests/troop-segments-area-wiring.test.mjs`, and `tests/combat-module-cycles.test.mjs`. Expected: PASS.

- [ ] **Step 5: Commit** `feat(#4190): area measurements and the geometry note builder`.

### Task 3: Wire the note into the area executors, docs

**Files:**
- Modify: the executors Task 1 listed (at least `scripts/combat-strike-executors.mjs` `executeStrikeWithAreaSave` and `scripts/combat-spell-executors.mjs` `executePointAreaSave`), `docs/architecture.md`
- Test: `tests/troop-area-note-wiring.test.mjs`

**Interfaces:**
- Consumes: `describeAreaGeometry`, `measuresOf` from Task 2.

- [ ] **Step 1: Write the failing tests** driving the real executors with the existing harnesses (`tests/troop-segments-area-wiring.test.mjs` shows the shape):
  - `a troop user's emanation save: gmLines gains the geometry lines and the results are unchanged`.
  - `a burst against a troop target: gmLines names the segment and distance for the caught segment and the nearest pair for a not-caught one`.
  - `no troop: gmLines identical to today's`.
  - `describeAreaGeometry throwing is swallowed: the saves still roll and no line is added`.
  - `the AI action record carries the lines` (the `gmNote` reaches `recordAgentAction`'s input), and the lines never appear in a `results` text (the player-visible rows).

- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/troop-area-note-wiring.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Implement.** In each listed executor, after the caught list is computed, one call: `gmLines.push(...geometryLines(combat, area, caught))` where `geometryLines` is a try-wrapped `describeAreaGeometry` (export it from `area-geometry-note.mjs`). Each executor's `area` describes its own case (`kind`, `feet`, `user`/`centre`, `placedBy`: `"ai"` when the executor runs under an agent decision, else `"caster"`). Nothing else in the executors changes.

- [ ] **Step 4: Docs.** Run the `update-architecture-docs` skill: one sentence in `docs/architecture.md` for `area-geometry-note.mjs` (imported by `combat-strike-executors.mjs` and `combat-spell-executors.mjs`; imports `troop-segments.mjs`) and its `GROUPS` entry. Do not edit the generated graph or `docs/dungeon-combat-clusters.md`.

- [ ] **Step 5: Run** the new test, `tests/troop-*.test.mjs`, the source-pin tests of the edited files (`grep -ln "combat-strike-executors\|combat-spell-executors\|combat-leaves-2" tests/*.test.mjs`), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through the same `flock` command. Expected: PASS.

- [ ] **Step 6: Commit** `feat(#4190): troop area geometry note in the GM note and the AI log`.

## Gate

- All the test files above pass; the source-pin tests of the edited files, the cycle test and the scan guards pass.
- **Architecture impact:** one new leaf imported by the two executors; Task 3 Step 4 updates the prose and `GROUPS`, and `update-architecture-docs` keeps them in step.
- **Deployment impact:** `scripts/` change, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4190, stays open").
- **Live check (not the worker's):** the ops-verifier, with the owner's confirmation, casts Eclipse Burst in a scratch combat against a troop (a scratch scene via the #4177 hooks, `startCombat` with `noRewards` and `holdAi`, the Karumzek Priest as caster and a Skeleton Infantry troop and a hero as targets) and reads the AI log: each target has a line naming the segment and distance, and a far hero is listed as "out of range". Also reads one live troop's `flags.pf2e.troop.id` and `actor.otherSegments` shape read-only.

## Self-review

- **Spec coverage:** measurement record (Task 2); not-caught rows, verdicts and the 12 cap (Task 2); GM-only note plus AI log (Task 3, found in Task 1); non-troop unchanged (tests in 2 and 3); burst placement statement (Task 2 heading); verification (Gate).
- **Decisions beyond the spec:** the measurement is stored as a non-enumerable `measures` Map on the returned array rather than a property on each view, because a non-troop view is the combatant itself and writing to it would mutate real combatants; the spec's "attached to each caught view" is met through `measuresOf(caught).get(view)`. Callers without a GM note (mandible frenzy, prose allies, reactions) record but never print.
- **Type consistency:** `measuresOf`, `describeAreaGeometry`, `geometryLines`, the area object keys and the measurement keys are named the same in every task.
- **Proportion:** three tasks: survey, measure and builder, wiring.
