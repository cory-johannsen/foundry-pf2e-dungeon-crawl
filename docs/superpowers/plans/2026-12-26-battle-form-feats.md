# Battle-Form Feats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Spirit Guide Form and Worm Form are offered to the AI through the existing choice-effect route (the system's own battle form does the statistics), with a Huge-footprint space guard for Worm Form, form-state gates while in a form, and no stacking.

**Architecture:** A new leaf `scripts/battle-form.mjs` holds the pure helpers (`inBattleForm`, the Huge-footprint fit test, the forbidden-action gates). The allow-lists are plain entries in `CHOICE_EFFECT_ALLOWLIST` (`scripts/feat-effect-choices.mjs:51`); the turn loop's existing skip place (found by Task 1) calls the gates.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-battle-form-feats-design.md` (Refs #3316, #3210, #3211, #3212; follows `2026-12-20-action-feat-choice-allowlists-design.md`).

**Depends on:** nothing unmerged.

## Global Constraints

- **Texts (pf2e 8.7.2):** Spirit Guide Form: 2 actions, once per day, 1 minute, end early as a free action; "can't use any other actions granted by this archetype" meanwhile. Worm Form: 2 actions; "must have enough space to expand into or the ability is lost"; gains the animal trait; can be Dismissed. A battle form's attacks are the only Strikes allowed (the system's own rule).
- **System does the form:** Effect: Worm Form carries two `BattleForm` rule elements (purple worm, hybrid; `canCast: true` on the hybrid only); Effect: Spirit Guide Form uses plain rule elements (`ActorTraits` incorporeal, `Resistance`, two `Strike` rows, force `DamageDice`). Do not reimplement statistics; the AI reads the replaced strikes. Token resizing is the system's.
- **Allow-lists:** Spirit Guide Form `claw`, `jaws`; Worm Form `purple-worm`, `hybrid`. Both rows leave `off` in `tests/fixtures/stance-choice-review.json` and in the constants of `tests/stance-choice-review.test.mjs` (`FORM`, `OFF_ACTION_FEATS`, `OFF_REASONS`, the allowed list), and are `candidate: list` (2 options) in `tests/fixtures/choice-effects-audit.json`.
- **Space guard (Worm Form):** offered only when the Huge footprint (4x4 squares) fits at the token's position without crossing a wall or another creature's token; otherwise not offered (the safe reading of "the ability is lost").
- **Form state:** `inBattleForm(actor)` is true while the system's `battle-form` roll option is set (Worm Form) or the Spirit Guide effect is present. While true the turn loop skips actions the form forbids: spellcasting (the hybrid keeps it through its own `canCast`) and, for Spirit Guide Form, the archetype's other actions. Each gate is a reviewed list from the system's own text, not a guess. **No stacking:** neither feat is offered while any battle form is active.
- **Left out (flagged for the owner):** offering the other ~50 battle-form spells (the guard would help them): separate work, the reporter is asked only when the dispatcher says. `dungeon-combat.mjs` is frozen (#2388): only one-line call sites if the skip place lives there; run the source-pin tests after any edit. Agents never bump `module.json`.
- Architecture impact: new leaf, refresh `docs/architecture.md` (`update-architecture-docs`). Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| battle-form roll option | the system's `battle-form` option in `actor.rollOptions.all` (object of booleans) or the stored array; read both shapes | Task 1 |
| strikes | the replaced `actor.system.actions` list while in form | Task 1 |
| effect item | `actor.itemTypes.effect` with `system.slug` of the form effect | Task 1 |
| footprint | token position, grid size and walls from the scene (`footprintGapSquares`-style helpers in combat-primitives.mjs) | Task 1 |

## Review Focus

- Worm Form is declined with a wall or another token in the 4x4 footprint (including partly off-grid) and offered in open space.
- In form a spell is not offered, except the hybrid's; Spirit Guide Form blocks the archetype's other actions; ending the form restores them.
- A second form is not offered; the Dismiss/early-end path leaves no stale state.
- Both feats are offered with only the allowed choices.

## File Structure

- Create `scripts/battle-form.mjs`, `tests/battle-form.test.mjs`.
- Modify `scripts/feat-effect-choices.mjs` (allow-list), the turn-loop skip place (Task 1), `tests/fixtures/stance-choice-review.json`, `tests/stance-choice-review.test.mjs`, `tests/fixtures/choice-effects-audit.json` if it records routes, `docs/architecture.md`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Check the exact roll options the system sets for a battle form (pf2e source `BattleForm` rule element, and a read-only live query of the roll-option shape); list the actions a battle form forbids from the system's own text; find where the turn loop already skips actions for a state like this (candidate filters in `agent-candidates.mjs` / `dungeon-combat.mjs`) so the gate reuses it; confirm the two feats' choice sets are readable by `legalChoices`.

### Task 2: The leaf, the allow-lists and the gates

**Files:** create the leaf and test; modify the files above.

**Interfaces:**
- Produces: `inBattleForm(actor): boolean`; `hugeFootprintFits(token, scene): boolean` (4x4 squares from the token's top-left, no wall crossing, no other token); `formForbids(actor, candidate): boolean` (reviewed lists: spells unless `canCast`; Spirit Guide Form: the archetype's other actions).

- [ ] **Step 1: Write the failing tests** (a live character with the real effect item, the live roll-option array and strikes list): both feats offered with the allowed choices only; Worm Form declined with a wall or token in the footprint and offered in open space; in form a spell is not offered and the hybrid's is; Spirit Guide Form blocks the archetype's other actions; a second form not offered; the ratchet rows updated for both.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/battle-form.test.mjs tests/stance-choice-review.test.mjs` (plus `grep -ln "CHOICE_EFFECT_ALLOWLIST\|choice-effects-audit" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the leaf, the allow-list entries, the footprint guard on the Worm Form offer, the gates at the place Task 1 found and the fixture and test-constant updates.
- [ ] **Step 4: Run to verify pass:** the same files, the source-pin tests that read `dungeon-combat.mjs` (only if touched), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf, its importers, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch character with Worm Form: refused beside a scratch wall, offered in the open, in form takes the system's strikes and no spell is offered; Spirit Guide Form likewise.
- [ ] **Step 7: Commit** `git commit -m "feat(#3316): Spirit Guide Form and Worm Form through the choice-effect route"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: allow-lists and ratchet (Task 2); space guard (Task 2); form state and gates (Task 2); no stacking (Task 2); the Task 1 reads; the five spec tests (Task 2).
- Found beyond the spec: the ratchet has several constants plus two fixtures to change together; the roll-option shape (object vs array) is read both ways; the skip place is unknown until Task 1, and if it is in the frozen `dungeon-combat.mjs` only a one-line call goes there.
- Left to code reads at implementation: Task 1's roll options, forbidden-action lists and skip place.
- Types: `inBattleForm`, `hugeFootprintFits`, `formForbids` are named the same in every task.
