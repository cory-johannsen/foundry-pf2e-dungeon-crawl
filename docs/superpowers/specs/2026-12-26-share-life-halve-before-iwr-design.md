# Share Life halves first, then the host's IWR (#2827)

Refs #2827, #2359, #979, #1052, #3329. Date 2026-12-26.

## Rules text

Share Life (pf2e 8.7.2, the spell behind a bonded guardian's constant effect): "The target takes half damage from all effects that deal Hit Point damage, and you take the remainder of the damage. When you take damage through this link, you don't apply any resistances, weaknesses, or other abilities you have to that damage; you simply take that amount of damage. ... If either you or the target is reduced to 0 Hit Points, any damage from this spell is resolved and then the spell ends."

## The system's order (pf2e.mjs, 8.7.2)

1. The chat button's `applyDamageFromMessage` halves with `roll.alter(multiplier, addend)` on the `DamageRoll`.
2. `actor.applyDamage({ damage, token, ... })` runs `applyIWR` on that roll.
3. The HP update goes through `this.update(..., { damageTaken })`.

A numeric `damage`, or `skipIWR` / `final: true`, skips IWR. So pf2e's own half-damage button is "halve, then IWR", the RAW order Share Life needs.

## What exists today

`scripts/share-life.mjs` (#2359) works at the HP write, so it sees only the drop after IWR and splits "what landed": recorded deviation D1. The module already wraps `applyDamage` (`withIwrAdjustments`, `isDamageWrapperInstalled`, #979, #1052, #3329), so a second step can sit at that seam.

## Design (owner approved 2026-12-26)

1. **A new leaf `scripts/share-life-seam.mjs`** exports `shareLifeApplyDamage`, called from the existing `applyDamage` wrapper through one line. For a host with a live `bonded` guardian (the same eligibility as today: `isSplitEligible`, `guardiansBondedTo`) and a positive damage call:
   - a `DamageRoll` is halved with the system's own `roll.alter(0.5, 0)`; a number or a `skipIWR` / `final` call is halved with `Math.floor(n / 2)`. The host's half goes into the original `applyDamage`, so the host's immunities, weaknesses and resistances apply to it as the system does;
   - the guardian takes the remainder (the damage before IWR minus the host's half) as a plain HP loss with no IWR, temporary HP first, through the existing `pf2edcShareLifeGuardian` write.
2. **The old HP-diff pair stands down while a seam call is in flight** (a per-actor in-flight marker), so a hit is never split twice. The pair stays as the fallback for direct HP writes (the module's own direct writes, third-party updates), where no `applyDamage` call exists. D1 then applies only to those, and the header comment of `share-life.mjs` says so.
3. **The ticket's example becomes the test:** host fire resistance 5, 20 fire damage: the host's half is 10, it resists 5 and loses 5; the guardian takes 10. The old path gave 7 and 8.
4. **"Reduced to 0 Hit Points ... the spell ends"** keeps working through the existing `hostZero` / `guardianZero` release in `splitDamage`'s callers; the seam reuses it.
5. **Healing and zero or negative damage** pass through untouched.

## My reading (flagged for the owner)

When the host is immune to the damage type the host takes 0 and the guardian still takes the remainder, the unreduced other half. The text says the guardian takes "the remainder of the damage" with no IWR and does not tie it to what the host lost. The old path gave the guardian nothing in that case.

## Plan Task 1

Read how the existing `applyDamage` wrapper is installed (libWrapper or direct); confirm `DamageRoll#alter(0.5, 0)` rounding against the pf2e half-damage button; list the module paths that call `applyDamage` with a roll, a number or `final: true` (`applyBasicSaveDamage` among them).

## Tests (live-shaped)

An unlinked host with a bonded guardian:

- the ticket example gives host 5, guardian 10;
- a weakness (fire weakness 5, 20 damage) gives host 10 + 5 = 15 and guardian 10;
- an immune host takes 0 and the guardian takes 10;
- a number, a `skipIWR` and a `final: true` call halve with no IWR;
- a direct HP write still splits through the old pair, exactly once;
- a hit through the seam is never split twice;
- healing and an unbonded host are untouched;
- temporary HP order on each side.

## Architecture impact

New leaf `scripts/share-life-seam.mjs` with one call from the `applyDamage` wrapper; the direct-writes guard classification is unchanged. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code under `scripts/`).
