# Dance of Death: the Prelude Latch Resets After an Hour of Quiet Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Dance of Death's Prelude latches (one Prelude per creature token per hazard actor, ever, today) clear after the orchestra has been quiet for 3600 world seconds, applied lazily on the next approach, so the hazard can run again after its hour of retuning; inside a run a re-approach never preludes twice.

**Architecture:** A new tiny leaf `scripts/hazard-activity.mjs` owns the module flag `hazardActiveAt` (the world time of the orchestra's last activity) with `stampActivity`, `quietLongEnough` and `clearApproachLatches`; `scripts/hazard-reaction-runtime.mjs` stamps when the Prelude fires and, before the latch check in `handleHazardApproach`, applies the lazy reset; `scripts/hazard-turn.mjs` stamps on a routine turn with one call line. No timer, nothing in `dungeon-combat.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-dance-of-death-latch-reset-design.md` (Refs #3683, #3450, #3682).

**Depends on:** nothing unmerged. Shared seam: the #3682 plan edits `handleHazardApproach` (an immunity branch after the Deafened one) and `runSaveStep`; later merges rebase.

## Global Constraints

- **Pack Reset text (pf2e 8.7.2, Dance Of Death):** "The eerie orchestra spends an hour retuning its phantasmal instruments, after which it is ready to begin its routine again." The hour is `QUIET_SECONDS = 3600`.
- **The stamp:** hazard-actor flag `pf2e-dungeon-crawl.hazardActiveAt` = `game.time.worldTime` (a number), written by `firePrelude` (when it fires) and by `hazardTurn` each time a routine turn runs (`{ ran: true }` branch) for a hazard that has an `approachesWithin` reaction entry; a failed write is a console warning, never a throw.
- **Lazy reset:** in `handleHazardApproach`, per entry with `trigger.kind === "approachesWithin"` and before the `latched(...)` call, `resetIfQuiet(hazardActor, entry, now)`: when `now - hazardActiveAt >= 3600` it clears every `<entry.key>|approach|*` key and `<entry.key>|initiative` from the `hazardReactionLatch` flag (one `setFlag` with the other keys kept); a missing `hazardActiveAt` with existing approach latches (an old world) counts as ready and clears them once, then stamps; an unreadable clock clears nothing.
- **Within the run:** inside 3600 s of activity a re-approach does nothing (no second Prelude, dancing or not); a creature never preluded in this run still gets its Prelude. The alternative (a reaction once per round) is the road not taken; no code for it.
- **Left as is:** `clearHazardDancers` on disable or destroy; combat end clears nothing; other hazards' latches (Steam Jet per round, the others single-use) are untouched; the `...|<tokenId>` keys of non-approach triggers are untouched.
- `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| latch flag | hazard actor flag `hazardReactionLatch`: an object `{ "<entry.key>|approach|<tokenId>": true, "<entry.key>|initiative": true, ... }` | n/a | hazard-reaction-runtime.mjs:106 |
| stamp | hazard actor flag `hazardActiveAt` a number (world seconds) | n/a | new |
| clock | `game.time.worldTime` a number | n/a | frequency-refill.mjs precedent |
| hazard actor | the token's own (synthetic, unlinked) actor, `setFlag`/`getFlag` | n/a | hazard-reaction-runtime.mjs:513 |

## Review Focus

- Approach, Prelude, leave, re-enter 10 minutes later: no second Prelude.
- The same creature after 3600 s of quiet is preluded again; at 3599 s it is not.
- An old world's latch with no `hazardActiveAt` is cleared on the next approach (not stuck forever) and then stamped.
- A haunt that took a routine turn 30 minutes ago keeps its latches; one whose last turn was 61 minutes ago resets.
- A creature already dancing is not preluded twice; the `initiative` latch resets with the approach latches so the haunt can join a later combat.
- Other keys in the latch flag (other entries, other hazards) are preserved exactly; a throwing flag write never stops the approach handler.

## File Structure

- Create `scripts/hazard-activity.mjs`, `tests/hazard-activity.test.mjs`.
- Modify `scripts/hazard-reaction-runtime.mjs`, `scripts/hazard-turn.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS; extend `tests/hazard-reactions.test.mjs`.

---

### Task 1: The leaf

**Files:** Create `scripts/hazard-activity.mjs`, `tests/hazard-activity.test.mjs`.

**Interfaces:**
- Produces: `ACTIVE_FLAG = "hazardActiveAt"`, `QUIET_SECONDS = 3600`; `stampActivity(actor, now): Promise<boolean>`; `readActivity(actor): number | null`; `quietLongEnough(stamp, now): boolean` (`stamp` null: true; a non-finite `now`: false); `clearApproachLatches(latch, entryKey): object` (a new object without the `<entryKey>|approach|*` and `<entryKey>|initiative` keys, others kept); `resetIfQuiet(actor, entryKey, now, { latchFlag }): Promise<boolean>` (true when it cleared).

- [ ] **Step 1: Write the failing tests** (a hazard actor stub with `getFlag`/`setFlag` in the live shape, world time a plain number, a latch as stored today): `quietLongEnough` at 3599 false and 3600 true, a missing stamp true, a non-finite clock false; `clearApproachLatches` removes the approach and initiative keys of that entry only and keeps a Steam Jet key and another entry's keys; `resetIfQuiet` clears and returns true after 3600 s, returns false at 600 s, clears an old latch with no stamp then stamps, clears nothing with no latch and no stamp (just stamps nothing), and a throwing `setFlag` returns false without throwing.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-activity.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (no imports from the combat core; flag reads via `getFlag` with the plain `flags` fallback as `readHazardFlag` does).
- [ ] **Step 4: Run to verify pass:** the same file. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3683): a hazard activity stamp and the quiet-hour latch reset"`.

