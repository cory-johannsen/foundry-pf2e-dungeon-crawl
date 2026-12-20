# Healing Pulse, Medic! and Damned Restoration when no ally is hurt (#3168)

Refs #3168, #3122, #3041, #1758, #1759. Builds on `resolveAllyBuffTargets` in `scripts/combat-leaves-3.mjs`, `applyNpcAllyEffect` in `scripts/combat-leaves-4.mjs`, `data/npc-ally-area-effects.json` and `data/npc-ally-single-effects.json`.

## Problem

#3122 made There, There drop full-HP targets at offer and execution. Does the same offer rule hold for the other three healing abilities? Texts (pf2e 8.7.2): Healing Pulse (Lightning Turtle, 3 actions) restores 5d8 HP to the turtle and each living ally within 10 feet, then locks itself for 1 minute; Medic! (Hellknight Hunter Squad, 1 action) heals an adjacent creature 5d8+20 and makes it immune to the ability for 1 day; Damned Restoration (Undead Hellknight, 1 action, once per hour) heals an undead within reach 2d6 and gives a +2 status bonus to damage rolls for 1 round.

## What the code does today

Both the offer and the execution (`applyNpcAllyEffect`) call `resolveAllyBuffTargets`, so one rule in it covers both.
- **Medic!** is already correct: the resolver drops a full-HP target for a single-ally entry with `heal` and no effect (#1759), and execution recomputes the targets. It is never offered, and its 1-day immunity never burned, when nobody is hurt.
- **Healing Pulse** is offered with no hurt check: that check sits only in the single-ally branch, so a heal-only area entry is offered whenever a living creature is in range, and it burns the turtle's own 1-minute lockout (`appliesTo: "self"`) for a heal that restores nothing.
- **Damned Restoration** passes the hurt check only when an entry has no linked effect; this one links the +2 damage effect, so it is offered at full HP and burns its hourly use.

## Design

1. **Healing Pulse:** a heal-only area entry (`heal` present, no `effectUuid`) yields no targets when none of the creatures it would reach is below its maximum HP. HP is read live (`attributes.hp.value < attributes.hp.max`). When at least one is hurt, every living creature in range still receives the heal, as the text says. Execution recomputes the targets, so a stale offer does nothing and burns neither the lockout nor the action.
2. **Medic!:** unchanged; a regression test pins today's behaviour.
3. **Damned Restoration:** stays offered at full HP. The text gives a second real benefit (+2 status bonus to damage rolls for 1 round), so the use is not wasted as a heal-only ability's is; the module already offers pure buffs at full HP, and the hourly use is the AI's own budget decision. This is the one judgment call. The alternative, offering it at full HP only when the target will Strike this round, needs state the module does not model.

## Left out

Ranking Damned Restoration's targets by HP (the single-ally ranker already orders by need); any change to the Healing Pulse lockout.

## Owner-review points

Damned Restoration at full HP (recommended: offered, for the damage bonus).

## Testing

Live actor HP shapes (a Foundry-like `system.attributes.hp` with `value` and `max`). Healing Pulse is not offered when the turtle and every ally in range are at full HP, and is offered when one is hurt; the turtle's lockout is not written on a not-offered pulse. Medic! is not offered with no hurt adjacent creature. Damned Restoration is offered with an undead target at full HP. Each case also runs through execution to show the recompute.

## Architecture impact

None.

## Deployment impact

`scripts/` change: a world reload after the update.
