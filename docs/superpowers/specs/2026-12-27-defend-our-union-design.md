# Defend Our Union: the reaction when a united companion is hit (#4089)

Refs #4089, #4015, #3985, #4077. Date 2026-12-27. Follows `docs/superpowers/specs/2026-12-27-unified-stance-united-companion-design.md` (the beast-lord table, where this feat was left as a separate ticket).

## Text (pf2e 8.7.2)

Defend Our Union (Beast Lord, level 16, reaction, trait `mythic`, prerequisite Beast Lord Dedication, no frequency, no Mythic Point cost): "Trigger: You and your companion are within 15 feet of each other, and a foe successfully Strikes your united companion. You can protect your companion from danger with a well-timed attack. You can immediately Stride toward the triggering enemy and can make a Strike against them if they would be in the first range increment of your ranged weapon or within your melee reach. If this Strike is successful, reduce the damage to your companion by your level, or twice your level if the Strike was a critical success."

## What the code gives, and the one obstacle

- The seam exists: `damageIncoming` (Shield Block, Energy Ward #3336) runs after a hit and before damage is applied and hands the reaction the roll's damage; reduction before application is the Shield Block ordering.
- The collector only gathers reactions for the creature being hit: `collectDefensiveReactionOptions(combat, target, ...)` takes `reactor = target`. Defend Our Union's reactor is the lord, so the seam needs a second pass that asks the target's united partner whether it reacts.
- Stride and Strike as a reaction has a pattern: `scripts/ally-reaction-grants.mjs` (#1949) strides with `strideByPosture` and Strikes at variant 0 through injected core functions; it is reused.
- The obstacle is #4077: pf2e refuses a Combatant for a minion-trait companion, and AI foes pick targets from `combat.combatants`, so for a real minion companion no AI foe can target it and the trigger only fires when a combatant exists for it (a GM-added one, or a player's hit). It is not fixed here: it is recorded as a named limit with #4077 as its owner, and the companion is resolved through its token (#4015's `unitedCompanionOf`) so the feat works as soon as #4077 lands.

## Design (owner approved 2026-12-27)

1. A new leaf `scripts/defend-our-union.mjs`: the feat is pinned by name and `descriptionHash`; a drifted text is ignored.
2. Trigger collection: the `damageIncoming` collector gains a partner pass. For a hit on a creature with a united partner, it asks whether the partner holds the pinned feat, has its reaction, is AI-controlled and standing, and passes #4015's `unitedCompanionWithin` check at 15 feet.
3. The reaction (my call, flagged): taken when a Strike is possible after the Stride (a foe in melee reach, or in the first range increment of a ready ranged weapon) and the hit has damage above 0. The lord Strides its full Speed toward the attacker with reactions suppressed, then Strikes at variant 0.
4. The reduction: a success reduces the pending damage by the lord's level, a critical success by twice the level, never below 0; a miss reduces nothing. The reaction is spent either way.
5. A player lord is never acted for (the module cannot); a note card says the reaction is available, as `ally-reaction-grants` does for players.

My calls, flagged for the owner: the offer policy is "a Strike is possible and damage is above 0" (the text gives no condition, and no smarter threshold is added); the `mythic` trait and the prerequisite do not matter to the AI since there is no Mythic Point spend.

## Left out

A hit by a spell or other non-Strike (the text says "Strikes"); a player lord; fixing minions having no Combatant (#4077).

## Depends on

#3985 (the pair), #4015 (`unitedCompanionOf`, `unitedCompanionWithin`) and #4077 for real minions.

## Plan Task 1 (live)

Read where `damageIncoming` hands the reaction the roll in the live shape; how a pending damage amount is reduced; whether the foe's attack can target a companion token with no combatant; and the live Stride-then-Strike primitives.

## Tests (live-shaped)

A live lord with the real feat and a live companion combatant, a live foe hit, real damage rolls:

- a hit on the companion within 15 feet triggers the lord's Stride and Strike;
- a success reduces the damage by the level and a critical success by twice the level;
- a miss reduces nothing but spends the reaction;
- a companion 20 feet away, a spent reaction, or no Strike possible offers nothing;
- a player lord gets a note and no action;
- a drifted feat text is ignored.

## Architecture impact

A new leaf `scripts/defend-our-union.mjs` and an extension of the `damageIncoming` collector; the plan refreshes `docs/architecture.md`.

## Deployment impact

World reload (module code under `scripts/`).
