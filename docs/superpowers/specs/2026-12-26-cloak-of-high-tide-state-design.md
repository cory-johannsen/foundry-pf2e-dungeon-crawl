# Tracking the Tide Giant's Cloak of High Tide (#3729)

Refs #3729, #3650, #2166, #1858, #3481. Date 2026-12-26.

## What exists today

- Pack text (`pathfinder-monster-core-2/tide-giant.json`). Cloak of High Tide (aura, primal, water, 10 feet): "At the start of each of the giant's turns in combat, their cloak of high tide automatically activates if it's inactive or ends if it's already active ... The cloak is inactive when the tide giant isn't in combat." Other creatures that enter or start their turn in the aura while it is active regain 5 HP (healing, vitality; once per round per creature).
- The item carries pf2e rules: a RollOption `cloak-of-high-tide` (`toggleable: true`) and an Aura rule gated on it (radius 10). The state is therefore pf2e's own roll-option toggle. The module reads the same kind of toggle for the Ascended Celestial nimbus (`nimbusActive`, `actor.rollOptions.all[...]`, #1858) and flips toggles through `actor.toggleRollOption` (`scripts/combat-leaves.mjs`).
- Tine and Tide (2 actions): a 15-ft cone or a 5-ft burst within 100 feet; with the cloak active a 30-ft cone or a 10-ft burst; 9d8 bludgeoning, Reflex DC 33 basic. Blood Tide: the giant Swims, or Swims twice if the cloak is active. Both are plain actions with no rules; the module reads no cloak state.
- `emitTurnStart` (`scripts/turn-start-feat-trigger.mjs`, #2166) fires a reviewed `turnStart` trigger once per combatant turn, before the AI plans.

## Design (owner approved 2026-12-26): drive pf2e's own toggle at turn start and read it back

1. **Toggle at turn start.** A reviewed `turnStart` trigger row, hash-pinned to the cloak's text, calls `actor.toggleRollOption("all", "cloak-of-high-tide", itemId, !current)`. The flip is a free automatic effect with no action cost. A GM log line says "Tide Giant's cloak of high tide: active (or: ended)". It runs before the AI plans, so Tine and Tide sees the new state that turn.
2. **Inactive outside combat.** When combat ends, or the giant leaves it, the same helper switches the toggle off. The first turn in combat finds it inactive and turns it on. A defeated giant is not toggled.
3. **A shared read.** A new leaf `scripts/cloak-of-high-tide.mjs` exports `cloakActive(actor)` (reads `rollOptions.all["cloak-of-high-tide"]`) and the toggle helper (`toggleRollOption` injected). The module stores nothing of its own: the system's Aura rule and the module read the same value, so they cannot disagree.
4. **Readers.**
   - Tine and Tide: the basic-burst row uses the alternative-areas vocabulary (#3650) with a `cloak` condition: cone 15 or burst 5 inactive, cone 30 or burst 10 active, chosen by `cloakActive`.
   - Blood Tide reads the same predicate for "Swims twice". The plan checks whether the move plan has a count field; if not, that part is ticketed through the reporter and not guessed.
5. **Left out:** the aura's healing (5 HP to a non-tide-giant that enters or starts its turn in the aura, once per round). It is a separate capability (an aura heal with a per-creature, per-round gate), ticketed through the reporter. The pf2e Aura rule still draws the aura.
6. **Plan Task 1** checks live that `toggleRollOption` flips the option on an unlinked Tide Giant token actor and that `rollOptions.all` reflects it at once.

## Tests (live-shaped)

The real Tide Giant on an unlinked actor; the toggle read from the real `rollOptions.all`.

- Turn 1 turns the cloak on, turn 2 off, turn 3 on.
- Combat end turns it off; a giant outside combat reads inactive.
- Tine and Tide picks 15/5 inactive and 30/10 active.
- A defeated giant is not toggled.
- Changed cloak text disables the trigger row.

## Architecture impact

New leaf `scripts/cloak-of-high-tide.mjs` and a trigger-table row. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
