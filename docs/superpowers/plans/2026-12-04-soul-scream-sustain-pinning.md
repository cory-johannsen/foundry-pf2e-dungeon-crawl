# Soul Scream: A Sustain Does Not Escalate (Pinning Tests) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record the owner's rules-as-written ruling (a Sustain makes no save, so it is not a "further failed save" and does not escalate Soul Scream's Stupefied) with pinning tests and a code comment. No product behavior changes.

**Architecture:** `refreshSustainedTarget` (`scripts/dungeon-combat.mjs` ~21693) re-applies the target's own recorded degree with `refresh: true`; `applyNpcAbilityDegree` (~21217, branch at ~21226-21239) treats a condition already at least that value as "already at least that", so nothing escalates. Escalation (`escalatedDegree`/`escalate`) runs only for a fresh save outcome. The work is tests plus one comment.

**Tech Stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-soul-scream-sustain-escalation-design.md`

## Global Constraints

- No behavior change: the diff in `scripts/` is a comment only. If a pinning test fails against current code, STOP and report it on #1627 (the spec's investigation says current behavior matches); do not "fix" the code to make a test pass without the owner.
- Ruling text to quote in the comment: Soul Scream "can Sustain it for up to 6 rounds; each time it does, it repeats the effect without a new save" and "further failed saves ... increase the stupefied value by 1, to a maximum of Stupefied 4" (critical failure by 2). Comment cites #1627 and the ruling date 2026-12-04, and states that escalation comes only from a new save (a creature entering the emanation, or a fresh use).
- Pinning tests join `tests/dungeon-combat-sustained-save.test.mjs`, inside `describe("Soul Scream (#1102)")`, reusing its existing fixtures. The existing "Sustain repeats the effect ... keeps the escalated value" test (~line 248) already covers part; extend rather than duplicate (add the missing cases below as separate `it`s).
- Existing #1102 tests (including the `escalate` unit tests in `tests/sustained-effects.test.mjs`) still pass. Patch bump `module.json` above `origin/main`'s at merge time. Architecture impact: none. Deployment impact: none.

## Review Focus

- A Sustain never raises any target's Stupefied and performs no save roll (Task 1 test asserts the save roller is not called).
- A new failed save on an already-affected target still escalates after a Sustain has happened in between (Task 1 test), so the pin does not freeze real escalation.
- The 6th Sustain is the last: the 7th is not offered (existing test; keep it green).

---

### Task 1: Pinning tests and the ruling comment

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (comment above `refreshSustainedTarget`)
- Test: `tests/dungeon-combat-sustained-save.test.mjs`

**Interfaces:** none new.

- [ ] **Step 1: Write the tests** (they should pass immediately; they pin current behavior):
  - `Sustain leaves a target escalated to Stupefied 3 at 3`.
  - `Sustain leaves a critical-failure target (Stupefied 2) at 2`.
  - `Sustain renews a success target's 1-round Stupefied 1 without raising it` (value stays 1; its expiry is re-armed as the current test fixtures observe).
  - `Sustain performs no save` (the save-roll stub/spy is called zero times during `executeSustain`/the Sustain candidate path, and no target's value rises, over several consecutive Sustains up to the 6-round cap).
  - `a new failed save after a Sustain still escalates by 1, a critical failure by 2, capped at 4` (apply a fresh save outcome to an already-Stupefied-2 target after one Sustain).
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-sustained-save.test.mjs` — Expected: PASS. A failure means current behavior differs from the ruling: stop and report on #1627.
- [ ] **Step 3: Add the comment** above `refreshSustainedTarget` quoting the ruling text, the issue and the date, and noting the `refresh: true` "already at least that" mechanism is what keeps a Sustain from escalating.
- [ ] **Step 4: Run** `npx vitest run tests/dungeon-combat-sustained-save.test.mjs tests/sustained-effects.test.mjs tests/sustained-sustain.test.mjs` — Expected: PASS; then bump `module.json` (patch, after re-reading `origin/main`'s version).
- [ ] **Step 5: Commit** `git add scripts/dungeon-combat.mjs tests module.json && git commit -m "#1627: pin that a Sustain does not escalate Soul Scream"`

### Planner decisions (spec was silent)

- If a pinning test unexpectedly fails, the worker stops and reports rather than changing behavior.
- Nothing needs a live playtest (pure rules pin); the worker closes #1627 at merge, citing the ruling.
