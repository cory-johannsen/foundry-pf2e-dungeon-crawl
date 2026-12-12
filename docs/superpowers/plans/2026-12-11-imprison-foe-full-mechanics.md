# Imprison Foe Full Mechanics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Imprison Foe follows its text: any damaging action counts as the last action, an imprisoned creature's turns are skipped with the end-of-turn Will save run for it, and it returns to its space (or the nearest free one).

**Architecture:** Three small changes to #1118's pieces. The requirement reads #1688's event log (a new predicate in `feat-action-sequences.mjs`). The removed-from-play marker flag gains `dc`, `imprisonerId`, `space`, and a pure module decides each turn's save outcome. A turn-start step in the `updateCombat` hook runs the save, applies the outcome and advances the turn. `restoreFromPlay` returns the token to its space or the nearest free one.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-imprison-foe-full-mechanics-design.md` (#1855; follow-up from #1118)

## Global Constraints

- Text (pf2e 8.7.2 `imprison-foe`, 1 action, mythic, teleportation): "Your last action dealt damage to a creature." / "Spend 1 Mythic Point to force a creature that you dealt damage to with your last action to attempt a ... saving throw against your class DC or spell DC, whichever is higher." / "At the end of each of its turns, it can attempt a new Will save to reduce the remaining duration it is imprisoned by 1 round or end it entirely on a critical success." / "the target returns to the space it occupied when it was imprisoned, or to the nearest space if the original is now filled." The worker adds the end-of-turn and return sentences to `verifiedText` verbatim after reading the real item (links rendered as labels, whitespace collapsed).
- Degrees and spend are unchanged: Mythic Point spend and refund, the 24 h immunity whatever the result, critical success unaffected, success Stunned 2, failure and critical failure imprison for 60 s.
- Turn save: Will, DC = the DC stored on the marker (the higher of class and spell DC at use), through the module's save executor (`rollSaveWithReactions`). Success: remaining duration minus 6 s, marker deleted at 0 or less. Critical success: marker deleted. Failure and critical failure: no change. One chat card per skipped turn. The GM can delete the marker any time.
- `lastActionDealtDamage` fails closed: a missing log, an empty log or an unreadable event is false. Target must be in the last event's `damagedIds`.
- Critical-failure stun is a deliberate no-op (the GM note says so).
- A time-limited marker still ends by duration through the existing path; restoration is idempotent.
- Foundry 14 only. Deployment impact: `scripts/` only, world reload on the GM client after the update, no restart. Architecture impact: none (edits to existing files). Runtime change: the worker bumps `module.json` (fetch first, never reuse a number, update `download` URL).

## Review Focus

- A spell or ability that damaged the target counts; a Strike that missed, a heal and a non-damaging cast do not (Task 1).
- A save success with 60 s left leaves 54 s; with 6 s or less left it ends the marker (Task 2).
- The skipped turn must advance exactly once: no double `nextTurn` when the hook fires twice, and a PC and an NPC target behave the same (Task 2).
- The original space is occupied when the marker ends: nearest free space by footprint, not overlapping (Task 3). A deleted marker mid-combat and combat end both restore.
- A marker made before this change (flag without `dc`) must not crash: its turns are skipped without a save and the GM note says the save is unavailable (Task 2).

## Planner findings

