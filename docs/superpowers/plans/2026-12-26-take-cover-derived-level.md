# Take Cover Derived Level Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI is offered Take Cover with the cover level derived from `cover-calc` (never a level it has not earned); Shield Wall, Barrier Shield and We Are One are recorded never offered with reasons.

**Architecture:** A new pure leaf `scripts/take-cover-level.mjs` (`takeCoverLevel(...)`) over `coverBetween` (`scripts/cover-calc.mjs:61`; the plain-value input is built from the live combat in `combat-leaves-3.mjs` ~2013-2026). The level is baked into `other-effects/effect-cover`'s ChoiceSet (values `{bonus, level}`: lesser +1, standard +2, greater +4, greater-prone +4 prone only) with `applyChoice` (#991, #3359) as one allowed value. Take Cover is added as a basic-action candidate; the effect ends on move, attack or unconsciousness (Task 1 finds the existing watch) and at combat end.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-take-cover-derived-level-design.md` (Refs #3339, #3214, #1441, #991, #3359).

**Depends on:** nothing unmerged.

## Global Constraints

- **Take Cover (basic action, 1 action):** "Requirements: You are benefiting from standard cover, are near a feature that allows you to take cover, or are prone. If you would have standard cover, you instead gain greater cover (+4). Otherwise, you gain standard cover (+2). If you're prone, you gain greater cover against ranged attacks. Take Cover lasts until you move from your current space, use an attack action, become unconscious, or end it as a free action."
- **Level:** `takeCoverLevel(actor, combat)` computes `coverBetween` from each opposing combatant to the actor and takes the best: prone gives `greater-prone`; existing standard gives `greater`; otherwise `standard`. Found in the code: `coverBetween` treats an Effect: Cover already on the target as a source at its own level (`targetEffectLevel`), so the calculation must run WITHOUT the actor's existing Effect: Cover (otherwise Take Cover would step itself up); an already-active Take Cover effect means the feat is not offered again.
- **Gate:** offered only when the actor currently has standard cover against some opponent, or is prone, or is adjacent to a feature that gives cover (read as an adjacent wall segment or cover item from the cover-items data `cover-calc` uses; the specifier's call, flagged for the owner, as is "best level against any opponent, not the nearest").
- **Ending:** effect removed when the actor changes space, makes an attack action or becomes unconscious (the module's move and attack hooks; Task 1 finds the existing "ends on move" watch); combat end also removes it (`endsWithCombat`).
- **Never offered, recorded with reasons in the ratchet record:** Shield Wall (champion/fighter 6, reaction; fixed standard; needs a "Raise a Shield" trigger event and a watcher that ends the cover when adjacency or a shield is lost; neither exists); Barrier Shield (Spell Trickster spellshape; the cover calculator cannot represent a spell-created barrier object); We Are One (mythic Beast Lord, passive; no united-companion or shared-space model). The reporter is asked for tickets only when the dispatcher says.
- `dungeon-combat.mjs` is frozen (#2388): the candidate is added in the existing basic-action vocabulary file (Task 1 finds it); a one-line dispatch only if unavoidable (source-pin tests then). Agents never bump `module.json`. Architecture impact: new leaf; refresh `docs/architecture.md`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| coverBetween input | `{ attacker: {id, gx, gy, size}, target, creatures: [{id, gx, gy, size, cells?}], coverCells, targetEffectLevel, lineBlocked, forRoll }` | cover-calc.mjs:55-61 |
| effect-cover choices | ChoiceSet flag `cover`, values objects `{ bonus, level }` | cover-calc.mjs header; Task 1 |
| prone | the `prone` condition in `actor.itemTypes.condition` / `conditions` | Task 1 |

## Review Focus

- A creature with standard cover gets `greater`, one with none beside a wall gets `standard`, a prone one `greater-prone`; a creature in the open and not prone is not offered it.
- The effect is removed after a move or an attack; a second Take Cover while active is not offered; the level never steps up its own effect.
- The three never-offered rows are in the ratchet record with their reasons.
- Existing cover behaviour (AC roll bonus, canvas badge) is unchanged.

## File Structure

- Create `scripts/take-cover-level.mjs`, `tests/take-cover-level.test.mjs`.
- Modify the basic-action candidate vocabulary (Task 1 names the file), the move/attack end-of-effect watch, `tests/fixtures/stance-choice-review.json` and `tests/stance-choice-review.test.mjs` (three never-offered rows), `docs/architecture.md`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Confirm the `coverBetween` input shape for a live combatant pair (use the builder at `combat-leaves-3.mjs` ~2013), which watch ends a self effect on movement, how Take Cover is added as a basic-action candidate (`grep -rn "basic" scripts/agent-candidates.mjs`), how the pack's `actions/basic/take-cover` selfEffect is currently skipped, and the live shape of prone.

### Task 2: The leaf and the offer

**Files:** create the leaf and test; modify the files above.

**Interfaces:**
- Produces: `takeCoverLevel(actor, combat): "standard" | "greater" | "greater-prone" | null` (null: not eligible).

- [ ] **Step 1: Write the failing tests** (live tokens on a real grid with a wall segment and an obstacle): the Review Focus lines.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/take-cover-level.test.mjs tests/stance-choice-review.test.mjs` (plus `grep -ln "coverBetween\|cover-calc" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the leaf, the candidate with the baked pick, the ending watch and the three never-offered ratchet rows.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test, `tests/combat-module-cycles.test.mjs`, the source-pin tests if `dungeon-combat.mjs` was touched, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf and importers, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch creature beside a scratch wall takes cover (standard, +2), one already behind standard cover gets greater (+4), moving ends it.
- [ ] **Step 7: Commit** `git commit -m "feat(#3339): Take Cover with the level derived from cover-calc"`.

## Gate

- Targeted tests, the module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: derived level and baked pick (Task 2); gate (Task 2); ending (Task 2); three never-offered rows (Task 2); the four spec tests (Task 2); Task 1's reads.
- Found beyond the spec: `coverBetween` counts an Effect: Cover already on the target, so the level must be computed without it and a second Take Cover refused; the input builder lives in `combat-leaves-3.mjs`, so the leaf takes the built input rather than touching tokens.
- Left to code reads at implementation: Task 1's candidate vocabulary, ending watch and prone shape.
- Types: `takeCoverLevel` named the same in every task.

## Corrections found in Task 1

- **`applyChoice` cannot bake the level.** Effect: Cover's ChoiceSet values are objects `{ bonus, level }`; `isInterpretableChoiceSet` accepts only string or number values, so `legalChoices` is null and `applyChoice` returns null. The level is derived, not picked, so `selectChoice` (the pure setter `applyChoice` ends in) writes it, and pf2e takes an object selection by deep equality.
- **Take Cover is not "skipped" on an actor item.** Characters hold no Take Cover item; the self-effect loop never sees it. `computeSelfEffectVocabularyEntries` appends the entry and `executeSelfEffectFeat` routes the sentinel `itemId` `take-cover` through `SELF_EFFECT_EXECUTORS` (no `dungeon-combat.mjs` edit; `combat-leaves-2.mjs` cannot import the module that reads the cover input).
- **There are no never-offered rows in `stance-choice-review.json`.** That record reviews stance and action-feat ChoiceSet feats; none of the four cover feats is on it. They appear only as `feats` of the one generated Effect: Cover row of `choice-effects-audit.json`. The true state is recorded in `tests/fixtures/cover-feats-review.json`: Shield Wall is offered as its own reaction (#3983), Barrier Shield is never offered (its follow-up is `takeCoverLevel`'s `extraNearFeatures`), We Are One's Lesser cover is counted but is not standard.
- **Barrier Shield is a cover feature, not existing standard cover** ("you can spend an action to Take Cover to gain standard cover from it"), so the extension point is `extraNearFeatures`; `extraStandardCover` is for a source that already is standard cover.
- **Order of levels (RAW):** standard cover already standing wins (greater, +4 against every attack); a prone creature WITHOUT standard cover gets "standard cover, and greater cover against ranged attacks". The pack's greater-prone choice gives only the ranged half (its AC FlatModifier needs prone AND a ranged attack), so that case creates TWO Effect: Cover items, standard (+2, every attack) and greater-prone (+4, ranged only; the highest circumstance bonus applies), tagged with one `takeCover` group id (`takeCoverLevels`). The watch, the combat-end sweep and the second-Take-Cover refusal see both. `existingCoverLevel` reads the standard one and ignores greater-prone, so `coverBetween` and the canvas badge show standard once; no code change was needed there.
