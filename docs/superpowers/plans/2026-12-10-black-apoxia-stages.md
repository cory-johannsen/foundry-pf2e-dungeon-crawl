# Black Apoxia Stages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Black Apoxia applies its stage conditions (Drained and Fatigued), locks the Fatigued against recovery while the disease lives, and kills the target at stage 4.

**Architecture:** In `data/npc-afflictions.json` Black Apoxia drops `manualStages`; stages 2 and 3 carry `lockedCondition: "fatigued"` and stage 4 carries `outcome: "death"`. `scripts/afflictions.mjs` validates both fields, writes `lockedCondition` into the marker's record on entering a stage, and runs the `death` outcome through an injected `deps.killTarget`. #1663's generalized lock (`isConditionLocked`) reads the record through the `affliction` flag.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-black-apoxia-stages-design.md` (#1666)

## Global Constraints

- Stages (text pinned by `reviewed.textHash`, unchanged): 1 carrier (1 day); 2 Drained 1 and Fatigued (1 day); 3 Drained 2 and Fatigued (1 day); 4 dead. Fortitude DC 24. "The target can't recover from the fatigued condition caused by black apoxia until the disease is cured."
- Entering a stage replaces the previous stage's recorded conditions (existing `clearAppliedConditions`). The "(apply by hand)" suffix disappears for this entry because `manualStages` is gone; the `manualStages` code path stays (it is covered by a synthetic table in tests).
- Stage 4: an NPC is defeated through the module's normal defeat path; a player character is marked dying and the GM is whispered; killing a player character stays the GM's call. An unknown `outcome` is rejected by the validator and ignored with a warning at runtime.
- Module stage changes run as the GM and are never blocked by the lock; curing deletes the marker, which ends the lock.
- Recorded limitation: Fatigued from another source is also locked while the disease lives.
- Foundry 14 only. Deployment impact: none. Architecture impact: none (edits to existing files); the last task still runs `update-architecture-docs` and commits only if it changes.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Dependencies and ordering

- Tasks 1 and 2 are independent of #1663 and may merge alone. **Task 3 needs #1663 Task 1** (`docs/superpowers/plans/2026-12-10-flash-web-sickened-lock.md`: `LOCK_MARKER_FLAGS`, `lockMarkerOf`, `isConditionLocked` in `scripts/unveil-secret.mjs`). If those are not on `origin/main` when the worker reaches Task 3, it stops, tells the dispatcher, and leaves Task 3 for a follow-up PR (Refs #1666, ticket stays open).

## Planner findings

- Black Apoxia is the **only** `manualStages` entry in the table, and four test files use it as that fixture: `tests/afflictions-logic.test.mjs:26` (asserts `manualStages`), `tests/afflictions-apply.test.mjs:145` (asserts nothing applied and "apply by hand"), `tests/afflictions-recurring.test.mjs:152`, and the real-table lists in `tests/afflictions-counteract-treat.test.mjs`. The first three move to a synthetic `manualStages` table built in the test; the code path keeps its coverage.
- **No audit fixture lists Black Apoxia** (`grep -l "Black Apoxia" tests/fixtures/*.json` finds nothing), so the spec's audit-fixture step has nothing to change; the worker confirms and says so on the PR.
- **Fatigued has no value**, so the lock only matters for deletion, which the #1663 handlers block for non-GM users only; `enterStage` and `endAffliction` run as the GM, so stage changes and the cure are never blocked.
- The marker's record is `flags.pf2e-dungeon-crawl.affliction`; #1663's `lockMarkerOf` reads `lockedCondition` from a flag object named in `LOCK_MARKER_FLAGS`, so Task 3 adds `"affliction"` to that list and `enterStage` sets or clears `record.lockedCondition`. A pending marker (stage 0) and a stage without a lock carry none.
- **Death path.** `applyDefeatIfReducedToZero(target)` (`dungeon-combat.mjs:12031`) returns early while HP is above 0 and for a character only raises Dying, so `killTarget` cannot just call it. The NPC branch sets HP to 0 then calls it (death reactions, corpse record, defeat sound all run); the character branch calls `actor.increaseCondition("dying")`.
- `afflictionDeps(combat)` (`dungeon-combat.mjs:25051`) is the one place deps are built; `killTarget` is added there.

## Review Focus

- Critical failure on the first save or repeated failures walking stage 1 to 4: Drained 1 and Fatigued, then Drained 2 and Fatigued (no duplicate Fatigued, Drained replaced), then death.
- A player character at stage 4: Dying 1 and a GM whisper; the module never deletes or defeats it outright. An NPC at stage 4 is defeated once (a second turn tick does nothing).
- Cure (counteract or a successful save down to 0): conditions and marker removed; the lock ends and Fatigued can then be removed.
- A non-GM user trying to remove Fatigued at stage 2 or 3: blocked (Task 3); the same user at stage 1 or with another affliction: not.
- The stage text hash and `reviewed` block untouched; the schema and the hand validator agree on `lockedCondition` and `outcome`.
- An entry with `outcome: "death"` on a stage that also lists conditions or damage: rejected (a death stage applies nothing else).

---

### Task 1: Data, schema and validation

**Files:**
- Modify: `data/npc-afflictions.json` (Black Apoxia: remove `manualStages`; stages 2 and 3 add `"lockedCondition": "fatigued"`; stage 4 adds `"outcome": "death"`), `data/schema/npc-afflictions.schema.json` (the stage definition), `scripts/afflictions.mjs` (`validateDefinition`, line 20)
- Test: `tests/afflictions-logic.test.mjs`, `tests/afflictions-apply.test.mjs`, `tests/afflictions-recurring.test.mjs`

**Interfaces:**
- Stage shape gains optional `lockedCondition: string` (a slug that must appear in that stage's own `conditions`) and `outcome: "death"` (only on a stage with empty `conditions` and no `damage`).

- [ ] **Step 1: Write failing tests:** the real table has Black Apoxia without `manualStages`, stages 2 and 3 with `lockedCondition: "fatigued"`, stage 4 with `outcome: "death"`; the hand validator and the JSON schema both reject a `lockedCondition` not among the stage's conditions, an `outcome` other than `"death"`, and a death stage with conditions; the `manualStages` tests use a synthetic table and still assert "apply by hand"; `tests/afflictions-logic.test.mjs:26` now asserts `manualStages` is not true.
- [ ] **Step 2: Run** `npx vitest run tests/afflictions-logic.test.mjs tests/afflictions-apply.test.mjs tests/afflictions-recurring.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the data, schema and validator changes.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/afflictions-counteract-treat.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1666: Black Apoxia stages in the table`.

### Task 2: Stage conditions apply and stage 4 kills

**Files:**
- Modify: `scripts/afflictions.mjs` (`enterStage`, line 220), `scripts/dungeon-combat.mjs` (`afflictionDeps`, line 25051)
- Test: `tests/afflictions-apply.test.mjs`, `tests/afflictions-death.test.mjs` (new)

**Interfaces:**
- Produces: in `enterStage`, after the marker is written and the stage text posted, `if (stageDef.outcome === "death") await runDeathOutcome(target, def, deps)`; `deps.killTarget(target): Promise<"defeated" | "dying" | null>` (injected). For `"dying"` (a player character) `enterStage` whispers `"<name> has died of <affliction>: Dying applied; the GM decides whether it stands"`; for `"defeated"` it posts nothing extra; a throw or an unknown `outcome` logs a `console.warn` and the stage still completes.
- `killTarget` in `afflictionDeps`: for `actor.type === "character"` call `actor.increaseCondition("dying")` and return `"dying"`; otherwise `actor.update({ "system.attributes.hp.value": 0 })`, then `applyDefeatIfReducedToZero(target)`, return `"defeated"`; a target already defeated returns `null`.

- [ ] **Step 1: Write failing tests:** with the real Black Apoxia entry, exposing a target at critical failure walks to stage 2 and applies Drained 1 and Fatigued; entering stage 3 removes stage 2's conditions and applies Drained 2 and Fatigued once; entering stage 4 calls `killTarget` once and posts the text; a character result whispers the GM; a defeated target is not killed twice; a throwing `killTarget` leaves the stage entered and warns; no `(apply by hand)` suffix in the posts.
- [ ] **Step 2: Run** `npx vitest run tests/afflictions-apply.test.mjs tests/afflictions-death.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `runDeathOutcome` and `killTarget`.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/afflictions-recurring.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1666: Black Apoxia stage conditions and death`.

### Task 3: The fatigue lock (needs #1663 Task 1)

**Files:**
- Modify: `scripts/afflictions.mjs` (`enterStage`, `endAffliction` unchanged), `scripts/unveil-secret.mjs` (`LOCK_MARKER_FLAGS`), `data/npc-afflictions.json` (no change beyond Task 1)
- Test: `tests/afflictions-lock.test.mjs` (new)

**Interfaces:**
- `enterStage` writes `record.lockedCondition = stageDef.lockedCondition` when set and deletes it otherwise, before `writeMarker`.
- `LOCK_MARKER_FLAGS` gains `"affliction"` (frozen list stays frozen).

- [ ] **Step 1: Write failing tests:** with a stage-2 marker, `isConditionLocked(actor, "fatigued")` is true and `handlePreDeleteItem` cancels a non-GM deletion of Fatigued and allows a GM's; stage 3 keeps the lock; stage 1, a pending marker and an unrelated affliction do not lock; after `endAffliction` (cure) the lock is gone; `enterStage` through its stages (as the GM) never fails because of the lock; Frightened and the Unveil Secret and Flash Web locks are unaffected.
- [ ] **Step 2: Run** `npx vitest run tests/afflictions-lock.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the record field and the flag-list entry. State the other-source Fatigued limitation in the PR body.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/unveil-secret*.test.mjs tests/afflictions-*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1666: Black Apoxia locks Fatigued while it lives`.

### Task 4: Release

**Files:**
- Modify: `module.json`

- [ ] **Step 1: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 2:** Run `update-architecture-docs` (expected: no change, commit only if it changes); fetch `origin/main`; bump `module.json` (patch); commit `#1666: Black Apoxia stages (vX.Y.Z)`.

### Gate

- `npx vitest run` green.
- Merge with `Refs #1666`, no closing keyword. Live check by the verifier: expose a character to Black Apoxia and step it to stage 2 (Drained 1 and Fatigued appear), confirm a player cannot remove Fatigued, step to stage 3 (Drained 2), then stage 4 (an NPC is defeated, a character goes Dying with a GM whisper); counteract it and confirm Fatigued can be removed.
