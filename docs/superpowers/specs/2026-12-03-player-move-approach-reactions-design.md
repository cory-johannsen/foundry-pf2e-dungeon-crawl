# Player Token Moves Fire NPC Approach-Trigger Reactions

**Issue:** #1409 — player token moves don't fire NPC approach-trigger reactions. Follow-up to #1344 (PR #1407).

**Builds on:** #1344 (`collectProximityReactionOptions`, `approachTriggerIndex`, the `proximityApproach` trigger, `executeCounterStrikeReaction`), #931 (`handleTokenMoveForReactions`, the human-driven move-reaction path).

**Status:** Approved by the owner on 2026-12-03 (small change; short design).

## Summary

An NPC reaction whose trigger reads "a creature approaches within N feet" (Telekinetic Defense, Biting Snakes) fires when an AI-driven move enters range, because `walkWithMoveReactions` collects `proximityApproach` options. A player dragging or keyboard-moving a token goes through `handleTokenMoveForReactions`, which only resolves the older move-triggered Strikes, so the approach reaction never fires. This change wires the approach trigger into that path.

## Intent and why

Reactions should fire the same way whoever moves the creature. A player walking into a poltergeist-style reactor's range should draw its reaction.

## Goals, non-goals, anti-goals

- **Goal:** a human-driven move that crosses into a reactor's `proximityApproach` range fires that reaction through the existing counter-Strike executor.
- **Non-goals:** the Telekinetic Defense 10 ft trigger vs 5 ft reach question (owner: stays as is); stopping the token mid-drag; end-of-turn and start-of-turn proximity triggers (already wired by `runProximityTurnReactions`).
- **Anti-goals:** a second reaction collector; changing the AI path; firing on moves the module itself makes (displace, blink, resnap).

## Design

In `handleTokenMoveForReactions` (`scripts/dungeon-combat.mjs`), after the existing `resolveStrikeReactions(combat, mover, { trigger: "move", path })` pass:

1. Collect `collectProximityReactionOptions(combat, mover, { trigger: "proximityApproach", path, skipReactorIds }, gridSize, gridDistanceFt)` over the same expanded path, with `skipReactorIds` holding every reactor that already fired in the move pass. A reactor with its reaction used this round is excluded by the collector itself.
2. Resolve the options with `resolveReactions(combat, { trigger: "move", mover, options }, ...)` and `executeCounterStrikeReaction` for derived options, as the AI path does.
3. All existing gates stay: active GM only, `moveToken` hook with a `dragging` or `keyboard` method, no displace or blink waypoints, a module combat that has started, a mover that is not agent-controlled and not defeated, and the mover's own turn.
4. Resolution is after the fact, like #931: the Strike rolls at the mover wherever the token now stands. A derived counter-Strike does not disrupt the move.
5. **Step rule (rules call for owner review):** the existing early return for a single-square move (`path.length <= 2`) stays for the old move-triggered Strikes, because Step does not trigger reactions that depend on a move action or on leaving a square. An "approaches within N feet" trigger is neither, so the approach pass runs for any move, including a single Step into range. The AI path has no such exclusion.

## Approaches

One sensible way: reuse the #1344 collector and executor in the player path. A parallel collector would duplicate the gates; resolving mid-drag is not possible because the hook fires after the move.

## Testing

- A player drag that starts out of range and ends or passes within range fires the reaction, once.
- A drag that starts within range does not fire (`approachTriggerIndex` returns -1).
- A single Step into range fires.
- A reactor that already used its reaction this round, or already fired in the move pass, is skipped.
- A move off the mover's own turn, an agent-controlled mover, a displace move and a non-active-GM client do not fire.
- The existing #931 move-reaction tests and #1344 proximity tests still pass.

## Architecture impact

None. No new imports.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

Test placement; whether the move pass and the approach pass share one `skipReactorIds` set built from the move pass's results.
