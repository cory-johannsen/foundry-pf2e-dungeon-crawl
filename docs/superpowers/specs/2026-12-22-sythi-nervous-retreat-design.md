# Sythi: Nervous Retreat, a Step reaction with a next-attack AC bonus (#3626)

Refs #3626, #3599, #3610, #1156. Date 2026-12-22.

## What the pack and code say (pf2e 8.7.2)

- **Sythi: Nervous Retreat** (reaction, no traits; The Saboteur (3-4) and (5-6), identical text): "Trigger: An ally ends a move action adjacent to Sythi. Effect: Sythi hides behind his ally. He Steps to another square adjacent to the triggering ally and gains a +2 circumstance bonus to his AC against the next attack that targets him. (Sythi only.)"
- **Who "Sythi" is.** No actor named Sythi exists. The Saboteur is one statblock bundling abilities named after the scenario's characters (`Odru: Wind and Wavesense`, `Rahla: Applied Anesthesia`, `Sythi: Nervous Retreat`). The module's reactor is the Saboteur's own token and "Sythi" is only a label. This is a reading of the statblock, not stated text.
- **No linked effect item exists**, so there is nothing to hash-pin. The row is pinned to the action's text and the effect is built by the module.
- **The reaction registry** (`scripts/npc-reactions.mjs`) has no trigger for an ally's move ending: its move triggers (`move`, `strideEnd`) fire for opponents. The end-of-move hub is at `dungeon-combat.mjs:5854` (after a Stride: `offerReactiveStrikesAgainst` with `trigger: "strideEnd"`, then `resolveProximityTurnReactions`). The registry has `acBonus` (self AC bonus) and `scuttleAway` (a Step) kinds, but none that does both.
- **#3599's lifecycle** can end a stamped effect on the next incoming attack; this ability is one of its table rows (`attacker: any`, all attack kinds), inert until an effect exists.

## Design (owner approved 2026-12-22)

1. **A new trigger `allyMoveEnd`.** After a module-driven Stride or Step ends, a new `offerAllyMoveEndReactions(combat, mover)` in new `scripts/ally-move-reactions.mjs` collects reactors: agent-controlled allies of the mover, other than the mover, with an unused reaction, adjacent to the mover's end square, whose own reaction row matches. It is one call-through line in the frozen `dungeon-combat.mjs`, next to the `strideEnd` call. Player-driven moves are not seen (as for `strideEnd`); here the movers are the NPC's own allies, so nothing is missed.
2. **A new reaction kind `stepThenSelfEffect`** in the registry, with row `nervous-retreat`: match `^Sythi: Nervous Retreat`, trigger `allyMoveEnd`, always automatic, hash-pinned to the action text. It never competes with another reaction for the slot.
3. **The Step.** The destination is a free square within 5 ft of the reactor and adjacent to the triggering ally, not the reactor's current square. **Which square (a specifier call):** the one farthest from the nearest enemy, ties to the first. If there is no such square, the reaction is not offered and the slot is not spent.
4. **The effect.** `Effect: Sythi: Nervous Retreat` is built by the module on the reactor: a +2 circumstance `FlatModifier` on `ac`, stamped for the #3599 lifecycle (`endsOnIncomingAttack`, any attack, any attacker). **No expiry other than that (a specifier call):** the text gives no duration, so it lasts until the next attack that targets him or the end of the combat (`cleanupAgentSelfEffects`). The #3599 row is keyed by this module effect's slug and its hash pins the module's own description text.
5. **A second use replaces the first**, since one bonus of a type applies anyway.
6. **Left out.** Nothing else shares the trigger today. It is general, so other "an ally ends a move adjacent to me" abilities can become rows; the audit scan lists any the plan finds.

## Tests (live-shaped)

An unlinked Saboteur actor with the real reaction item, an ally token and an enemy:

- An ally's Stride ending adjacent to him offers and resolves the reaction; one ending two squares away does not.
- He Steps to a free square adjacent to the ally, farthest from the enemy, and the reaction is marked used.
- With no free square the reaction is not offered and stays available.
- The +2 applies to the next attack against him (even a miss) and ends after it; an attack on someone else leaves it.
- A changed pack text disables the row.

## Architecture impact

New `scripts/ally-move-reactions.mjs`, imported by `scripts/dungeon-combat.mjs` and importing `scripts/npc-reactions.mjs`; the registry gains the trigger, kind and row. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
