# A take-off Fly action so AI flyers can use Powerful Dive (#2917)

Refs #2917, #2397, #1574. Builds on the module's single fly height (`FLY_ELEVATION_FT` = 10, `scripts/combat-primitives.mjs`), `setMoverElevation` (`scripts/combat-leaves-2.mjs`), `buildMovementCandidates` (`scripts/agent-candidates.mjs`) and #2397's Powerful Dive (`docs/superpowers/specs/2026-12-18-powerful-dive-design.md`, `scripts/npc-powerful-dive.mjs`).

## Problem

A grounded AI creature with a fly Speed is never offered a Fly action: the generic Stride candidate is a land move, and `setMoverElevation` drops any non-fly move to elevation 0. Powerful Dive reads its descent as the carrier's start elevation minus the target's, so it needs a carrier already at 10 ft, and a grounded wyvern is offered only land moves. Powerful Dive and Punishing Momentum are therefore unreachable for AI wyverns in play.

The PF2e Fly action as written: 1 action, "move up to your fly Speed", requires a fly Speed. Nothing in it requires horizontal movement, so rising to the fly height and stopping is a legal Fly.

## Design

1. **Take-off candidate.** For a grounded creature with a fly Speed, `buildMovementCandidates` offers `fly:takeoff` (type `stride`, mode `fly`, cost 1): Fly straight up to the module's fly height, in the same square, using 10 feet of the fly Speed. The executor sets the elevation through `setMoverElevation(combatant, "fly")`; no new elevation model.
2. **When offered.** Only when taking off sets up a dive: the creature has a reviewed Powerful Dive entry (#2397); at least 3 actions remain (1 to take off, 2 for the dive); and the dive planner, asked with a hypothetical start elevation of `FLY_ELEVATION_FT`, returns a legal path to at least one enemy (forward 20 ft, descent 10 ft, size rule). The AI never takes off and then cannot dive.
3. **After take-off.** #2397's existing wiring offers the dive, since the carrier is airborne: a turn is take-off then dive, 1 + 2 actions.
4. **Landing.** No rule forces a flyer to land at the end of its turn, so none is added. The creature stays at 10 ft until a non-fly move lands it, as `setMoverElevation` already does for a land Stride.
5. **Left out.** A generic Fly candidate (approach, retreat, crossing a hazard): it would spend the forward distance the dive needs and change every flyer's behaviour. The reporter can ticket it if wanted.
6. **Display.** The card says "takes off" and notes the elevation.
7. **Rules.** The take-off is the PF2e Fly action as written. Reactive Strike triggers on leaving a square, not on rising in place, so reactions are unchanged.

## Owner-review points

The AI takes off only to dive, the narrowest choice that fixes the ticket; a flyer is left airborne after the dive, as the rules allow; take-off is not offered with fewer than 3 actions remaining.

## Testing

A grounded wyvern with a legal dive target and 3 actions gets `fly:takeoff`; none is offered to an airborne carrier, a creature without a fly Speed, one without a Powerful Dive entry, one with fewer than 3 actions, or one with no legal dive path (the existing "grounded wyvern is offered only land moves" test, `tests/npc-powerful-dive-wiring.test.mjs`, changes only for those conditions). The take-off sets elevation 10, stays in the square and spends 1 action; a following dive is offered and resolves. Fixtures carry the live shape of the token elevation and the actor's speeds as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` changes: a world reload after the update.
