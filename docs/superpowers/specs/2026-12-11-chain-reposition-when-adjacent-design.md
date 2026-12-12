# Repeating Stride-and-Strike chains when the target is already adjacent (#1564)

Refs #1564, stays open as the tracker. Follow-up to #1388 (PR #1563).

**Builds on:** `buildNpcMoveVocabulary` in `scripts/agent-candidates.mjs`, the move route finder and executor in `scripts/dungeon-combat.mjs`, `scripts/npc-move-parse.mjs` (`plan.strideStrikes`), `describeNpcMove`.

## Finding

`buildNpcMoveVocabulary` loops over each opponent: a `move` entry gets `approach` only for an opponent farther than melee reach, and `retreat` for a close one only if the creature has a ranged or reach Strike. So Dance of Burning War (Caldera Oni: Stride, Strike, repeat until a miss or three Strikes, then 3d6 fire plus 3d6 electricity to each creature hit, DC 34 basic Reflex, once per minute) is offered whenever some opponent is not adjacent and never when every opponent is adjacent. The executor adds a second guard: a `strideStrikes` plan whose route has no steps returns `already-in-reach` (`dungeon-combat.mjs`, around line 17939). Melee is the common case, so the AI almost never gets to use these chains. Nothing in the rules stops a creature from Striding while adjacent; a Stride must move at least one square, but it can move to another square still in reach, or on to another enemy.

## Approaches

1. **A `reposition` posture for repeating chains only (chosen).**
2. Offer every Stride-and-Strike entry against adjacent targets. Plain `plan.strike` entries spend 2 actions to do what one Strike does, so the AI would waste actions, and it changes behaviour for every such entry, which #1388 deliberately avoided. Rejected.

## Design

1. **Scope.** Entries whose plan has `strideStrikes`. The multi-Strike move fixture lists 58 abilities (Aerial Attack, Bloody Mayhem, Bombing Run, Claw Storm and others), so this widens behaviour for every chain that parses as `strideStrikes`.
2. **Vocabulary.** For such an entry, an opponent already in melee reach gets `reposition` in addition to the existing postures. The entry carries a `chain: true` flag so the vocabulary does not read the plan. Plain moves and plain Stride-and-Strike entries (`plan.strike`) are unchanged.
3. **Route.** The route finder adds `reposition` to `validPostures` only when a real route exists: a first Stride of at least one square that ends in melee reach of the chosen target, on a free cell, found with the same terrain and token-occupancy rules as an approach. No route means the option is not offered.
4. **Executor.** The `already-in-reach` refusal stays for every other posture. For `reposition` the first Stride must take at least one step and end in reach of the target; the rest of the chain, including the Strike repeats and the path-damage hits (#1388), runs unchanged.
5. **Display and candidates.** `describeNpcMove` gains reposition wording ("circles X, then Strikes"). The candidate id already includes the posture, so `reposition` is its own candidate.
6. **Reactions.** The move provokes as any Stride does, through the existing reaction handling.
7. **Left out, ticketed.** Plain Stride-and-Strike entries with a damage bonus (`strikeDamageBonus`) could earn adjacency use; follow-up ticket.

## Testing

A chain entry is offered `reposition` against an adjacent opponent and keeps `approach` for a farther one; a non-chain move and a plain `plan.strike` entry get neither; no `reposition` when no route of one square or more ends in reach; the executor runs the chain from `reposition` and still refuses `already-in-reach` for other postures; the Dance of Burning War case (all opponents adjacent) now yields a candidate; the vocabulary cap still interleaves across abilities.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
