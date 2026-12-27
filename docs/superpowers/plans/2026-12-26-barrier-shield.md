# Barrier Shield Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Barrier Shield (Spell Trickster) is represented as a caster-held effect (no placed object) that serves as Take Cover's feature, yields standard cover tied to the Shield duration, withholds Shield Block, and is chosen only by casters who cannot Shield Block anyway.

**Architecture:** A new leaf `scripts/barrier-shield.mjs`: the hash-pinned feat check, the module effect (no rule elements, flag `barrierShield: true`, the Shield spell's own duration), the policy and the linking of Take Cover's cover (`fromBarrierShield`). The modification is a cast-time modification following `scripts/spellshape-state.mjs` (`MODIFICATION_KINDS` :19, `validateModification` :46; pending state in `spellshape-pending.mjs`). #3339's `take-cover-level.mjs` requirement gate accepts the flag as a feature; the reaction collector refuses Shield Block while the effect is present.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-barrier-shield-design.md` (Refs #3984, #3339; follows `2026-12-26-take-cover-derived-level-design.md`).

**Depends on:** #3339's Take Cover gate and `take-cover-level.mjs` (plan PR #3981, code unmerged). The ticket also carries `blocked` until that code merges.

## Global Constraints

- **Text (pf2e 8.7.2):** Barrier Shield (Spell Trickster archetype feat 4, no action): "When you cast Shield, you can modify the spell to create a solid barrier you can use for Cover, but not for blocking. You can't use the Shield Block reaction when the spell is modified in this way, but you (and only you) can spend an action to Take Cover to gain standard cover from it." The Shield cantrip lasts "until the start of your next turn"; its Shield Block ends the spell.
- **No token, wall or Region (decided in the spec):** `cover-calc`'s `coverCells` would give cover to every attacker, contradicting "only you", and would invent a location the text does not state. The three things granted, all on the caster: (1) the barrier is a "feature that allows you to take cover" for its caster; (2) Take Cover from it gives standard cover (Take Cover's own "otherwise standard", not stepped up to greater by the barrier alone; standard cover from elsewhere still steps up); (3) no Shield Block while the modified Shield is up; the barrier ends with the spell.
- **Effect:** a caster-held module effect "Barrier Shield" (no rule elements) created when the modified Shield is cast, with the Shield spell's duration, flagged `barrierShield: true`. The Cover effect Take Cover creates from it is tagged `fromBarrierShield` and removed when the Barrier Shield effect ends.
- **Policy (the specifier's call, flagged for the owner; a named reading):** the AI modifies Shield only when the caster cannot Shield Block anyway (no Shield Block feat or reaction); otherwise it keeps the default block. A visible barrier token would be a different design.
- **Hash pin:** the feat's `descriptionHash` (14 hex) from a throwaway script over the pack text, never typed; a drifted text is ignored.
- **Left out:** barrier hit points or destruction; a barrier visible on the map.
- **Flag/effect clears** on an unlinked token's synthetic actor use the empty-form write, never `actor.unsetFlag`. `dungeon-combat.mjs` frozen (#2388): none expected; a one-line call only if unavoidable (source-pin tests then). New `module.mjs` lines obey the module-load test. Agents never bump `module.json`.
- Architecture impact: none expected (extensions in existing modules; Task 2 checks). Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| spellshape pending | the record `spellshape-pending.mjs` keeps per caster for a cast-time modification | Task 1 |
| Shield cast | a spell cast chat message / the AI's Shield cantrip candidate; Shield Block collected by `collectDefensiveReactionOptions` | Task 1 |
| Take Cover requirement | #3339's gate and level function (`takeCoverLevel`) | #3339 plan; Task 1 |
| Shield duration | the Shield spell-effect's `system.duration` (until the start of the caster's next turn) | Task 1 |

## Review Focus

- A modified Shield creates the Barrier Shield effect with the spell's duration, an unmodified one does not.
- Take Cover is offered next to no other feature and yields standard cover (never greater from the barrier alone); the cover is removed when the barrier ends.
- Shield Block is not offered while it is up; a caster with Shield Block keeps the default; a drifted feat text is ignored.
- Other spellshape modifications and the unmodified Shield are unchanged.

## File Structure

- Create `scripts/barrier-shield.mjs`, `tests/barrier-shield.test.mjs`.
- Modify `scripts/spellshape-state.mjs` (a modification kind or a registry entry; Task 1 decides), `scripts/take-cover-level.mjs` (the gate accepts the flag; from #3339), the reaction collector (Shield Block refusal), `docs/architecture.md` if imports changed.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Confirm the AI casts the Shield cantrip today and where its Shield Block is collected; how the spellshape machinery records a cast-time modification (and whether a self-effect creating modification needs a new `MODIFICATION_KINDS` member); the live shape of Take Cover's requirement check from #3339 once merged; the Shield effect's duration shape.

### Task 2: The effect, the gate and the policy

**Files:** create the leaf and test; modify the files above.

**Interfaces:**
- Produces: `isBarrierShield(item): boolean` (hash-pinned); `shouldModifyShield(actor): boolean` (the policy); `applyBarrierShield(combatant, shieldEffect, deps): Promise<Effect|null>`; flag `barrierShield`; cover tag `fromBarrierShield`.

- [ ] **Step 1: Write the failing tests** (a live Spell Trickster with the real feat and Shield spell, live tokens on a grid): the Review Focus lines; the policy cases (with and without Shield Block).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/barrier-shield.test.mjs` (plus `grep -ln "spellshape-state\|take-cover-level" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the leaf, the cast-time modification, the Take Cover feature acceptance and cover linking, and the Shield Block refusal.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test, `tests/combat-module-cycles.test.mjs`, the source-pin tests if `dungeon-combat.mjs` was touched, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture check** (`update-architecture-docs`): run only if imports changed.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Spell Trickster without Shield Block casts a modified Shield, takes cover (standard) and loses it at the start of its next turn; Shield Block is not offered meanwhile.
- [ ] **Step 7: Commit** `git commit -m "feat(#3984): Barrier Shield as a caster-held cover feature"`.

## Gate

- Targeted tests, the module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: checked in Step 5.
- Live check (Step 6); the ticket goes to `verification`. A worker starts only after #3339's code merges.

## Self-review

- Spec coverage: the effect and duration (Task 2); Take Cover feature gate and standard-only level (Task 2); cover linking and removal (Task 2); Shield Block withheld (Task 2); policy and hash pin (Task 2); the six spec tests (Task 2); Task 1's reads.
- Found beyond the spec: #3339's code is unmerged so the ticket is `blocked`; the spec's "standard, not greater" needs `takeCoverLevel` to know the source is the barrier alone (a parameter or the flag), which is a change to #3339's leaf, not only a gate; a self-effect-creating modification may need a new spellshape kind.
- Left to code reads at implementation: Task 1's Shield cast path and spellshape fit.
- Types: `isBarrierShield`, `shouldModifyShield`, `applyBarrierShield`, `barrierShield`, `fromBarrierShield` named the same in every task.
