# Propel Sphere: bypass immunities only (#3329)

Refs #3329, #2981, #1052, #963. Date 2026-12-21.

## Problem

Propel Sphere's damage is applied with `skipIWR` (`scripts/pleroma-spheres.mjs:496`, through `applyBasicSaveDamage`, `scripts/dungeon-combat.mjs:10793`), which ignores resistances and weaknesses as well as immunities. Pack text (`pleroma.json`): the sphere "can damage any type of creature regardless of its normal immunities". That waives immunities only. #2981 shipped the wider bypass as an owner-approved deviation (option a) because pf2e 8.7.2 has no immunity-only bypass; this ticket removes it.

## What exists

`scripts/iwr-adjustments.mjs` (#1052) already has an `immunityIgnore` adjustment kind that removes matching entries from the prepared `attributes.immunities` for one `applyDamage` call. It is applied by the wrapper in `scripts/reaction-intercept.mjs` (#963): `iwrContext` builds the adjustments and `withIwrAdjustments` adjusts, calls and restores synchronously.

A per-call wrap around `actor.applyDamage` does not work when the wrapper is installed: the wrapper awaits (`interceptDamage`, regeneration) before it reads the IWR view, so an outer `withIwrAdjustments` restores the view before pf2e's `applyIWR` runs. (Crush Chitin's resistance bypass at `dungeon-combat.mjs:13597` uses that shape; reported separately to the reporter.)

## Design (owner approved 2026-12-21)

1. **The one-shot adjustment travels in the args**, as a module-owned key `pf2edcIwr: [{ source: "Propel Sphere", kind: "immunityIgnore", types: "all", appliesTo: "both" }]`.
2. **`iwrContext` merges it** into the adjustments it already computes, inside the wrapper's own synchronous window right before pf2e reads the arrays, and honours the key even with no module combat. The wrapper strips the key before pf2e sees the args.
3. **`skipIWR` leaves the sphere call.** `applyBasicSaveDamage` passes the key in place of the `skipIWR` spread, a same-size change in `dungeon-combat.mjs` (no new code there). pf2e then applies immunity first (now empty), then resistances and weaknesses.
4. **The deviation is removed.** The note in `data/npc-pleroma-spheres.json` is rewritten ("ignores the creature's immunities; its resistances and weaknesses apply"), and the comment in `pleroma-spheres.mjs` naming `skipIWR` as "the system's only immunity bypass" goes. #2981's recorded approval stays as history.
5. **For the plan to verify:** `interceptDamage` keeps unknown arg keys when it returns adjusted args; if not, the plan carries the key through its spread.

## Tests (live-shaped)

An unlinked synthetic target whose prepared `attributes.immunities`, `resistances` and `weaknesses` are the live class instances (the `iwr-adjustments` fixtures):

- A fire-immune target with fire resistance 5 takes the sphere's fire damage minus 5.
- An immune target with no resistance takes full damage.
- A weakness adds.
- The adjusted view is restored afterwards.
- The key is stripped before pf2e.
- A non-sphere call is untouched.
- A shape-broken actor falls back to a plain call with the GM whisper.

## Architecture impact

None.

## Deployment impact

World reload.
