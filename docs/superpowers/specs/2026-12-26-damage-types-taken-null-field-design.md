# A record of damage types taken in the last minute, and Null Field (#3317)

Refs #3317, #3210, #3211, #3212, #3315, #2833. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-20-action-feat-choice-allowlists-design.md`.

## Text (pf2e 8.7.2)

Null Field (Living Nexus, 1 action, concentrate): "Requirements: You are overflowing and have taken energy damage within the last minute. ... Choose one type of energy damage you have taken within the last minute. You gain resistance to that energy type equal to half your level for 1 minute." Its feat-effect `effect-null-field` is a fixed list of eight energy types (acid, cold, electricity, fire, force, sonic, vitality, void) and a `Resistance` of `floor(@actor.level/2)`.

## Two gaps

1. The #2833 record (`scripts/damage-taken-record.mjs`) is `{ combatId, round }`: it knows damage happened, never its type, because the `updateActor` hook gets only the `damageTaken` number. The types are known one level up, in the `applyDamage` wrapper, from the roll (`damageRollTypes`, `scripts/combat-primitives.mjs`).
2. "You are overflowing": the module has no such state. The pack has `effect-overflowing`. The ticket does not name this, but Null Field cannot be offered without it, so the spec folds it in as an own-effect check using #3315's `hasEffect` predicate.

## Design (owner approved 2026-12-26)

1. A new pure leaf `scripts/damage-types-taken.mjs` keeps a per-actor list `[{ type, at }]` in the flag `flags.pf2e-dungeon-crawl.damageTypesTaken`, with `recordDamageTypes(actor, types, now)` and `energyTypesTakenWithin(actor, now, windowMs)`.
2. It is written at the existing `applyDamage` wrapper (#979/#1052/#3329): when the applied damage is positive, one entry per damage type of the roll, stamped with world time; entries older than a minute are pruned on every write. The #2833 flag is untouched.
3. The clock is world time (`game.time.worldTime`), 60 seconds, matching the effect's "1 minute" duration unit (10 rounds in combat), so combat and out-of-combat time read the same.
4. Energy only: `energyTypesTakenWithin` returns the intersection with Null Field's eight types; physical damage does not qualify.
5. The Null Field row: allow-list the eight types, narrowed at offer time to the types actually taken. The requirement is `hasEffect: overflowing` (#3315) plus a new `energyDamageTakenLastMinute` predicate, both checked before the feat is offered.
6. Named limits (as #2833 states for its record): damage taken before the module loaded, a direct HP edit with no roll, and the module's own direct HP writes are not counted unless routed through the same recorder (as #2833's `recordDamageTakenFor` does).

My call, flagged for the owner: damage fully absorbed by resistance or immunity is not "taken" and is not recorded (only applied amounts above 0 count); a hit that only reduces temporary HP does count, as in #2833.

## Left out

Persistent damage ticks also pass through `applyDamage` and are recorded the same way; no extra work, but the plan checks it.

## Plan Task 1

Confirm that `applyDamage` hands the wrapper the roll's damage types in the live shape (instances, not names), and that `effect-overflowing`'s live slug matches the predicate's.

## Tests (live-shaped)

A live character, a real `applyDamage` call through the wrapper with a fire-and-slashing roll, and a time source:

- each type is recorded with its time;
- only fire counts for the energy check;
- a 61-second-old entry is pruned;
- a fully-resisted hit records nothing;
- the Null Field row is offered with overflowing and a recorded energy hit and refused without either; the choice list narrows to the recorded types;
- the ratchet row moves from `off` to `allow`.

## Architecture impact

A new leaf imported by the damage wrapper's file; the plan refreshes `docs/architecture.md`.

## Deployment impact

World reload (module code under `scripts/`).