- **Where the pieces live.** The requirement is `lastActionDealtDamage` in `lastActionSatisfies` (`npc-strike-shapes.mjs:248`), fed `lastAction` (a Strike-only record) by `sequenceRequirementsHold` (`feat-action-sequences.mjs:333`), called from `executeSequenceFeat` (`dungeon-combat.mjs:~27620`). The event log (`creature-events.mjs`: `getCreatureLog`, `.current.at(-1)`; event `damagedIds` is filled for Strikes, casts and abilities by `buildEvent`) already records any action, so the sequence requirement gains a `lastEvent` input and `lastActionDealtDamage` reads it there; `npc-strike-shapes.mjs`'s strike-based predicate stays for its other users (`lastActionWasStrike` is unchanged).
- **The marker.** `sequenceApproximateDeps.createMarker` (`dungeon-combat.mjs:27554`) writes the flag `{ restoreHidden, tokenUuid }`; `applyApproximate` passes `{ target, source, durationSeconds, restoreHidden, label }`. Extend the call with `extras` (`dc`, `imprisonerId`, `space {x, y}`), set from the entry's `removeFromPlay.save` marker. The DC reaches the approximate step through the `runSequence` context (`resolveFeatDC` result); the worker threads it as `ctx.dc`.
- **The turn skip.** The `updateCombat` hook in `module.mjs:1277` runs turn-start steps (Self-Destruct, Reawaken, sustained) before `autoPlayCombatantTurnIfDue`. Add `runImprisonedTurnStart(combat)` there: if the current combatant's actor has a removed-from-play marker with `dc`, run the save, post the card, apply the outcome, `combat.nextTurn()`. Active GM client only; guard against a re-fire for the same turn with a flag `{ round, turn }` on the combatant.
- **The save.** `rollSaveWithReactions(combat, caster, target, "will", dc, options)` (`dungeon-combat.mjs:13420`) returns the outcome string; the imprisoner combatant is the caster (fall back to the target when it is gone).
- **The return.** The token is hidden, never moved, so "its space" is the token's own position; store it anyway (`space`) in case something moved it. `restoreFromPlay` (`feat-action-sequences.mjs:559`) un-hides; add a `deps.placeFree(token, space)` that moves it to the nearest free cell by footprint when another token overlaps (build on `otherCombatantFootprints` and the ring search `freeCellsNear` pattern; the worker picks the existing exported helper, or exports one, without copying).
- **Audit.** `tests/fixtures/feat-action-override-audit.json` and `tests/fixtures/archetype-mythic-audit.json` pin the entry; regenerate with their update env vars after the `verifiedText` and params change.

---

### Task 1: The event-log requirement and the marker data

**Files:**
- Modify: `scripts/feat-action-sequences.mjs` (`sequenceRequirementsHold` takes `lastEvent`; `lastActionDealtDamage` reads it; `applyApproximate` forwards `extras` to `createMarker`), `scripts/feat-action-overrides.mjs` (params: `removeFromPlay.save: { dc: "stored", turnSave: "will" }`, new `verifiedText` lines, comments), `scripts/dungeon-combat.mjs` (`executeSequenceFeat` passes `lastEvent`; `createMarker` stores `dc`, `imprisonerId`, `space`)
- Test: `tests/feat-action-sequence-approximate.test.mjs`, `tests/feat-action-overrides.test.mjs` (extend), `tests/dungeon-combat-targeted-feat-sequence.test.mjs` (extend)

**Interfaces:**
- Produces: `sequenceRequirementsHold({ requires, lastAction, lastEvent, target, weaponMatches })` where `lastActionDealtDamage` with `target: "same"` is true iff `lastEvent.damagedIds` includes `target.id`; the marker flag shape `{ restoreHidden, tokenUuid, dc, imprisonerId, space: { x, y } }`.

- [x] **Step 1: Write failing tests:** a cast event with `damagedIds [target]` holds; an event that damaged someone else, a non-damaging event (empty `damagedIds`), an undefined/empty log and a malformed event do not (fail closed); the existing Strike cases still hold through the same requirement; the marker created for a failed Imprison Foe save carries `dc`, `imprisonerId` and the token's `space`; the entry's `verifiedText` includes the new sentences and a changed text disables the entry.
- [x] **Step 2: Run** `npx vitest run tests/feat-action-sequence-approximate.test.mjs tests/feat-action-overrides.test.mjs tests/dungeon-combat-targeted-feat-sequence.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** as listed.
- [x] **Step 4: Run** the same command plus `npx vitest run tests/archetype-mythic-audit.test.mjs`. Expected: PASS after the audit fixtures are regenerated (`UPDATE_*` env vars named in those tests).
- [x] **Step 5: Commit** `#1855: Imprison Foe reads the event log and stores its save`.

