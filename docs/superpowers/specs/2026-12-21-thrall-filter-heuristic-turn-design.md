# Thrall self-destruction filter on the heuristic fallback turn (#3531)

Refs #3531, #3291, #2965. Date 2026-12-21.

## Problem

#3291's thrall filter (`thrallCandidateFilter`, via `withThrallOrders` in `scripts/controlled-creature-turn.mjs`) is wired only into the candidate chain of `runAgentDecisionLoop`. `playHeuristicTurn` (`scripts/dungeon-combat.mjs:7176`), the fallback used on a timeout or with no AI service, builds no candidate list: it finds the nearest opponent and calls `stepToward` then `rollAndApplyStrike` directly. A controlled thrall on that path can still Stride into lava or another hazard.

## Design (owner approved 2026-12-21)

Only the fallback's Stride can be self-destructive. Its Strike and Spellstrike aim at an opponent, never at the thrall, and the fallback casts no areas or breath weapons.

1. **`heuristicThrallOrders(combat, combatant, target)`** (new export in `scripts/controlled-creature-turn.mjs`) builds the one candidate the fallback would play, `{type: "stride", posture: "approach", targetId}`, and runs it through the existing `withThrallOrders`, so destination planning and the hazard check are exactly the AI path's. It returns `true` when the candidate survives or the creature is not a thrall, and `false` when the filter empties the list. A throwing dep keeps the move, as `withThrallOrders` does.
2. **Hook in `playHeuristicTurn`.** One guard, `canMove = canMove && heuristicThrallOrders(...)`. All logic stays in the leaf module (#2388).
3. **A refused Stride skips only the move.** A thrall already adjacent still Strikes. If nothing is left to do (not adjacent, no Strike in reach), the turn ends through the existing `endRefusedThrallTurn` card. The card is once per turn, so an AI-path refusal followed by a timeout into the fallback never posts twice.
4. **Other creatures are unchanged**, byte for byte.

Recorded as out of scope: `stepToward` has no retreat or teleport variants to filter; its own route handling of hazards still applies.

## Tests (live-shaped)

An unlinked synthetic controlled thrall:

- An approach ending in lava skips the Stride and ends the turn with one card.
- An adjacent thrall still Strikes after a refused Stride.
- An approach ending in safe terrain Strides as before.
- A creature that is not a thrall is untouched.
- A throwing dep keeps the move.
- The card posts once across the AI-then-fallback sequence.

Run the source-pin tests that read `dungeon-combat.mjs` after the edit.

## Architecture impact

`scripts/controlled-creature-turn.mjs` gains an export imported by `scripts/dungeon-combat.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
