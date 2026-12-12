# Spellshape extendRange Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pending `extendRange` spellshape (Reach Spell) widens the range the AI's spell candidates check by the record's feet, a touch spell becomes 30 feet, and Reach Spell is approved for AI casters beside Dizzying Spell.

**Architecture:** `extendRange` joins `EXECUTABLE_KINDS`. A pure helper widens the ready-spell lists' `rangeSquares` before the candidate builders run (`buildCandidateList`), tagging widened candidates; touch spells, which the ready-spell lists drop today, are carried with a touch flag so they can be widened. The cast executor re-checks range with the same widening. Reach Spell goes into the caster allowlist with reviewed metadata.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-spellshape-extend-range-design.md` (#1856; follow-up from #1120)

## Global Constraints

- Reach Spell text (pf2e 8.7.2, 1 action, concentrate, metamagic/spellshape): "increase that spell's range by 30 feet; a spell with a range of touch becomes 30 feet". The worker reads the real item and pins it with the same hash mechanism the allowlist uses for Dizzying Spell (a changed text disables the entry). Reviewed modification: `{ kind: "extendRange", feet: 30, touchFeet: 30, appliesTo: { hasRange: true } }` (exactly what the parser already produces; `tests/audit-kinetic-spellshape.test.mjs:17`).
- `modificationRunnable` accepts `extendRange` when `feet` is a positive integer and `touchFeet`, when present, is a positive integer. `extraTargets` and `changeDamageType` stay valid but non-executable (#2162 and #2163 own them); while one is pending every spell candidate is still filtered (existing guard).
- Widening: spell range squares plus `feet / gridDistanceFt`; a touch spell's range becomes `touchFeet / gridDistanceFt` (not touch plus 30). A spell with no range is unaffected. Line of sight is unchanged (`withinRangeAndSight`).
- The record is consumed by the cast as today (`applyCandidateToTurnState`) and kept when the cast fails to start (`spellshapeCastFailed`); a target beyond the extended range at cast time is refused with the normal out-of-range reason and the record kept.
- Widened candidates say so: the summary suffix is the existing ` [Reach Spell: +30 ft range]`.
- Foundry 14 only. Deployment impact: `scripts/` only, world reload on the GM client after the update, no restart. Architecture impact: none (existing files). Runtime change: the worker bumps `module.json` (fetch first, never reuse a number, update `download` URL). The ticket goes to `verification` after merge.

## Review Focus

- A 30 ft spell and a target at 40 ft: candidate only with Reach Spell pending; at 65 ft never (Task 2).
- A touch spell and a target at 25 ft: candidate only with Reach Spell pending; at 35 ft never (Task 2).
- A spell with no range (self, emanation-only) is not offered a widened candidate and is not filtered by `appliesTo` wrongly (Task 2).
- Reach Spell offered once per turn: not while a pending record exists, and not after the record is consumed within the same action budget twice (Task 3).
- A pending `extraTargets`/`changeDamageType` record still filters every spell candidate (Task 1).
- A failed cast start keeps the record and does not spend the action (existing test stays green).

## Planner findings

- **Touch spells are not candidates today.** `spellRangeSquares` (`dungeon-combat.mjs:2974`) only parses "N feet", so a touch spell is dropped from `readySpells` and the other ready lists (`:15116` and siblings, each `if (rangeSquares == null) return null`). The spec's "touch becomes touchFeet" therefore needs the ready-spell builders to carry touch spells with `touch: true` and a `rangeSquares` of 0 (unusable unless widened), or to be built twice; the plan has the builders set `touch: true, rangeSquares: 1` for touch spells **only when** an `extendRange` record is pending (`turnState.pendingSpellshape`), so no behavior changes without the feat. Spells whose targeting is not a creature (healing touch spells go through `healSpellRangeSquares`) are widened only where the builder is one of `cast`, `castArea`, `castAttack` (the types `applies` already supports).
- **Where to widen.** Builders take `spell.rangeSquares` and call `withinRangeAndSight(opponent, spell.rangeSquares)` (`agent-candidates.mjs:243`, `:650`, `:905`, `:976`); a single pure `widenSpellRanges(spells, mod, gridDistanceFt)` in `spellshape-pending.mjs` applied in `buildCandidateList` to the ready lists feeding `cast`, `castArea`, `castAttack` keeps the builders untouched. `applies()` (`spellshape-pending.mjs:81`) gets an `extendRange` branch: true for those candidate types when the candidate carries a numeric range (`hasRange`).
- **Execution.** The executor's own range check must use the same widening or it would refuse the targets the candidate builder just offered; the worker finds the check (search `rangeSquares`/`spellRangeSquares` use in the cast executors around `dungeon-combat.mjs:15116-15450` and the cast path) and passes the candidate's `spellshape.modification` through `widenSpellRanges`.
- **Allowlist.** `FEAT_ALLOWLIST.caster` (`feat-action-allowlist.mjs:53`) and `FEAT_STATE_META` (`:74`) hold Dizzying Spell; the tests that name them (`tests/feat-action-allowlist.test.mjs:98-116`) expect exactly one entry and change with this plan. The audit fixture `tests/fixtures/caster-feat-audit.json` regenerates (Reach Spell, slug `reach-spell`, moves to approved).

---

### Task 1: The executable kind

**Files:**
- Modify: `scripts/spellshape-pending.mjs` (`EXECUTABLE_KINDS`, `modificationRunnable`, header comment, `applies()` branch, new `widenSpellRanges`)
- Test: `tests/spellshape-pending.test.mjs` (extend or new), `tests/dungeon-combat-spellshape.test.mjs` (update the `:275` test)

**Interfaces:**
- Produces: `widenSpellRanges(spells: {rangeSquares: number, touch?: boolean}[], modification, gridDistanceFt = 5): spell[]` returning new objects (inputs untouched): `rangeSquares + feet/gridDistanceFt`, or `touchFeet/gridDistanceFt` for a touch spell, `spells` itself for any other kind; `modificationRunnable({ kind: "extendRange", feet: 30, touchFeet: 30 })` true, `feet: 0`, a non-integer or a bad `touchFeet` false.

- [ ] **Step 1: Write failing tests:** runnable cases above; `widenSpellRanges` 6 squares + 30 ft = 12 squares, touch spell 1 square becomes 6, other kinds return the input; `applyPendingSpellshape` keeps a spell candidate with an `extendRange` record (and suffixes the summary with `[Reach Spell: +30 ft range]`) and still drops a non-spell-type candidate's modification and a second spellshape feat; an `extraTargets` record still filters every spell candidate; the test at `dungeon-combat-spellshape.test.mjs:275` (extendRange never offered) is rewritten to expect it IS offered.
- [ ] **Step 2: Run** `npx vitest run tests/spellshape-pending.test.mjs tests/dungeon-combat-spellshape.test.mjs tests/audit-kinetic-spellshape.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** as listed.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1856: extendRange is an executable spellshape kind`.

### Task 2: Widened candidates and the cast check

**Files:**
- Modify: `scripts/agent-candidates.mjs` (`buildCandidateList` widens `readySpells`, `readyAreaSpells`, `readyAttackSpells` when `turnState.pendingSpellshape?.modification.kind === "extendRange"`), `scripts/dungeon-combat.mjs` (ready-spell builders carry touch spells while such a record is pending; the cast executors widen the range check by the candidate's `spellshape.modification`)
- Test: `tests/agent-candidates-spellshape-range.test.mjs` (new), `tests/dungeon-combat-spellshape.test.mjs` (extend)

**Interfaces:**
- Consumes: Task 1's `widenSpellRanges`.

- [ ] **Step 1: Write failing tests:** 30 ft single-target spell (6 squares), opponent at 8 squares: no candidate without a record, one with `{ kind: "extendRange", feet: 30 }` pending, summary suffixed; opponent at 13 squares: none even then; touch spell (flagged `touch`, 1 square) and opponent at 5 squares: candidate only with the record; at 7 squares: none; a no-range spell: no widened candidate and not wrongly filtered; execution: a cast chosen with the extension at 8 squares runs and consumes the record (fake cast path); the same target out of the extended range at cast time is refused with the normal out-of-range result and the record is kept; Reach Spell with no spell candidate available leaves the record pending and the turn playable.
- [ ] **Step 2: Run** `npx vitest run tests/agent-candidates-spellshape-range.test.mjs tests/dungeon-combat-spellshape.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** as listed.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/agent-candidates*.test.mjs tests/agent-turn-state-spellshape.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1856: widen spell candidates under a pending extendRange`.

### Task 3: Approve Reach Spell, audit and release

**Files:**
- Modify: `scripts/feat-action-allowlist.mjs` (caster set, `FEAT_STATE_META["reach-spell"]`, comments), `tests/feat-action-allowlist.test.mjs` (`:98-116`), `tests/fixtures/caster-feat-audit.json` (regenerate with the update env var the audit test names), `module.json`

- [ ] **Step 1: Write failing tests:** `FEAT_ALLOWLIST.caster` and `FEAT_STATE_META` hold both slugs; `featStateMeta("reach-spell")` returns the reviewed modification; the real Reach Spell item parses through `parseTargetedFeat` to `shape: "spellshape"` with that modification; a changed description disables it (pin); the feat is offered when the caster has it and no record is pending, and not while one is pending or after one use in the turn.
- [ ] **Step 2: Run** `npx vitest run tests/feat-action-allowlist.test.mjs tests/audit-kinetic-spellshape.test.mjs tests/feat-population-audit.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the allowlist entry and regenerate the fixture; review its diff (only Reach Spell moves).
- [ ] **Step 4: Run** `npx vitest run`. Fix only failures this change causes. Expected: PASS.
- [ ] **Step 5:** Fetch `origin/main`; bump `module.json` (patch, `download` URL); commit `#1856: Reach Spell for AI casters (vX.Y.Z)`; merge with `Refs #1856`, no closing keyword; the ticket goes to `verification`.

### Gate

- `npx vitest run` green. World reload on the GM client after the update; no restart.
- Live check by the verifier: a wizard NPC with Reach Spell uses it, then casts a 30 ft spell at a target 40 ft away and a touch spell at a target 25 ft away; a target beyond that is never offered.
