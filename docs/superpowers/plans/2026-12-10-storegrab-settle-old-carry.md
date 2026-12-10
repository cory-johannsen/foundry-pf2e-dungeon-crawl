# storeGrab Settles the Old Carry Block Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a grabber re-grabs a different creature while carrying the first, settle the old carry block (restore the old captive's elevation, remove the module-applied Encumbered) instead of dropping it.

**Architecture:** One edit in `storeGrab` (`scripts/dungeon-strike-riders.mjs`, near line 358): before the new record is written, `await settleCarry(combat, grabber.id, previous)` when `previous` exists for a different `targetId` and has a `carry` block. `settleCarry` already isolates each step and is what `clearGrab` calls. No new file.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-storegrab-settle-old-carry-design.md` (#1907; builds on #1385)

## Global Constraints

- Settle only when the previous record's `targetId` differs from the new target's and the previous record has a `carry` block. The same-target `keepsCarry` path and a record without a carry block are unchanged.
- Settling runs before the flag write and uses `restoreCaptive: true` (the old captive is still in the fight). A failing step logs through `settleCarry`'s own isolation and never blocks the new record.
- The old captive's orphaned Grabbed condition is out of scope (#1917).
- `settleCarry` stays module-private: the edit is inside the same file.
- Foundry 14 only. Deployment impact: none. Architecture impact: none.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Review Focus

- The same creature re-grabbed: carry block kept, nothing settled.
- Settling throws or the elevation update rejects: the new record is still stored.
- Encumbered the actor had on its own (not module-applied, `encumberedApplied` false) is never removed.
- A previous record with no `carry` block: no settle call, no extra write.
- Only the old captive's elevation is touched, never the new target's.

---

### Task 1: Settle the old carry in `storeGrab`

**Files:**
- Modify: `scripts/dungeon-strike-riders.mjs` (`storeGrab`)
- Test: `tests/dungeon-strike-riders-carry.test.mjs` (add)

**Interfaces:**
- Consumes: `settleCarry(combat, grabberId, record, { restoreCaptive })` (same file).

- [ ] **Step 1: Write failing tests** (reuse that file's combat and combatant fakes): a carrier carrying A with `carry: { restoreElevation: 10, encumberedApplied: true }` re-grabs B, so A's token is updated to elevation 10, `decreaseCondition("encumbered", { forceRemove: true })` is called on the carrier, and B's stored record has no `carry`; a re-grab of A keeps the carry block and calls neither; a previous record without `carry` makes no token or condition calls; an `encumberedApplied: false` carry leaves Encumbered alone; a rejecting `token.update` still stores B's record and logs.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-strike-riders-carry.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the settle call in `storeGrab` after `keepsCarry` is computed and before `combat.setFlag`.
- [ ] **Step 4: Run to verify pass:** same command plus `npx vitest run tests/dungeon-strike-riders*.test.mjs tests/npc-carry-move.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/dungeon-strike-riders.mjs tests/dungeon-strike-riders-carry.test.mjs
git commit -m "fix: settle the old carry block when a grabber re-grabs a different creature (Refs #1907)"
```

### Task 2: Full suite, version bump, PR

- [ ] **Step 1:** `npx vitest run` Expected: PASS.
- [ ] **Step 2:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 3: PR.** Body says "Refs #1907" (no closing keyword). Covered by unit tests; a live check is not required, so the worker closes the issue after merge with the PR merged by an explicit `--subject/--body` and then `gh issue close 1907` with a comment naming the PR, and removes `in progress` and `claimed`.
```bash
git add module.json
git commit -m "chore: bump module version for #1907"
```
