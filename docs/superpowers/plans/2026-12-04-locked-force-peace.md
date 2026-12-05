# Locked Peace Between Forces Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM can lock the peace between two non-party forces from the #1224 editor so no attack between them ever makes them hostile, and unlocking restores normal behavior (stored grudges come back).

**Architecture:** Each locked pair is stored symmetrically as `peaceWith: [forceId]` on both entries of the combat's `forces` table (mirrors `hostileTo`; no reserved top-level key that could collide with a force id). A pure `isPeaceLocked(forces, a, b)` is consulted by `areHostileForces`, `areHostile` (so existing grudges are ignored) and `recordAttack` (nothing recorded, any retaliation mode). The editor gets a per-pair Lock peace checkbox written through the existing `applyHostilityEdit`.

**Tech Stack:** Node ESM, vitest, Foundry v14.

**Spec:** `docs/superpowers/specs/2026-12-03-locked-force-peace-design.md`

## Global Constraints

- Lock is per unordered pair of non-party force ids; stored as `peaceWith` arrays on BOTH table entries; readers accept either side alone (tolerant) so a half-written pair still locks.
- A lock is inert (no effect, shown disabled) when either force is `hostility: "all"`, is allied (`allied === true`, #1443), is `party`, is missing from the table, or the ids are equal. The stored `peaceWith` is kept so it re-activates when the blocker clears.
- Locked pairs record nothing in `recordAttack` for force-wide edges AND #1225 grudges, both directions, all three retaliation modes. Existing grudges are never deleted; `areHostile` just ignores them while locked.
- Unlocked pairs behave exactly as before. Existing #1083, #1224, #1225, #1443 tests still pass.
- No build-time lock UI (non-goal); no "attack ignored" notification (non-goal).
- Localized strings go in `lang/en.json` beside `PF2EDC.Dungeon.Combat.ForceHostility.*`.
- Patch bump `module.json` above the highest on `origin/main` at merge time. Architecture impact: none (no new file or import edge). Deployment impact: none (`scripts/` and `lang/` only; no `tools/agent-service/`).

## Review Focus

- Grudge exists, then pair is locked: `areHostile` false; unlock: true again (Task 1 test).
- Locking a pair that is currently hostile is refused, not silently applied (Task 2 test).
- Ticking a pair hostile while it is locked is refused and reported (Task 2 test).
- Force later switched to "all" or allied: lock goes inert but `peaceWith` survives and re-activates (Tasks 1, 2 tests).
- Removed force id left in another entry's `peaceWith` is dropped on edit and never throws in readers (Tasks 1, 2 tests).

---

### Task 1: Pure lock reader and its consumers

**Files:**
- Modify: `scripts/force-hostility.mjs` (`areHostileForces`, `areHostile`, `recordAttack`)
- Test: `tests/force-hostility.test.mjs`

**Interfaces:**
- Produces: `export function isPeaceLocked(forces, a, b): boolean` — true iff `a !== b`, both non-party, both live table entries, neither `hostility === "all"`, neither `allied === true`, and `forces[a].peaceWith` includes `b` OR `forces[b].peaceWith` includes `a` (non-array `peaceWith` = empty). Never throws on a null/malformed table.

- [x] **Step 1: Write failing tests** in `tests/force-hostility.test.mjs`:
  - `isPeaceLocked` true from either side alone; false for same id, `party`, unknown id, null table, malformed `peaceWith` (string/object); false when either force is `all`; false when either is `allied`; true again once the blocker is removed (same table otherwise).
  - `areHostileForces` false for a locked pair even with `hostileTo` edges present; true for an unlocked pair with the same edges.
  - `areHostile(combat, a, b)` with a `grudges` flag pairing the two creatures: false while locked, true after the lock is removed (grudge still in the flag).
  - `recordAttack` on a locked pair, for each of `force`, `attackerOnly`, `victimOnly` victim retaliation modes, both attacker/victim directions: `combat.setFlag` never called. An unlocked pair in the same fixture still records (regression).
- [x] **Step 2: Run** `npx vitest run tests/force-hostility.test.mjs` — Expected: FAIL (`isPeaceLocked` not exported).
- [x] **Step 3: Implement** `isPeaceLocked` in `scripts/force-hostility.mjs`. In `areHostileForces`, after the `party` check and the `!forces` check, `if (isPeaceLocked(forces, fa, fb)) return false`. In `areHostile`, compute force ids once and return false when `isPeaceLocked(readForces(combat), fa, fb)` before the grudge test. In `recordAttack`, right after `victimForce` is computed, `if (isPeaceLocked(forces, attackerForce, victimForce)) return;` (before the mode branch, so it covers every mode).
- [x] **Step 4: Run** the same command — Expected: PASS; then `npx vitest run tests/force-hostility*.test.mjs tests/dungeon-combat-forces.test.mjs` — Expected: PASS.
- [x] **Step 5: Commit** `git add scripts/force-hostility.mjs tests/force-hostility.test.mjs && git commit -m "#1444: locked force peace in areHostile and recordAttack"`

### Task 2: Edit helper and change descriptions

**Files:**
- Modify: `scripts/force-hostility.mjs` (`applyHostilityEdit`, `describeHostilityChanges`)
- Test: `tests/force-hostility.test.mjs`

**Interfaces:**
- Consumes: `isPeaceLocked` (Task 1).
- Produces: `applyHostilityEdit(forces, { modes, pairs, locks })` where `locks` is `[{ a, b, locked: boolean }]`. Processing order inside the helper: modes, then lock REMOVALS, then pair edits, then lock ADDITIONS. Change records added: `{ kind: "lock", a, b, locked }` for each applied change, `{ kind: "lockRefused", a, b }` for a lock addition skipped (pair hostile after pair edits, or either force `all`/allied) and `{ kind: "peaceLocked", a, b }` for a `hostile: true` pair edit skipped because the pair is still locked after removals. A repeat of the current state is a no-op with no change record. The final normalization loop also dedupes `peaceWith` and drops self, `party`, and ids not in the table; an emptied `peaceWith` is deleted so lock then unlock deep-equals the original table. `describeHostilityChanges` labels: `peaceLocked: "peace locked"`, `peaceUnlocked: "peace unlocked"`, plus refused ones listed under the existing `skipped` label.

- [ ] **Step 1: Write failing tests**: lock then unlock round-trips deep-equal to the original table; lock writes `peaceWith` on both entries and preserves `retaliation`/`hostileTo`/`allied`; locking a pair that is hostile (existing edge) yields `lockRefused` and no `peaceWith`; same edit that sets `hostile:false` and `locked:true` for one pair applies both; `hostile:true` on a locked pair yields `peaceLocked`, table unchanged; one edit with `locked:false` plus `hostile:true` for the same pair applies both; lock on an `all` or allied force yields `lockRefused`; stale id in `peaceWith` of a surviving entry is removed after any edit; input table is never mutated; `describeHostilityChanges` renders lock/unlock/refused text.
- [ ] **Step 2: Run** `npx vitest run tests/force-hostility.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** in `applyHostilityEdit` following the order above (reuse the existing `live`, `edges` helpers and `isPairLocked`; "refused when allied" uses `next[id].allied === true`). Extend the existing normalization loop for `peaceWith`. Add the new change kinds to `describeHostilityChanges` and `DEFAULT_CHANGE_LABELS`.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts/force-hostility.mjs tests/force-hostility.test.mjs && git commit -m "#1444: lock/unlock peace in the hostility edit helper"`

### Task 3: Editor control and wiring

**Files:**
- Modify: `scripts/force-hostility-dialog.mjs` (`hostilityFormHtml`, `readHostilityForm`, `applyFormLocks`, `currentLabels`, the labels passed to `describeHostilityChanges` near line 279)
- Modify: `lang/en.json`
- Test: `tests/force-hostility-dialog.test.mjs`

**Interfaces:**
- Consumes: `isPeaceLocked`, `applyHostilityEdit` `locks` (Tasks 1, 2).
- Produces: in each matrix cell for a pair, a second checkbox `<input type="checkbox" data-lock-a data-lock-b data-initial>` (attribute names follow the existing `data-a`/`data-b` pattern) with a short label; `readHostilityForm` returns `{ modes, pairs, locks? }` with `locks` present only when something changed; the existing apply path already forwards `edit` to `applyHostilityEdit`, so no apply-path change beyond labels.
- Lang keys: `ForceHostility.LockPeace` ("Lock peace"), `LockPeaceNote` ("Attacks between these forces won't make them hostile."), `LockPeaceAllNote` ("A force hostile to everyone cannot be locked."), `LockPeaceAlliedNote` ("An allied force cannot be locked."), `LockPeaceHostileNote` ("Only a pair at peace can be locked."), `PeaceLocked` ("peace locked"), `PeaceUnlocked` ("peace unlocked").

- [ ] **Step 1: Write failing tests** in `tests/force-hostility-dialog.test.mjs`: form HTML for a pair at peace has an enabled, unchecked lock box carrying `LockPeaceNote` as title; a locked pair renders it checked and the hostile box for that pair disabled; a hostile pair renders the lock box disabled with the hostile-note title; pair with an `all` force renders it disabled with the all-note; allied likewise; `readHostilityForm` emits `locks` only for a changed lock box and omits the key otherwise (existing shape tests unchanged); `applyFormLocks` disables the lock box when the hostile box is ticked and disables the hostile box when the lock box is ticked; `applyHostilityEditToCombat` with a lock edit writes the `forces` flag containing `peaceWith` on both entries and the whisper contains "peace locked".
- [ ] **Step 2: Run** `npx vitest run tests/force-hostility-dialog.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the markup, form reader, live-disable logic and labels; add the lang keys. The lock box is initially checked from `isPeaceLocked(forces, a, b)` ignoring inert blockers' effect only for disabling (a stored-but-inert lock shows checked and disabled).
- [ ] **Step 4: Run** `npx vitest run tests/force-hostility-dialog.test.mjs tests/force-hostility.test.mjs` — Expected: PASS; then `npx vitest run` for the full suite — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts/force-hostility-dialog.mjs lang/en.json tests/force-hostility-dialog.test.mjs && git commit -m "#1444: Lock peace checkbox in the force hostility editor"`

### Planner decisions (spec was silent)

- Storage is per-entry `peaceWith` (not a top-level `peace` key) so force ids can never collide with it and existing `Object.keys(forces)` loops stay valid.
- "readForces normalizes it" is satisfied by tolerant reading in `isPeaceLocked` plus normalization on edit; `readForces` keeps returning the live table.
- Locks cannot be added to a hostile pair, and a locked pair cannot be ticked hostile in the same step (unlock first); the spec only says the control shows for a pair "currently at peace".
- No live playtest is required for the pure logic; the worker still sends the ticket to `verification` because the editor control needs a live look.
