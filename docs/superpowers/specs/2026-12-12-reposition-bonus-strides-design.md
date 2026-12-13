# Reposition for Stride-and-Strike entries with a damage bonus (#2159)

Refs #2159, stays open as the tracker. Left out of #1564 (`docs/superpowers/specs/2026-12-11-chain-reposition-when-adjacent-design.md`).

**Builds on:** #1564's `reposition` posture for repeating chains, `buildNpcMoveVocabulary` in `scripts/agent-candidates.mjs`, the move route finder and executor in `scripts/dungeon-combat.mjs`, `scripts/npc-move-parse.mjs` (`plan.strike`, `strikeDamageBonus`), `applyStrikeDamageBonus`, `describeNpcMove`.

## Problem

Plain Stride-and-Strike entries are not offered against an adjacent target: a Stride then a Strike costs 2 actions to do what one Strike does. Entries that carry `strikeDamageBonus` could earn the move. The pf2e pack's texts: "Strides and makes a horns Strike with a +4 circumstance bonus to damage" (5 creatures), the same with a claw (4), and one claw version at +2.

## Approaches

1. **`reposition` for every entry with a `strikeDamageBonus`, the model deciding (chosen).**
2. Only +4 or more. The threshold is invented and leaves the +2 claw entry out. Rejected.
3. Every Stride-and-Strike entry. Wastes actions for entries with no bonus, which #1388 deliberately avoided. Rejected.

## Design

1. **Scope.** Entries whose plan is a plain Stride-and-Strike (`plan.strike`) and carries a `strikeDamageBonus`. Entries without a bonus, and entries that already chain (#1564), are unchanged.
2. **Vocabulary.** For such an entry an opponent already in melee reach gets `reposition` in addition to the existing postures. The entry carries a `bonus: true` flag so the vocabulary does not read the plan.
3. **Route.** `reposition` is offered only when a real route exists: a first Stride of at least one square that ends in melee reach of the chosen target on a free cell, found with the same terrain and token-occupancy rules as an approach. No route, not offered.
4. **Executor.** The `already-in-reach` refusal stays for every other posture. For `reposition` the Stride must take at least one step and end in reach of the target; the Strike then runs with the bonus applied through `applyStrikeDamageBonus`, as today.
5. **Decision.** The AI model chooses. The fallback heuristic never picks `reposition`, so only the model's decision spends two actions this way.
6. **Display and candidates.** `describeNpcMove` gains wording like "circles X, then Strikes with +4 circumstance damage". The candidate id already includes the posture, so `reposition` is its own candidate.
7. **Reactions.** The move provokes as any Stride does, through the existing reaction handling.
8. **Left out.** Retreat postures for these entries, and an automatic rule for when the bonus is worth two actions; filed by the reporter if the owner wants them.

## Owner-review points

The model alone decides to spend the extra action, so these moves may be rare in practice.

## Testing

A bonus entry is offered `reposition` against an adjacent opponent and keeps `approach` for a farther one; a plain `plan.strike` entry with no bonus and a non-move entry get neither; no `reposition` when no route of one square or more ends in reach; the executor runs the Stride and the bonus Strike from `reposition` and still refuses `already-in-reach` for other postures; the fallback heuristic never selects it. Fixtures carry the live shape of the plan, tokens and candidates as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
