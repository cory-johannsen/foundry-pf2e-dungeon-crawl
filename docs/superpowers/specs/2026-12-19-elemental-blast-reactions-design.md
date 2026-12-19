# AC-bonus reactions for the AI Elemental Blast (#2919)

Refs #2919, #2494, #1574. Builds on #2494's executor (`scripts/elemental-blast.mjs`, `docs/superpowers/specs/2026-12-18-elemental-blast-design.md`, plan owner-review point 3) and the Strike path's seam `applyTargetedByAttackReactions` (`scripts/combat-leaves-4.mjs`, #931, called from `scripts/dungeon-combat.mjs`), `attackReactionContext` (`scripts/combat-leaves.mjs`) and the check-roll pre-roll intercept (`scripts/check-roll-intercept.mjs`, `acBonusIntercept`).

## Problem

After the Strike path's attack roll it captures the attack message and calls `applyTargetedByAttackReactions(combat, attacker, target, attackMessage, outcome)`, which runs the target's AC-bonus reactions (Wing Deflection, Ghost Dodge and similar) and an ally's (Deflecting Shot) and returns the outcome to resolve with; a hit turned into a miss deals no damage. `executeElementalBlast` reads the outcome and goes straight to damage, so none of that runs for the blast.

## Findings

1. **Strike riders do not apply to a blast.** Every Strike rider reads the Strike item: `attackEffects` (Grab, Knockdown, Push), critical specialization, passive equipment riders. The blast is an impulse attack with no Strike item, so there is nothing to read, and running them would invent effects. No work; this answers the planner's owner-review point 3 on #2494.
2. **`isPhysicalRanged` would be wrong for a blast.** `attackReactionContext` sets it from the roll's `ranged` option alone. Swat Projectile (Stone Giant, Fetch Behemoth; trigger "targeted by a physical ranged attack", pf2e 8.7.2) requires a physical ranged attack, and an energy blast is not physical.

## Design

1. **One call after the roll.** After the attack roll and before damage, the executor captures the attack message at once (reactions can post further messages) and calls `applyTargetedByAttackReactions` with a blast-built context. The returned outcome replaces the rolled one; a hit turned into a miss deals no damage, and the card says so.
2. **Blast context.** `isStrike: false`; `isMelee` from the candidate; `isPhysicalRanged` true only for a ranged blast whose chosen damage type is bludgeoning, piercing or slashing (an earth or wood blast can be). Rows that need a Strike are not offered; rows that react to any attack roll are.
3. **No double firing.** The check-roll wrapper's pre-roll AC-bonus intercept may already see the blast roll. Each reaction is marked used before the roll and a reactor's collected options require an unused reaction, so a reaction fires once whichever seam sees it first. The plan checks live which seam fires for a blast and keeps a test that a reaction is never spent twice.
4. **Left out.** Attack-triggered counter-Strikes (Tail Lash and similar), ally assists, Shield Block, cover and the concealed/hidden flat check, which the Strike path also does: separate parity pieces. The reporter is asked for one ticket for them.
5. **Display.** The card names the reaction and the new outcome, as the Strike path's does.

## Owner-review points

No Strike riders are built (none apply). A blast counts as a physical ranged attack only for physical damage types.

## Testing

A reaction turns a blast hit into a miss (no damage dealt); one that does not turn the hit leaves the damage unchanged; a reaction is spent once even when both seams see the roll; an ally AC-bonus reaction also runs; Swat Projectile is not offered against a ranged fire blast and is offered against a ranged bludgeoning one; a Strike-only row is not offered for a blast. Fixtures carry the live shape of the attack chat message flags (`context.options`, `context.outcome`) and the blast config as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` changes: a world reload after the update.
