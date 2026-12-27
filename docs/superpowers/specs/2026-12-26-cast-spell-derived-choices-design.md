# The cast spell's rank and damage type as derived choice values (#3337)

Refs #3337, #3214, #3146, #2225, #3335. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-20-choice-effect-code-groups-design.md` (group 3).

## What exists

#3146 stamps the caster with `lastSpellCast { round, turn, type, types }` on each spell-cast chat message (`scripts/arcane-cascade-type.mjs`), and `choicesFrom: "lastSpellCast"` narrows a ChoiceSet to that spell's types. Missing: the rank, the non-cantrip fact and a second narrowing mode. The three texts and effects were read (pf2e 8.7.2).

## Texts and derived values

| Feat | Text and effect | Derived values |
|---|---|---|
| Energy Ward (sorcerer 6, free, once per turn) | "Requirements: Your most recent action was to cast a non-cantrip spell that dealt energy damage. Until the start of your next turn, you gain resistance to one type of energy (acid, cold, electricity, fire, force, sonic, vitality, void) equal to 4 + the rank of the spell." Two ChoiceSets: the type (the eight energy types) and the rank (1 to 10). | The rank is derived from the stamp. The type is a free pick among the eight (the text does not tie it to the spell's type), so all eight are offered. |
| Energy Ablation (wizard 2, spellshape, 1 action) | "If your next action is to Cast a Spell that deals at least one type of energy damage, you gain resistance to an energy damage type of your choice equal to the spell's rank, until the end of your next turn. You get the resistance regardless of whether or not your spell dealt damage." ChoiceSets: type (`energyDamageTypes`), rank (`ranks`). | The rank is the rank of the spell cast next, unknown when the feat is used. The type is a free pick among the eight. |
| Bespell Strikes (oracle, sorcerer, wizard, free, once per turn) | "Requirements: Your most recent action was to cast a non-cantrip spell. One weapon or unarmed attack deals an extra 1d6 force damage until the end of your turn and gains your tradition's trait. If the spell dealt a different type of damage, the Strike deals this type of damage instead (or one type of your choice if the spell could deal multiple types)." ChoiceSets: the Strike, the damage type. | The type is derived: the spell's own damage types when it dealt any other than force, otherwise force. Unlike Arcane Cascade, force is not kept alongside a different type ("instead"). |

## Design (owner approved 2026-12-26)

1. Extend the stamp with `rank` (the rank cast at, heightened included) and `cantrip` (the spell has the cantrip trait), written by the same `stampSpellCast` hook. An older stamp without them reads as unknown and the feats are then not offered.
2. A derived rank source: `choicesFrom: "lastSpellCast"` gains `derive: { rank: true }`, resolving the rank ChoiceSet to exactly the stamp's rank, so Energy Ward offers 8 entries (one per type) with the rank fixed.
3. A second mode `choicesFrom: "lastSpellCastInstead"` for Bespell Strikes: the options are the spell's types excluding force when any other type exists, else force. The weapon set uses the primary-Strike pick (#3335 `weaponPick`).
4. Gates: Energy Ward and Bespell Strikes use #3335's `requiresLastActionCast` flag, with `nonCantrip` and (Energy Ward) `dealtEnergy`, checked against the stamp.
5. Energy Ablation is a spellshape and follows `scripts/spellshape-state.mjs`: using the feat records a pending modification, and the effect is created when the next spell is cast, with the stamp's rank and a free type pick (all eight), only if that spell deals energy damage. Plan Task 1 checks the machinery has a hook at cast time.

My call, flagged for the owner: Energy Ward's type is not limited to the spell's type, because the text lists all eight and calls the choice free. If the owner prefers tying it to the foes' damage types, that is a change here.

## Left out

Energy Ablation when the next action is not a spell cast (the spellshape lapses, as the text implies).

## Plan Task 1

Read live where a cast card carries the heightened rank and the cantrip trait (`message.item.rank`, the spell's cantrip trait) and confirm the spellshape machinery's cast-time hook.

## Tests (live-shaped)

Live casters with real spell items, cast cards and real stamps:

- the stamp records rank and cantrip;
- Energy Ward is refused after a cantrip or a non-energy spell and offered after a rank 3 fireball with resistance 7 and eight type entries;
- Bespell Strikes offers only the spell's non-force types, force after a force-only spell, and refuses a cantrip;
- Energy Ablation creates its effect only when the next cast deals energy damage;
- an old stamp without rank offers nothing;
- the ratchet record gains the three rows.

## Architecture impact

None expected (extensions in existing modules).

## Deployment impact

World reload (module code under `scripts/`).
