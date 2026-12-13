# Redirecting Shot, Fake Out and Instant Return (#2288)

Refs #2288, stays open as the tracker. Left out of #1880 (`docs/superpowers/specs/2026-12-12-gunslinger-triggered-feats-design.md`). Texts are from pf2e 8.7.2 (Gunslinger feats).

**Builds on:** #1390's firearm state (`scripts/firearm-state.mjs`), the reaction framework (`scripts/npc-reactions.mjs`: the `rangedAttack` and `allyAttacked` triggers, the hybrid decision, #1386's Use/Decline card for players) and the per-feat-item flag added for #1872 and #1880.

## Problem

- **Instant Return** (level 16 reaction): "Trigger: an enemy misses you with a ranged attack using a type of ammunition appropriate to your weapon. Requirements: you're wielding an unloaded firearm or crossbow. Interact to load the projectile into your weapon, then make a Strike with the required weapon against the triggering opponent. Since you're using the foe's ammunition, this Strike applies any special effects that ammunition would have."
- **Fake Out** (level 2 reaction; visual): "Trigger: an ally is about to use an action that requires an attack roll, targeting a creature within your weapon's first range increment. Requirements: you're wielding a loaded firearm or crossbow. Make an attack roll to Aid the triggering attack. If you dealt damage to that enemy with the same weapon since the start of your last turn, you gain a +1 circumstance bonus to this roll."
- **Redirecting Shot** (level 10 reaction; fortune): "Trigger: an ally misses with a ranged attack that uses a thrown weapon or ammunition. The ally must be willing to accept your assistance, you must see the attack's target, and the target must be within the first range increment of your firearm or crossbow. Requirements: you're wielding a loaded firearm or crossbow. Discharge your firearm and roll a d20. Your ally uses this roll instead of their own, and the attack ignores any bonuses the target would gain against the attack from lesser or standard cover, as well as the flat check if the target is Concealed."

The module can intercept another creature's attack roll only for attacks it rolls itself, which are AI-controlled allies' attacks.

## Approaches

1. **All three, the ally feats limited to module-rolled ally attacks (chosen).**
2. Instant Return only. Cleanest, but leaves two feats unmodelled. Rejected.
3. Include player-rolled allies. No seam exists to pre-empt or rewrite a sheet roll. Rejected.

## Design

1. **The entries.** Three reviewed reactions pinned by name and description hash; a changed text disables each. They use the per-feat-item flag for class feats and the hybrid decision (the AI decides, a player Gunslinger gets the Use/Decline card).
2. **Instant Return.** Trigger from the framework's ranged-attack trigger, reported after the roll: an enemy misses the Gunslinger with a ranged attack. Requirement: an unloaded firearm or crossbow. The reaction loads the projectile for free, spending nothing from the Gunslinger's own ammunition, then Strikes the attacker. The enemy's ammunition special effects cannot be read from its attack, so a card note tells the GM to apply them.
3. **Fake Out.** Trigger before an AI ally's attack roll against a creature within the Gunslinger's first range increment. Requirement: a loaded firearm or crossbow. The Gunslinger rolls an attack against Aid's typical DC 15 (read from the pack's Aid action, which says the GM may adjust it; the module uses 15), with +1 circumstance if it has damaged that enemy with the same weapon since the start of its last turn. The result table is read from the pack's Aid action: a success gives the ally a +1 circumstance bonus to its attack roll, a critical success +2 (+3 if the Gunslinger is a master with the check, +4 if legendary), a critical failure a -1 penalty. Aid's "prepare to help" step is not modelled: Fake Out names the reaction itself, so the Gunslinger needs no preparatory action.
4. **Redirecting Shot.** Trigger after an AI ally's ranged miss that uses a thrown weapon or ammunition, with the ally willing, the Gunslinger seeing the target and the target within the first range increment of its weapon. Requirement: a loaded firearm or crossbow. The Gunslinger discharges the weapon, which empties it, and rolls a d20 that replaces the ally's roll. The attack is re-resolved with the new roll, ignoring bonuses from lesser and standard cover and the Concealed flat check, so a better roll can turn the miss into a hit and apply its damage.
5. **Scope.** Fake Out and Redirecting Shot act only on attacks the module rolls itself (AI-controlled allies). A player's attack rolled from the sheet has no hook, so those feats do not trigger on it.
6. **Display.** The cards name the trigger, the roll, the result and what changed.
7. **Left out.** Player-rolled ally attacks and the enemy's ammunition effects (a card note); the reporter files a human-sheet version if the owner wants it.

## Owner-review points

Re-resolving an ally's attack after the fact needs a seam in the module's Strike code, which the plan confirms. Instant Return's loaded projectile is free, a reading of "Interact to load the projectile".

## Testing

Instant Return is offered after a ranged miss against the Gunslinger with an unloaded weapon, loads the projectile without spending ammunition and Strikes the attacker. Fake Out is offered before an AI ally's attack on a target in the first range increment, rolls against DC 15 with the +1 when the Gunslinger damaged the target since its last turn, and applies the Aid result to the ally's roll. Redirecting Shot is offered after an AI ally's ranged miss, empties the weapon, replaces the roll with the Gunslinger's d20 and re-resolves ignoring cover and the Concealed flat check. None triggers on a player's sheet roll. A changed text disables each entry. Fixtures carry the live shape of attack contexts, firearm state and effects as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.

## Correction

An earlier version of this spec said DC 20. The pack's Aid action says the typical DC is 15; corrected on the planner's finding (PR #2575).
