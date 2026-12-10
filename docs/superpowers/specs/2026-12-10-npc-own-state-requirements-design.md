# NPC own-state requirements: parries, Chug, No Retreat, Overtake Soul (#1686)

Refs #1686, stays open as the tracker. Capability ticket split from #1586 (`docs/superpowers/specs/2026-12-04-requirement-predicate-screen-design.md`).

**Depends on:** `npcSelfRequirementHolds` (`scripts/dungeon-combat.mjs`) and the self-effect, save-outcome and frequency machinery.

## Scope

Dueling Dance (Vorens), Aldori Parry (Jamandi Aldori), Twin Parry (4 texts, 3 rows), Chug (Crooked Coffin Brewer), No Retreat (Dark Talon Kobold) and Overtake Soul (Agent of the Gray Queen). Aldori Parry's Thisnabel texts have no requirement line and are unaffected. The ticket's description of Devour Soul as "no attack action" was wrong: Overtake Soul has that requirement, Devour Soul needs a trapped soul.

## Approaches

1. **The buildable abilities on the existing machinery, with the parry lifecycle; the rest listed (chosen).**
2. Predicates and the simplest effects only (Dueling Dance, No Retreat, Chug), ticketing the parries and Overtake Soul. Leaves the parry lifecycle and save outcome, which make most rows playable, undone. Rejected.

## Design

1. **New predicates**, added to the closed set, reading the actor's own sheet: `wieldingTwoMelee` (two melee weapons, one in each hand); `oneHandedWeaponHandFree` (one one-handed melee weapon, other hand free; the Aldori variant combines the existing named-weapon check "only an Aldori dueling sword" with `handFree`); `hpBelow` with a threshold and optional `enemyAdjacent` (No Retreat); `noAttackActionThisTurn` (reads the turn state for any action with the attack trait; the plan confirms the turn state records traits and adds that if it does not).
2. **Effects.** Reviewed entries pinned by `descriptionHash`, applying the compendium effects. Dueling Dance and Aldori Parry: +2 circumstance AC until the start of the creature's next turn. Twin Parry: +1 circumstance AC, or +2 if either wielded weapon has the parry trait (the two compendium effects chosen at use), until the start of its next turn. Chug: the compendium effect for 1 minute (+2 item bonus to Athletics, damage rolls and saves against fear, and Clumsy); the text does not consume the flagon, so neither does the module. No Retreat: regains 2d6, once per day, gated on fewer than 12 HP and an adjacent enemy. Overtake Soul: targets a living creature the user has Grabbed, offered only before any attack-trait action this turn; the target makes a Fortitude DC 39 save (incapacitation) and on a failure dies, and the user gains 10 temporary HP.
3. **Parry lifecycle.** The parry effects end when the requirement stops holding. A hook on item equip and unequip (the module already uses these for other restrictions) re-checks the creature's parry effects; if the weapon setup no longer matches, it removes the effect and posts a line. Twin Parry's parry-trait bonus is re-evaluated, so losing the parry weapon drops it to +1 or removes it. Dueling Dance has no "as long as" clause and lasts until the next turn as written.
4. **Left out and listed.** One for All (an adjacent-ally aura with stacking bonuses; pointer on #1590); Restore My Masterpiece (a willing aberration or modified creature; pointer on #1759); Commanding Draw (draw and Strike with fortune, once per hour); Black Cat Curse (a persisting curse with hourly new saves); Devour Soul (9 texts; needs a trapped soul, which the module has no state for); Consume Stone (needs Cling on unworked stone and leaves difficult terrain). Devour Soul and Consume Stone are recorded as never offered.
5. **Audit.** Modeled rows move to modeled; left-out rows stay listed with their reasons.

## Testing

Each predicate is true and false for the right setups (two melee weapons, one-handed with a free hand, a shield, a ranged weapon, HP at and below the threshold, with and without an adjacent enemy, before and after an attack-trait action); each effect applies the right bonus and duration and Twin Parry picks +1 or +2 by the parry trait; unequipping a weapon ends the parry effect and an unrelated item change does nothing; Overtake Soul is offered only against a grabbed living creature and before an attack action, and a failed save kills it and gives 10 temporary HP; No Retreat respects once per day; the hash pins and audit fixture pass.

## Architecture impact

None expected: edits to existing files and a data table.

## Deployment impact

None.