### Task 2: The skipped turn and the end-of-turn save

**Files:**
- Create: `scripts/imprison-turn.mjs` (pure)
- Modify: `scripts/dungeon-combat.mjs` (`runImprisonedTurnStart`, exported), `scripts/module.mjs` (call it in the `updateCombat` turn-start list before auto-play)
- Test: `tests/imprison-turn.test.mjs` (new), `tests/dungeon-combat-imprison-turn.test.mjs` (new)

**Interfaces:**
- Produces: `imprisonTurnOutcome(outcome: string, remainingSeconds: number): { action: "none" | "shorten" | "end", remainingSeconds: number }` (criticalSuccess: end; success: shorten by 6, end when <= 0; failure and criticalFailure: none); `runImprisonedTurnStart(combat): Promise<boolean>` true when it skipped a turn.

- [x] **Step 1: Write failing tests:** `imprisonTurnOutcome` for all four degrees and the 60/6/3 s boundaries; with fake combat: an imprisoned NPC and an imprisoned PC combatant both get one Will save at the marker's DC, one chat card, and the turn advances once; success lowers the marker duration by 6 s; critical success deletes the marker (token un-hidden by Task 3's path); failure leaves it; a second `updateCombat` for the same turn does nothing; a marker without `dc` skips the turn with a GM note and no save; a non-imprisoned combatant is untouched; a defeated imprisoned combatant is not rolled for.
- [x] **Step 2: Run** `npx vitest run tests/imprison-turn.test.mjs tests/dungeon-combat-imprison-turn.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the pure outcome function and the hook step (find the marker by `REMOVED_FROM_PLAY_FLAG` with `dc`, roll through `rollSaveWithReactions`, update the effect's remaining duration or delete it, post the card, `combat.nextTurn()`).
- [x] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-auto-play*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1855: skip an imprisoned creature's turn and roll its save`.

### Task 3: The return and release

**Files:**
- Modify: `scripts/feat-action-sequences.mjs` (`restoreFromPlay` calls `deps.placeFree` when the flag has `space` and the space is occupied), `scripts/dungeon-combat.mjs` (`removedFromPlayDeps.placeFree`), `module.json`
- Test: `tests/feat-action-sequence-approximate.test.mjs` (extend), `tests/dungeon-combat-imprison-return.test.mjs` (new)

**Interfaces:**
- Produces: `deps.placeFree(token, space): Promise<{ moved: boolean, note?: string }>`; with no recorded `space` the token returns in place and `restoreFromPlay` whispers a GM note.

- [ ] **Step 1: Write failing tests:** a free original space: token un-hidden in place; occupied by another token: moved to the nearest free cell by footprint (a 2x2 target gets a 2x2 gap); no recorded space: returns in place with a note; a manual marker delete, duration expiry and combat end all restore once (idempotent); a token already hidden before imprisonment stays hidden (existing rule).
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-imprison-return.test.mjs tests/feat-action-sequence-approximate.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `placeFree` and the `restoreFromPlay` hook-up.
- [ ] **Step 4: Run** `npx vitest run`. Fix only failures this change causes. Expected: PASS.
- [ ] **Step 5:** Fetch `origin/main`; bump `module.json` (patch, `download` URL); commit `#1855: Imprison Foe full mechanics (vX.Y.Z)`; merge with `Refs #1855`, no closing keyword.

### Gate

- `npx vitest run` green. World reload on the GM client after the update; no restart.
- Live check by the verifier: imprison a creature after a damaging spell; its next turn is skipped with a Will-save card; a success shortens the marker by one round; deleting the marker returns the token, to the nearest free space if another creature moved in.