### Task 2: Wire the Prelude and the routine turn

**Files:** Modify `scripts/hazard-reaction-runtime.mjs`, `scripts/hazard-turn.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`; Test `tests/hazard-reactions.test.mjs`, `tests/hazard-activity.test.mjs`.

- [ ] **Step 1: Write the failing tests** (the real Dance Of Death hazard items from the pack, an NPC mover and a PC mover): approach, Prelude fires and stamps; re-approach 10 minutes later does nothing; the same creature after 3600 s is preluded again and the haunt's `initiative` latch is clear; a routine turn (`hazardTurn` with a reviewed routine, `{ ran: true }`) stamps, so 30 minutes after it the approach latches hold and 61 minutes after they reset; a hazard with no approach reaction is never stamped; an old-world latch with no stamp resets once; the Deafened and immune branches still run first (no stamp from them).
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/hazard-reactions.test.mjs tests/hazard-activity.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** in `handleHazardApproach`, `await resetIfQuiet(hazardActor, entry.key, now)` for each approach entry before its `latched` call (the clock from `deps.worldTime?.() ?? game.time.worldTime`); `stampActivity` at the start of `firePrelude`'s success path; in `hazardTurn`'s ran branch, one line stamping when the actor has an `approachesWithin` entry (`hazardReactionsFor`, the existing entries reader); imports only.
- [ ] **Step 4: Run to verify pass:** the two files, `tests/hazard-forced-actions.test.mjs`, `tests/hazard-turn*.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `hazard-activity.mjs` imported by `hazard-reaction-runtime.mjs` and `hazard-turn.mjs`; the #3450 paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Dance Of Death preludes a scratch creature once; advance the world clock 61 minutes (the ops-verifier's own scratch write) and approach again: preluded again; re-approach 10 minutes after that does nothing.
- [ ] **Step 7: Commit** `git commit -m "feat(#3683): the Dance of Death Prelude resets after an hour of quiet"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the stamp leaf, written by the Prelude and each routine turn (Tasks 1-2); the lazy reset before the latch check clearing approach and initiative keys (Tasks 1-2); no second Prelude within a run (Global Constraints, tests); the old-world case (Task 1); disable and destroy unchanged; the five spec tests (Tasks 1-2).
- Found beyond the spec: the `initiative` latch shares the reset; the stamp is written only for hazards with an approach reaction so other hazards pay no flag write; #3682 edits the same handler.
- Left to code reads at implementation: the cheapest "has an approach entry" read in `hazardTurn`, and the clock source in the handler (`deps.worldTime` seam name).
- Types: `ACTIVE_FLAG`, `QUIET_SECONDS`, `stampActivity`, `readActivity`, `quietLongEnough`, `clearApproachLatches`, `resetIfQuiet` are named the same in every task.
