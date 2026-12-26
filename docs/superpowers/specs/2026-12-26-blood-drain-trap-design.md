# The Blood Drain trap (#2749)

Refs #2749, #2370, #2023, #2664, #2311. Date 2026-12-26.

## Rules text

Blood Drain (`shades-of-blood-bestiary/book-3-to-blot-out-the-sun/blood-drain.json`, pf2e 8.7.2; level 6, magical, trap; complex hazard, Stealth initiative +15). Reaction Drain Blood, trigger "A living creature enters the room of their own accord": "the trap drains the blood from all living creatures in the room … All living creatures in the room are dealt (2d6+8) void damage (basic Fortitude DC 26). On a failure, a creature increases the value of their drained condition by 1. The trap then rolls initiative." Routine, 1 action: "On its initiative, the trap continues to drain blood", the same damage and save to all living creatures in the room. Reset: "The trap automatically deactivates after 1 minute. It resets in 1 hour." Disable: Thievery DC 26 (expert) to vandalize the space, Religion DC 24 (expert) to pray for passage, or Dispel Magic (counteract).

## What exists today

`#2664` (hazards roll initiative) is closed.

- **Trigger:** `entersRoom` (`scripts/hazard-reaction-runtime.mjs`, #2311, Spew Toxins) fires a reaction when a living, visible party creature steps into the room of a hazard token.
- **Routine save:** a `save` step in `data/hazard-routines.json` (`scripts/hazard-routine-save.mjs`) already supports `targets: "hazardArea"` (the creatures in the room), a damage formula and type, the basic-save multipliers and per-degree `increaseConditions` (a condition raised by 1).
- **Initiative:** a complex hazard joins combat with a Stealth initiative when triggered through `triggerTrap` (`docs/superpowers/specs/2026-12-19-hazard-initiative-design.md`).

Missing: a reaction resolve kind for "every creature in the room saves" (an `entersRoom` row resolves only a `strike` today); a hazard join to combat from the `entersRoom` handler (the Spew Toxins row note calls its initiative "a GM note"); a living-only filter on room targets (`hazardArea` includes everything).

## Design (owner approved 2026-12-26)

1. **A new reaction resolve kind `areaSave`** carrying a routine-style `save` step and running it through the same executor as routine saves (`hazard-routine-save.mjs`), so damage, basic-save multipliers and `increaseConditions` are one code path. The reaction row `drain-blood` is `entersRoom` plus `areaSave`: Fortitude DC 26, `2d6+8` void, failure `increaseConditions: ["drained"]`.
2. **A `living: true` field on a `save` step**, which excludes constructs, undead and other non-living creatures from the targets. Plan Task 1 finds the existing "living" test the module uses for Drain-family abilities and reuses it.
3. **After the reaction resolves, `handleHazardRoomEntry` joins the hazard to the combat** through the function `triggerTrap` uses for a complex hazard, once, so "the trap then rolls initiative" is automatic. Plan Task 1 confirms whether it needs a combat to exist.
4. **The routine row** "Blood Drain" in `hazard-routines.json`: one `save` step, `hazardArea`, `living: true`, the same save, damage and `increaseConditions`, run on the hazard's initiative by the existing routine runner.
5. **My reading (flagged for the owner):** a critical failure is a failure, so it also raises drained by 1. The text gives drained +1 on a failure and nothing more for a critical failure, and a basic save already doubles the damage; no second increase is added.
6. **The one-minute deactivation and one-hour reset** are left to the existing reset and room-state vocabulary (`2026-12-21-hazard-self-repair-reset-design.md`, `2026-12-21-hazard-room-state-design.md`). If it cannot express "deactivates after 1 minute", the card carries a GM note; Plan Task 1 decides.
7. **Disabling** stays with the GM, as for other hazards.

## Left out

A refinement for "of their own accord" (a forced move does not count): today any move into the room triggers, as for Spew Toxins.

## Tests (live-shaped)

An unlinked Blood Drain hazard token on a module room with a living creature, a construct and an undead:

- a living creature entering the room triggers the reaction once;
- every living creature in the room makes the Fortitude DC 26 save and takes the 2d6+8 void damage by degree;
- a failure and a critical failure raise drained by 1;
- the construct and the undead are untouched;
- the hazard joins combat once with its initiative;
- on its turn the routine repeats the save;
- a disabled hazard does nothing;
- the existing Spew Toxins row still resolves as a strike.

## Architecture impact

`scripts/hazard-reaction-runtime.mjs` gains the `areaSave` branch and imports the routine save executor. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code under `scripts/`, `data/`).
