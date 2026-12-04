# Player-Move Approach Reactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A player-driven token move that crosses into an NPC reactor's `proximityApproach` range fires that reaction through the existing counter-Strike executor.

**Architecture:** In `handleTokenMoveForReactions` (`scripts/dungeon-combat.mjs`, ~line 6303) add an approach pass after the existing `resolveStrikeReactions(..., { trigger: "move", path })` pass, reusing `collectProximityReactionOptions`, `resolveReactions` and `executeCounterStrikeReaction` exactly as `walkWithMoveReactions` (~line 9424) does. No new collector, no new imports.

**Tech Stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-03-player-move-approach-reactions-design.md`

## Global Constraints

- All existing gates stay: active GM only; `moveToken` method `dragging` or `keyboard`; no `displace`/`blink` waypoints; a started module combat; mover not defeated, not agent-controlled, and it is the mover's own turn.
- Resolution is after the fact (the Strike rolls at the mover wherever the token stands); a derived counter-Strike never disrupts or moves the token.
- The `path.length <= 2` early return (a Step) keeps guarding ONLY the old move-triggered Strikes; the approach pass runs for any move, including a single Step into range (spec step rule; flag it for owner review in the PR).
- Reactors that already fired in the move pass are excluded via `skipReactorIds`; a reactor whose reaction is used this round is excluded by the collector.
- No change to the AI path, `runProximityTurnReactions`, or module-made moves (displace, blink, resnap).
- Patch bump `module.json` above the highest on `origin/main`. Architecture and deployment impact: none.

## Review Focus

- Move pass disrupted the mover (Twisting Tail): approach pass is skipped, so a reactor is never resolved against a position the token was moved back from (Task 1 test).
- Mover defeated by the move pass: no approach pass, no throw (Task 1 test).
- Approach pass throwing (collector error): logged, does not break the move-pass disruption handling (wrap in the existing try/catch; Task 1 test).
- A reactor in range at the start of the move (index -1) never fires (Task 1 test).
- A reactor already used this round / already fired in the move pass fires nothing extra (Task 1 test).

---

### Task 1: Approach pass for player moves

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`handleTokenMoveForReactions`; update its doc comment's "A move of a single square is treated as a Step" sentence to say the approach pass still runs for a Step)
- Test: `tests/dungeon-combat-npc-reactions.test.mjs` (reuse `moveEvent`, `npc`, `pc`, `makeCombat`, `installFoundryStubs`, `reactionItem`, `strikeAction` from the #931 describe; for an approach reactor build its item the way `tests/dungeon-combat-npc-proximity-reactions.test.mjs` does for Telekinetic Defense / Biting Snakes)

**Interfaces:**
- Consumes: `collectProximityReactionOptions(combat, subject, { trigger: "proximityApproach", path, skipReactorIds }, gridSize, gridDistanceFt)`; `resolveReactions(combat, { trigger: "move", mover, options }, executor)`; `executeCounterStrikeReaction(combat, chosen, mover, decision)`; `resolveStrikeReactions` results carry `r.reactor.id` and `r.result?.disrupted`.
- Produces: no new exports.

- [ ] **Step 1: Write failing tests** in a new `describe("#1409 a player's own move provokes approach reactions")` in `tests/dungeon-combat-npc-reactions.test.mjs`, one approach-trigger reactor `npc(...)` with the proximity item, a `pc` mover on its turn:
  - `a drag from out of range into range fires the reaction once` (assert `combat.flags.reactionUsed` has the reactor id with the round, and the counter-Strike executor ran once);
  - `a drag that starts within range fires nothing`;
  - `a drag passing through range and leaving fires once, not twice`;
  - `a single Step into range fires` (one-square `moveEvent`);
  - `a reactor that already used its reaction this round is skipped`;
  - `a reactor that fired in the move pass is not fired again` (reactor with both Reactive Strike and the approach item; assert one reaction total);
  - `no fire off the mover's own turn, for an agent-controlled mover, on a displace waypoint, or for a non-active-GM client` (four assertions);
  - `a move pass that disrupts skips the approach pass` (Twisting Tail-style disruption, then no approach reaction).
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-reactions.test.mjs` — Expected: the new firing tests FAIL; the negative ones may already pass; existing tests pass.
- [ ] **Step 3: Implement** in `handleTokenMoveForReactions`: change `if (path.length <= 2) return;` into a flag (`const isStep = path.length <= 2;`); `const ran = isStep ? [] : await resolveStrikeReactions(...)`; keep the disruption lookup as is, but when a move-pass reaction disrupted or the mover is defeated skip the approach pass; otherwise run the approach pass: `skipReactorIds = new Set(ran.map((r) => r.reactor.id))`, options from `collectProximityReactionOptions` with `gridDistanceFt = scene.grid?.distance ?? 5`, then `resolveReactions(... (chosen, decision) => executeCounterStrikeReaction(combat, chosen, mover, decision))`. The approach pass must run before the function's existing early `return` on `!disrupting`, so restructure that early return into an `if (disrupting && !mover.isDefeated) { …existing disruption handling… }` block; the approach pass sits before it only in the non-disrupting case. Any throw from the approach pass is caught by the function's existing try/catch (logs, never rethrows).
- [ ] **Step 4: Run** `npx vitest run tests/dungeon-combat-npc-reactions.test.mjs tests/dungeon-combat-npc-proximity-reactions.test.mjs tests/npc-reaction-proximity.test.mjs` — Expected: PASS. Then `npm test` — Expected: PASS.
- [ ] **Step 5: Bump** `module.json` version (patch; re-fetch `origin/main` first).
- [ ] **Step 6: Commit** `git add scripts/dungeon-combat.mjs tests/dungeon-combat-npc-reactions.test.mjs module.json && git commit -m "#1409: player moves fire NPC approach-trigger reactions"`, open the PR, automerge. The fix needs a live playtest (drag a PC into a Telekinetic Defense or Biting Snakes reactor's range): merge with explicit `--subject/--body` (no closing keyword) and move #1409 to `verification`.

## Self-review notes

Spec coverage: collector reuse with shared `skipReactorIds` (Task 1 step 3), gates unchanged, after-the-fact resolution, Step rule, and every spec test bullet (drag in, start-in-range, Step, used/already-fired, off-turn/agent/displace/non-GM). The disrupted-move skip is a planner decision where the spec was silent: a token moved back by a disruption never reached the later squares.
