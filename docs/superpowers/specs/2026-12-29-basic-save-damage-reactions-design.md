# applyBasicSaveDamage offers enemy damage reactions by default (#4318)

Refs #4318, #4236, #4305, #4263, #4317. Stays open as the tracker. Owner-approved design (2026-12-29).

## Problem

`applyBasicSaveDamage` (`scripts/combat-spell-executors.mjs` ~795) ends in `damageActorOf(target).applyDamage(...)` marked `// dmg-reaction: wired existing seam`. No `resolveAllyProtection` runs there, so the marker is false, and the guard test (`tests/damage-reaction-sites-guard.test.mjs`) accepts any `wired existing seam` reason. PR #4317 (for #4305) adds an opt-in `offerReactions` option and wires only `executeBasicBurst`; about 40 other call lines (AI-cast area spells, auras, pleroma spheres, the rest) offer no Iron Command-type ally reactions, though #4236 meant to cover every enemy damage site.

## What was read

`applyBasicSaveDamage(damageRoll, outcome, target, attacker = null, opts)` already takes the attacker. The 40 call lines are in `blood-engorged`, `bond-lifecycle`, `combat-npc-abilities`, `combat-spell-executors`, `combat-strike-executors`, `conflagration-walk-feat`, `diabolic-impalement`, `hazard-routine-room`, `hazard-routine-save`, `mandible-frenzy`, `module.mjs`, `npc-aura-save`, `npc-basic-burst-execute`, `pleroma-spheres`, `reaction-intercept`, `swarming-bites` and `wall-of-fire-execute`.

## Design

1. **Offer by default in the funnel.** `applyBasicSaveDamage` uses `offerEnemyDamageReactions` (`scripts/damage-reactions.mjs`, #4236) when `attacker` is a creature combatant, `target` is on an opposing side and a combat exists. Otherwise it applies plainly, as now. Any failure falls back to plain damage, so damage is never lost. The marker becomes honest: the call is the helper.
2. **Opt-out per caller.** `reactions: false` plus a `// dmg-reaction: <family> <reason>` marker at each caller that must not offer: `counter` (a Strike's own damage rider, a reactor's own damage, a feedback line), `persistent` (end-of-turn or ongoing ticks), `hazard` (a hazard routine's damage), `self` (damage to the caster).
3. **RAW per caller.** A reaction needs a creature damaging a creature on the other side, so every caller whose attacker is an enemy creature is wired, and the rest are excluded.
4. **The inventory.** Plan task 1 reads each call line and records the decision in a reviewed table. Proposed, to confirm line by line:
   - Wire (an enemy creature's ability damage): NPC and AI-cast area spells, auras, emanations, Constrict, the Pleroma sphere, Wall of Fire, the diabolic impale hit, the mandible and swarming-bite degrees, blood engorged, conflagration walk, the basic burst (reconciling #4317).
   - `counter`: the Strike-damage line (`combat-spell-executors` ~1154), the Pull Apart rider (`combat-strike-executors` ~831), the redirected-spell damage (`reaction-intercept` ~554), the feedback and bond lines.
   - `persistent`: the diabolic end-of-turn damage. `hazard`: the hazard routine lines. `self`: the caster's own damage line.
   - Needs a read: the lines that pass `attacker` as `null` (area spells with no attacker).
5. **The guard test stops accepting the false marker.** A `wired existing seam` marker is valid only where a `resolveAllyProtection` call sits in the same function or the next few lines. A new `applyBasicSaveDamage(` caller is either in the reviewed table (wired by default) or carries `reactions: false` with a family marker; an unclassified caller fails the test.
6. **Ordering.** This builds on #4317's change in `applyBasicSaveDamage`. The plan starts once #4317 has merged and either reuses its `offerReactions` flag as the opt-out or replaces it, so the two do not collide.
7. **Behaviour change (flagged).** AI-cast area spells and auras now offer Iron Command-style reactions to players and NPC reactors: what #4236 meant, but it adds prompts to play.
8. **Left out:** Strikes (already wired), persistent ticks, traps, hazards and environmental damage, as in #4236.

## Tests

The funnel offers reactions for an enemy attacker; none for a same-side, null or self attacker; `reactions: false` applies plainly; a helper failure still applies the damage; each wired caller gets a real-driver test (as for #4263); the guard test fails on a false `existing seam` marker and on an unclassified caller. Fixtures use the live shapes (unlinked tokens, `combat.combatants`, a reactor row).

## Architecture impact

None expected; the plan checks the import graph.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
