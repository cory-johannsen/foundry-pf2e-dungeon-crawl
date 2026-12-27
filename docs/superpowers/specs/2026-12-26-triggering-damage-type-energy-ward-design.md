# The triggering damage type as a derived choice value: Energy Ward (monster) (#3336)

Refs #3336, #3214, #3337, #991. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-20-choice-effect-code-groups-design.md` (group 3).

## Text (pf2e 8.7.2)

The monster Energy Ward belongs to one creature, the Facetbound Cascader (level 16, Blood Lords). Reaction: "Trigger: The facetbound cascader would take acid, cold, electricity, fire, or poison damage. Effect: The cascader gains resistance 15 to the triggering damage, replacing any other resistance gained from this ability. Most facetbound cascaders begin combat with resistance 15 to cold." Its bestiary effect (`bestiary-effects/effect-energy-ward`) has one `ChoiceSet` (acid, cold, electricity, fire, poison), a `Resistance` of 15 to the chosen type, and 4d10 extra damage of that type on its Strikes. The ChoiceSet value is the type of the damage about to hit: a fact of the incoming hit, not a free pick. The sorcerer feat of the same name is #3337, a different source.

## The code today

A pre-damage reaction seam exists, `damageIncoming` (used by Shield Block, with the roll's damage types from `damageRollTypes`), and a reviewed reaction override table (`scripts/npc-reaction-overrides.mjs`, hash-pinned). Nothing derives a choice from the incoming roll.

## Design (owner approved 2026-12-26)

1. A reviewed reaction row for the Cascader's Energy Ward in the override table, pinned by `descriptionHash`, on `damageIncoming`, with a new closed resolve kind `resistTriggeringType`. The row lists the five allowed types and the resistance (15).
2. The derived choice: a pure `triggeringEnergyType(damageTypes, allowed, amounts)` in a new leaf `scripts/triggering-damage-type.mjs`, returning the allowed type present on the incoming roll. The reaction is not offered when none of the five is on the roll.
3. The effect is created from the bestiary effect before the damage is applied, so the resistance applies to the very hit that triggered it (the Shield Block ordering). The pick is baked into the rule's own `selection` (the #991 mechanism); any earlier Energy Ward effect on the actor is deleted first ("replacing any other resistance gained from this ability").
4. Start of combat: the Cascader begins with the effect set to cold, applied by the combat-start step for hash-pinned self-effects.
5. The extra 4d10 on its Strikes is the effect's own `DamageDice` rule; nothing is built for it.
6. One reaction per round, as for every reaction row.

My call, flagged for the owner: with more than one allowed type on the roll (fire plus poison) the ward takes the type with the larger damage on the roll, ties by the order in the text; an allowed type plus a non-listed one (fire plus slashing) picks the allowed one. RAW says only "the triggering damage".

## Left out

The sorcerer feat (#3337); other creatures that may gain the effect from a different source.

## Plan Task 1

Confirm `damageIncoming` hands the roll's damage types and amounts in the live shape, that the resistance reaches the same hit, and how the combat-start self-effect step is registered.

## Tests (live-shaped)

A live Cascader NPC with the real ability and effect items, and real damage rolls through `applyDamage`:

- a fire hit creates the effect set to fire and the hit is reduced by 15;
- a second hit of cold replaces it;
- a slashing-only hit does not offer the reaction;
- a fire-plus-poison roll picks by the larger amount;
- combat start applies cold;
- a changed description disables the row.

## Architecture impact

A new leaf `scripts/triggering-damage-type.mjs` and a row; the plan refreshes `docs/architecture.md`.

## Deployment impact

World reload (module code under `scripts/`).
