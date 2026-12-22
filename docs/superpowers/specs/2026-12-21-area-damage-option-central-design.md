# The `area-damage` roll option for every area-damage caller (#3385)

Refs #3385, #3248, #3329, #2388. Date 2026-12-21.

## Problem

`applyBasicSaveDamage(..., { bypass, skipIWR, rollOptions })` gained `rollOptions` in #3384; only Swarming Bites passes `["area-damage"]`. About 20 other callers deal area damage without it, so a target's area-damage weakness or resistance is skipped.

## Real rule (pf2e 8.7.2)

A spell's `getRollOptions` pushes `area-damage` exactly when the spell has an `area` and a damaging effect (`pf2e.mjs:54804`); an NPC ability's damage line carries it through `@Damage[...|options:area-damage]`. pf2e tests an `area-damage` weakness or resistance against that option, not against a shape. The module builds raw `DamageRoll`s without that context, so `applyDamage` never sees the option.

## Design (owner approved 2026-12-21)

1. **One central rule: new `scripts/area-damage-option.mjs`.** `areaDamageOptionsFor({ item, area })` returns `["area-damage"]` when the source has an area, else `[]`. For a spell: `item.system.area` is non-null and the spell deals damage (pf2e's own condition). For an NPC ability: the reviewed area shape from the module's own parse is a burst, emanation, cone, line or an "each creature within X feet" area, decided per row from the pack text. A single-target hit, including a splash that picks named targets, is not area.
2. **Callers pass the result** in the `rollOptions` slot that already exists. Each is a same-size edit at the call site; nothing new goes in `dungeon-combat.mjs` (#2388).
3. **A whole-scripts scan guard** (like the #1284 `strike-damage-guard`) requires every `applyBasicSaveDamage(` call to carry `areaDamageOptionsFor(` or a `// not-area: <reason>` marker, so a future caller must classify itself.
4. **A per-caller table in the plan.** The plan walks the callers listed on the ticket (line numbers re-read), classifies each against its pack text, and records one line each: `area`, `not-area: <reason>`, or `skipIWR`. The Propel Sphere call (`pleroma-spheres.mjs`) is a single-target hit, so `not-area` (its immunity bypass is #3329). `diabolic-impalement.mjs` and the others the ticket flags as probably not area are checked the same way.
5. **Effect.** Only a target with an `area-damage` weakness or resistance sees a change.

## Tests (live-shaped)

`areaDamageOptionsFor` over a live-shaped spell (`system.area` an object, `damageKinds` a Set) and a compendium-shaped one:

- A spell with an area gives the option; a single-target spell does not.
- A swarm with weakness 15 takes the extra damage from one converted caller (mandible-frenzy) and not from a single-target one.
- The scan guard fails on an unmarked call.

## Architecture impact

New `scripts/area-damage-option.mjs`, imported by the converted callers. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
