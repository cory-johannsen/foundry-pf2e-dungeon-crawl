# Real-driver tests for the wired basic-save damage families (#4328)

Refs #4328, #4318, #4236, #4327. Stays open as the tracker. Owner-approved plan structure (2026-12-29). Tests only: no behaviour change.

## Problem

PR #4327 (#4318) classified the 38 `applyBasicSaveDamage` callers in `docs/basic-save-damage-reaction-inventory.md` (28 wired, 10 `reactions: false`). Real-driver tests exist for the funnel, the aura (`applyAuraBasicDamage`), the blast (`detonateBlast`), the redirected spell, the lava and hazard callers, the Pull Apart and Retaliate riders, and Hurl Javelins! (`executeBasicBurst`). The other wired callers are covered only by the guard test (`tests/damage-reaction-sites-guard.test.mjs`) and source pins. The plan starts after PR #4327 merges, because the inventory file is not on `main` until then.

## Design: a shared harness and three groups

1. **Shared harness (first task).** A test helper builds a combat with an enemy attacker and a defender holding an NPC reactor row of the Iron Command kind, and spies on `resolveAllyProtection` and `applyDamage`. For every caller it asserts: the reaction was offered once with that attacker and target; the damage applied once with its args unchanged; a same-side target applied plainly. It uses live shapes (unlinked tokens, `combat.combatants`, an actor's `saves` and traits as the code reads them, Set versus Array).
2. **Group A, spell executors.** The wired callers in `combat-spell-executors.mjs` (chain, dual-area, target-count, point-area, last-action follow-up, shared-roll area, nearby-creature, Constrict), `applySpellshapeEffects` (`combat-strike-executors.mjs`) and the two in `combat-npc-abilities.mjs`. One parametrized table test drives each real executor through its existing seam.
3. **Group B, emanations and auras.** Blood Engorged, the conflagration whorl, Mandible Frenzy, `npc-aura-save` (`runOne`), the Pleroma sphere, Wall of Fire and the psyche emanation (`setOwnEventDeps`). A table test, with a same-side case for the emanations (same-side targets stay plain).
4. **Group C, creature abilities.** The diabolic impale hit, the swarming-bite degrees (both), the basic-burst splash, and a case showing the lava forwarder in `module.mjs` stays plain.
5. **Mutation check.** Each group removes the offer and confirms its tests fail.

## Left out

The `reactions: false` callers (the guard test covers them) and any behaviour change.

## Architecture impact

None.

## Deployment impact

Tests and docs only; no reload.
