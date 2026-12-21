# Hazard Routine Capabilities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (#3251, #3028) Build the first two hazard-routine capabilities, A (the hazard's area: the module room its token stands in) and B (a routine step's own save with a reviewed per-degree table), and enter the two rows they unlock, Confounding Betrayal and Gravehall Trap (2 of 16 complex hazards, 0 today). (#3061) Record Self-Repair on Aethusa's Prison as correctly never offered.

**Architecture:** A pure `hazardAreaFor(scene, token)` in a new `scripts/hazard-area.mjs` returns the creatures in the room the hazard's token stands in (null when the scene has no such room, so the step stays a GM card). A routine step may carry a `save` and `degrees` table, validated in `hazard-turn.mjs` with the rest of the row, hash-pinned to the routine's `descriptionHash`, and applied per target through `applyNpcAbilityDegree` by a new `scripts/hazard-routine-save.mjs`. New code goes in `scripts/hazard-*.mjs`, never `dungeon-combat.mjs` (frozen, #2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, JSON tables, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-hazard-routine-capabilities-design.md` (Refs #3251, #3028, #3061; all stay open as trackers, #3251 and #3028 are not duplicates).

## Global Constraints

- Refs #3251, #3028, #3061, stay open: no closing keyword anywhere.
- The routine table stays whole-or-nothing: a row is entered only when the capability fully covers its routine text; otherwise the hazard stays a GM card. Eternal Flame (undead fire infusion has no model) and Summoning Rune (the pack's routine text is empty) stay GM cards, with reasons in the audit fixture. Poisoned Dart Gallery needs capability C (a free action at the start of each creature's turn): NOT in this plan; it is specced when A and B have landed (the PR notes it for the reporter).
- Capabilities D to I (movement and `1d4` direction, room state, hazard spell casting, forced actions, several actors in one hazard, self-heal and reset) are NOT built; the ranked list is recorded in the audit fixture's note.
- Rows are pinned to the routine `descriptionHash` already in `tests/fixtures/hazard-routine-audit.json`: Confounding Betrayal `16a02764351735`, Gravehall Trap `0262eec6791855`. Re-derive each with `descriptionHash` from the pf2e 8.7.2 pack text before entering the row; if it differs, stop and message the planner.
- The `degrees` schema: `{ criticalSuccess, success, failure, criticalFailure }`, each `{ damageMultiplier?: number, conditions?: [{ slug, value?, rounds? | minutes? }], penalties?: [...], immuneSeconds?: number }`. All four degrees required. A step's text is whole-or-nothing against its table (a degree the table leaves out is a validation problem).
- The reaction half of each hazard (Confounding Betrayal's Unmask with its "can't attempt flat checks to end confused" rider; Gravehall's Lunging Dead Will fear reaction) is out of scope here: those live in `hazard-reactions.json` (#2664 reactions) and are untouched. Say so in each row's `reviewer` note.
- #3061: no code. The `tests/fixtures/npc-self-ability-audit.json` golden keeps its Aethusa's Prison "never offered" row (two places: ~1890 and ~2614) with this reason: the prison is in the Revenge of the Runelords pack, not `pf2e.hazards`, so the module never spawns it; a GM-placed one joins the combat (`isComplex`) and gets a GM card; Self-Repair (regains 30 HP, then deactivates and resets at maximum HP) followed below maximum HP by Chromatic Eruption (20-foot emanation, 10d6 area damage of a type chosen by `1d4`) needs capability I and a random damage type.
- Agents never bump `module.json`.
- Architecture impact: two new modules (`hazard-area.mjs`, `hazard-routine-save.mjs`) imported by `hazard-turn.mjs` / `hazard-turn-runtime.mjs`; refresh `docs/architecture.md` prose and GROUPS in the same PR with the `update-architecture-docs` skill (never the generated Mermaid block); run the cycle and export-pin guards.
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Hazard actor | `type: "hazard"`, `system.details.isComplex` true, `system.details.routine` an HTML string | same | `isComplexHazard`, `routineFor` in `hazard-turn.mjs` |
| Hazard token | a scene TokenDocument (`x`, `y`, `width`, `height` in pixels) | n/a | Task 1 Step 1 read-only live query |
| Module room | the module's own dungeon data on the scene (rect from `roomRect` in `dungeon-layout.mjs` or a scene flag), to be confirmed | n/a | Task 1 Step 1 |
| Combatant creatures | live combatants that are not hazards (`routineTargets`) | n/a | `hazard-turn.mjs` |
| Degree application | `applyNpcAbilityDegree(combat, combatant, item, target, { none, conditions, immuneSeconds, penalties, effects })` | n/a | existing callers (`dungeon-combat.mjs` ~10850) |

Fixtures give a live-shaped hazard actor and token inside a module room, a token on a scene with no room, and the pack shape, plus the audit fixture so each of the 16 rows keeps its decision.

## Review Focus

- A hazard whose scene has no module room stays a GM card (the whole step, not a partial run), with the reason in the whisper.
- A creature outside the room (a neighbouring room, a corridor) is not a target; a creature in the room that is defeated or is itself a hazard is not either.
- Confounding Betrayal's critical success grants temporary immunity for 1 minute and a second routine within that minute skips that creature; success applies nothing; failure confused 1 round; critical failure confused 1 minute.
- Gravehall Trap rolls the 4d6 once for all targets (each target takes it scaled by its own degree), failure also cuts Speeds by 10 feet (minimum 5) for 1 round, critical failure doubles and Immobilizes for 1 round.
- A changed routine text (a different hash) matches nothing and the hazard stays a GM card; a malformed degrees table drops that row only and the rest of the table loads.

---

### Task 1 (A): the hazard's area

**Files:**
- Create: `scripts/hazard-area.mjs`
- Modify: `scripts/hazard-turn.mjs` (`ROUTINE_TARGETS` gains `"hazardArea"`; `routineTargets` resolves it through `hazardAreaFor`; `runRoutine` leaves the step undone and returns a "no area" signal when it resolves null), `docs/architecture.md` (prose and GROUPS)
- Test: `tests/hazard-area.test.mjs` (create), `tests/hazard-turn-routine.test.mjs`, `tests/hazard-routines-data.test.mjs`

**Interfaces:**
- Consumes: the combat's live combatants (`routineTargets` filtering), the scene's room data.
- Produces: `hazardAreaFor(scene, token, { combatants }) -> Combatant[] | null`: the non-hazard, living combatants whose tokens stand in the room containing the hazard token's centre; null when the scene has no module room at that point.

- [x] **Step 1: Live check, read-only (ops-verifier, zz scratch scope).** On a generated dungeon scene report where a room's rect lives (scene flags or the layout data), in what units, and whether a hazard token's centre can be tested against it; also what a non-dungeon scene reports. Record in the test header; if no room data is readable from a scene, stop and message the planner.
- [x] **Step 2: Write the failing tests.** `hazardAreaFor` returns exactly the living, non-hazard combatants inside the room; excludes a neighbouring room's creatures, a defeated one and a hazard combatant; a token standing exactly on a wall edge resolves to one room or null, never two; a scene with no rooms returns null. `routineTargets(combat, hazard, "hazardArea")` returns that list; a step with `targets: "hazardArea"` on a no-room scene runs nothing and `hazardTurn` falls back to the GM card. `validateRoutineTable` accepts `"hazardArea"`.
- [x] **Step 3: Run** `npx vitest run tests/hazard-area.test.mjs tests/hazard-turn-routine.test.mjs tests/hazard-routines-data.test.mjs`. Expected: FAIL.
- [x] **Step 4: Implement** `hazardAreaFor` (pure; takes the scene and token as data) and the `hazard-turn.mjs` edits. Refresh the architecture docs with the `update-architecture-docs` skill.
- [x] **Step 5: Run** the three files, the cycle and export-pin guards and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [x] **Step 6: Commit** `feat(#3251): a hazard routine step can target the hazard's room` (Refs #3251, stays open).

### Task 2 (B): a routine step's own save with degrees

**Files:**
- Create: `scripts/hazard-routine-save.mjs`
- Modify: `scripts/hazard-turn.mjs` (`rowProblems` accepts a step `{ action: "save", targets, save: { type, dc }, damage?: { formula, type }, degrees }` and validates the degrees table; `runRoutine` dispatches it), `scripts/hazard-turn-runtime.mjs` (the deps bag gains the save roller and `applyDegree`, reading them from the existing NPC-ability executors the way `trigger` is passed; no edit to `dungeon-combat.mjs` beyond a one-line deps entry if one is needed, followed by the source-pin tests)
- Test: `tests/hazard-routine-save.test.mjs` (create), `tests/hazard-turn-routine.test.mjs`, `tests/hazard-routines-data.test.mjs`, `tests/hazard-turn-wiring.test.mjs`

**Interfaces:**
- Consumes: Task 1's `"hazardArea"` targets; `applyNpcAbilityDegree`; the NPC save roller used by the other table-driven abilities (`rollNpcAbilitySave`); the damage roller.
- Produces: `validateDegrees(degrees) -> string[]` (problems; empty when valid); `runSaveStep(combat, combatant, step, deps) -> Promise<number>` (rolls the damage once if `step.damage`, each target rolls its own save, the target's degree row is applied: damage scaled by `damageMultiplier` (0, 0.5, 1 or 2), `conditions` and `penalties` through `applyDegree`, `immuneSeconds` recorded as the routine's temporary immunity so a target within it is skipped on later runs; returns the number of targets handled; never throws).

- [x] **Step 1: Live check, read-only (ops-verifier, zz scratch scope).** Confirm (a) how the existing NPC degree applier records a temporary immunity (and what key a hazard routine should use so a second run within the minute skips the creature), and (b) whether `penalties` supports a Speed reduction of 10 feet with a minimum of 5 for 1 round (the Chaotic spell's `createSpeedEffect` is the nearest model). If a Speed penalty is not expressible, stop and message the planner before Task 3: Gravehall Trap is then whole-or-nothing out and only Confounding Betrayal is entered.
- [x] **Step 2: Write the failing tests.** `validateDegrees` rejects a missing degree, an unknown condition slug, a negative or non-numeric multiplier and a non-numeric `immuneSeconds`; a row with a bad table is dropped and the rest load. `runSaveStep` with a fake roller: each of the four degrees applies exactly its row (damage scaled 0, 0.5, 1, 2 from one rolled damage; the listed conditions with their durations; the immunity recorded on critical success only); a target inside its immunity window is skipped; a failing save roll on one target does not stop the next; zero targets returns 0.
- [x] **Step 3: Run** the four files. Expected: FAIL.
- [x] **Step 4: Implement** `validateDegrees` and `runSaveStep` and the two edits; the damage is applied through the same `applyBasicSaveDamage` path other routine damage uses so resistances and the defeat seam apply.
- [x] **Step 5: Run** the four files, every test that `readFileSync`s `dungeon-combat.mjs` (if it was touched), the cycle and export-pin guards and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [x] **Step 6: Commit** `feat(#3251): a hazard routine step can roll its own save with reviewed degrees` (Refs #3251, stays open).

### Task 3 (#3028, #3061): the two rows and the records

**Files:**
- Modify: `data/hazard-routines.json` (two rows), `tests/fixtures/hazard-routine-audit.json` (the two decisions become `entered` with their reasons removed; the note gains the ranked capability list A to I and which hazards each unlocks; Eternal Flame and Summoning Rune keep `gmCard` with the reasons from Global Constraints), `tests/fixtures/npc-self-ability-audit.json` (the two Aethusa's Prison `neverOffered` reasons extended per Global Constraints)
- Test: `tests/hazard-routine-audit.test.mjs`, `tests/hazard-routines-data.test.mjs`, the npc-self-ability audit test (find with `grep -ln "npc-self-ability-audit" tests`)

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: two hash-pinned rows, written from the pack text:
  - **Confounding Betrayal** (hash `16a02764351735`): one step `{ action: "save", targets: "hazardArea", save: { type: "will", dc: 26 }, degrees }` with: criticalSuccess `{ damageMultiplier: 0, immuneSeconds: 60 }`; success `{ damageMultiplier: 0 }`; failure `{ conditions: [{ slug: "confused", rounds: 1 }] }`; criticalFailure `{ conditions: [{ slug: "confused", minutes: 1 }] }`. No damage.
  - **Gravehall Trap** (hash `0262eec6791855`): one step `{ action: "save", targets: "hazardArea", save: { type: "reflex", dc: 21 }, damage: { formula: "4d6", type: "bludgeoning" }, degrees }` with: criticalSuccess `{ damageMultiplier: 0 }`; success `{ damageMultiplier: 0.5 }`; failure `{ damageMultiplier: 1, penalties: [Speed -10 feet, minimum 5, rounds 1] }`; criticalFailure `{ damageMultiplier: 2, conditions: [{ slug: "immobilized", rounds: 1 }] }`.

- [ ] **Step 1: Write the failing tests:** both rows load with no validation problems and `routineFor` finds each from a live-shaped hazard actor (name plus `system.details.routine` hash); the audit test sees exactly 2 of 16 `entered` and the other 14 `gmCard` each with a reason; the self-ability audit's Aethusa's Prison rows carry the recorded reason; a one-character change to either routine text matches no row.
- [ ] **Step 2: Run** the three files. Expected: FAIL.
- [ ] **Step 3: Implement** the data and fixture edits (reviewer field: the planner/worker session name and "Unmask / Lunging Dead reactions stay in hazard-reactions.json").
- [ ] **Step 4: Run** the three files and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#3028,#3061): Confounding Betrayal and Gravehall Trap routines; Aethusa's Prison recorded` (Refs #3028, #3061, stay open).

### Gate

World reload needed (Deployment impact). The architecture-doc check from Task 1 passes. After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, spawns a Gravehall Trap and a Confounding Betrayal in a zz dungeon room with two zz creatures in it and one outside it, runs the hazard's turn, and confirms: only the two in-room creatures are affected, each per its own save degree, a critical success is immune on a second run within the minute, and a hazard placed on a no-room scene produces the GM card. The worker makes no live writes. File requests for the reporter after the code merges (not before): capability C (Poisoned Dart Gallery's free action at the start of each creature's turn) and capabilities D to I from the ranked list as one ticket each, sized by the dispatcher. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3251, #3028, #3061, stay open".

## Self-review

- Spec coverage: capability A (Task 1), capability B and the per-degree table (Task 2), the two rows with the pack numbers and hashes (Task 3), the ranked list and the GM-card reasons (Task 3 fixture note), #3061 as a record (Task 3), architecture refresh (Task 1).
- The reaction halves of both hazards and capabilities C to I are explicitly out of scope.
- Risk carried to a live step: whether a Speed penalty is expressible (Task 2 Step 1); the fallback is entering only Confounding Betrayal.
- Types: `hazardAreaFor`, `validateDegrees`, `runSaveStep` and the `"hazardArea"` target are defined in the task that produces them and only consumed after.
