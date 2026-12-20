# Sleep and other damage readers miss damage absorbed entirely by temp HP (#2020)

Refs #2020, #1105, #2833, #1422, #2388. Builds on `scripts/npc-spell-outcome.mjs`, `scripts/damage-taken-record.mjs`, `scripts/share-life.mjs`.

## Problem

Damage absorbed entirely by temporary HP does not wake a creature under the module's Sleep effect. Confirmed live by the ops-verifier on 0.131.211: damage to real HP woke the sleeper; the same damage absorbed entirely by temp HP did not. PF2e treats damage absorbed by temp HP as damage taken.

## Root cause

`rememberHpBeforeSleepUpdate` and `handleSleepActorUpdate` (`scripts/npc-spell-outcome.mjs`, ~659-690) return early unless the update's `changes` carries `system.attributes.hp.value`. When temp HP absorbs the whole hit, the diff holds only `hp.temp`, so the wake check never runs.

## The right signal already exists

`scripts/damage-taken-record.mjs` (#2833) documents that pf2e 8.7.2's `applyDamage` writes the update with `{ damageTaken: totalApplied }`, a signed number counting damage to HP and to temp HP (a hit fully absorbed by temp HP is positive with HP unchanged). Its named limit: a direct sheet edit carries no `damageTaken` and is not counted as damage.

## Audit of the 15 `hp.value` readers in `scripts/`

Affected (5), fixed by this ticket:
- **Sleep** (#1105, `npc-spell-outcome.mjs`).
- **Swallow Whole's Rupture** (`combat-leaves-4.mjs` `handleSwallowRuptureActorUpdate`): gated on `hp.value`, so a single piercing or slashing hit that meets Rupture but is absorbed by temp HP frees nothing.
- **Crumble hostility fallback** (#1422, `dungeon-combat.mjs` `handleCrumbleActorUpdate`).
- **Reactor-damaged reactions** (`dungeon-combat.mjs` `handleReactorDamagedActorUpdate`): `hpAfter < hpBefore` is false for a temp-only hit.
- **Fated Duel guards** (`fated-duel-guards.mjs`): an illegal hit only absorbed by temp HP is neither reverted nor flagged; the revert must restore temp HP too (Share Life already restores both). The plan verifies the guard's intent against its own spec first.

Correctly unaffected (10): the Ostovite chariot handlers and the `preUpdate` stash, and the system-defeat death reaction (they depend on HP reaching zero); the hazard hit reaction (hazards have no temp HP); HP-tier effects and troop segments (thresholds on HP value); PC revival and `endsOnHealing`/`until-healed` (they read HP rises; gaining temp HP is not healing); Share Life (already handles both); the #2833 damage-taken record (already reads `damageTaken`).

## Design

1. One pure helper `scripts/damage-delta.mjs`: `damageTakenIn({ changes, options, before, after })` returns the damage a hit dealt to HP and temp HP. Order: a positive finite `options.damageTaken` first (the system's own number); else the drop in `hp.value` plus `hp.temp` against a remembered baseline; else 0. `hasDamageSignal(changes, options)` is true when `hp.value` is in the diff or `options.damageTaken > 0`.
2. Each of the five replaces its early-return gate with `hasDamageSignal` and uses `damageTakenIn` for its amount. Sleep keeps its existing `damageTaken` fallback and no longer needs a stored baseline for a temp-only hit.

## Left out

Treating a direct sheet edit of temp HP as damage (no `damageTaken`, the #2833 named limit); any change to the ten unaffected readers.

## Live confirmation (through the ops-verifier, before the ticket closes)

A Sleep target with temp HP is hit by an amount the temp HP absorbs entirely, and wakes; a Swallow Whole rupture with a temp-absorbed hit frees the creature; a reaction with a damage trigger fires on a temp-absorbed hit.

## Owner-review points

Whether Fated Duel's guard should count temp-absorbed hits. Recommended yes (damage taken as written); the plan verifies the guard's intent first.

## Testing

For each of the five: a hit fully absorbed by temp HP (`changes` carries only `system.attributes.hp.temp`, `options.damageTaken > 0`) is handled as damage; a hit that reaches HP behaves as before; a heal or a raise of temp HP is not damage; a direct temp-HP edit with no `damageTaken` is ignored. Fixtures use the live update shape (a diff holding only `hp.temp` with `options.damageTaken`) next to the HP-value shape.

## Architecture impact

A new `scripts/damage-delta.mjs` imported by the five modules; the plan refreshes `docs/architecture.md`. The helper is its own module, keeping new code out of `dungeon-combat.mjs` (#2388).

## Deployment impact

`scripts/` changes: a world reload after the update.
