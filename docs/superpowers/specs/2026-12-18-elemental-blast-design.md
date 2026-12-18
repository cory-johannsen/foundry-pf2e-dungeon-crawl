# Elemental Blast as an AI action (#2494)

Refs #2494, #1857, #2169, stays open as the tracker. Texts and code are from pf2e 8.7.2.

**Builds on:** #1120's kinetic state (`scripts/kinetic-state.mjs`) and the module's candidate, damage and resistance seams. #2169 (Two-Element Infusion) depends on this ticket.

## What the system does

Elemental Blast (1 or 2 actions) is an impulse attack against AC. The system builds it in its own `ElementalBlast` class (`new ElementalBlast(actor)`; characters only, which is what AI party kineticists are). It reads the actor's kinetic elements and gives each config (`configs`) an element, its damage types, die faces (d6 or d8) and range. `attack({ element, damageType, melee, mapIncreases })` rolls the check; `damage({ element, damageType, melee, outcome, actionCost })` builds the damage roll (Strength on melee, the Constitution status bonus on a 2-action blast, the die scaling by level). It needs the `self:effect:kinetic-aura` roll option and takes its target from the current user's target set (`game.user.targets.first()`). The action text: critical success double damage, success full damage, no other critical or junction effects.

## Design

1. **A candidate per usable blast.** For an AI-controlled character with the kinetic aura up, the module builds the actor's `ElementalBlast` and offers one candidate per element and damage type, melee or ranged, at the action cost. It reads the real configs live, so the module keeps no table of dice, types or ranges. A candidate is offered only when the target is in range (the config's range for ranged, reach for melee) and the aura option holds; with the aura down it is absent (the existing Channel Elements logic puts the aura up, #1120).
2. **Action cost.** The system reads the cost from the action item's `rulesSelections.actionCost` flag (1 or 2). The module offers the 1-action blast always and the 2-action blast when 2 actions remain, by setting that flag before the roll; the plan verifies live that the flag write is what the system reads.
3. **Execution.** The executor points the acting user's target at the chosen enemy (`token.setTarget`, restored afterwards), calls `attack` with the current multiple attack penalty as `mapIncreases`, reads the degree of success, then calls `damage` with that outcome and applies the damage through the module's damage seam, so resistances, weaknesses and the rest follow the system. A miss or a critical failure deals none.
4. **Choosing.** Among the offered configs the AI prefers a damage type the target is weak to, then one it does not resist or is immune to (the module's resistance helper), then the larger die, then ranged over melee unless the target is adjacent; and the 2-action blast when the actions would otherwise go unused.
5. **Left out.** Two-Element Infusion and other infusions (#2169), junction effects, and player-controlled kineticists, who use the system's own blast button.
6. **Display.** The system's own attack and damage cards, plus the module's usual action line.

## Dependencies

#1120 (merged); #2169 depends on this ticket.

## Owner-review points

Driving the system's own `ElementalBlast` class through the user-target seam rather than rebuilding the roll, and the preference order for the damage type.

## Testing

A candidate set for each element and damage type, melee and ranged, from the live configs; none without the aura, out of range, or for a non-kineticist; the executor sets and restores the user's target and passes `mapIncreases`; a hit, a critical hit (double) and a miss apply the right damage; the damage-type preference follows weaknesses and resistances. Fixtures carry the live shape of the blast configs (`element`, `damageTypes`, `dieFaces`, `range`) and the `rulesSelections` flag as well as the compendium shape.

## Architecture impact

A new module: the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
