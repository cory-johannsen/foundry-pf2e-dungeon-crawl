# Inventive Offensive: keeping the AI's offer under the cap (#3611)

Refs #3611, #3360, #3364, #3334. Date 2026-12-21.

## What the pack and code say (pf2e 8.7.2)

- **Text:** add "one of the following weapon traits to a melee weapon you wield: deadly d6, disarm, nonlethal, shove, trip, versatile B, versatile P, or versatile S. You cannot add a trait that the weapon already has." At legendary Crafting you apply two traits. Only one weapon may be modified at a time. The pack effect has three ChoiceSets (weapon, first trait, second trait for rank 4).
- **How the count grows.** The offer is `weapon x first trait (x second trait at rank 4)`. One held weapon gives at most 7 or 8 entries, within `CHOICE_ENTRIES_PER_FEAT_CAP = 8`. Two held weapons give about 14 to 16; rank 4 gives pairs, 21 or more. Past the cap `combat-leaves-2.mjs:969` offers nothing at all.
- **The existing narrowing tool.** `allowedChoices` (per flag, object form from #3364) narrows a ChoiceSet's values and `restrictChoices` applies it. It is static, so it cannot pick a live weapon.
- **Why narrowing is rules-neutral.** The offer list is only what the AI considers; a player's own Inventive Offensive choice is untouched.

## Design (owner approved 2026-12-21)

1. **One weapon: the one the AI will Strike with.** The weapon dimension collapses to the primary held melee weapon, the one with the highest average Strike damage (the plan names the existing damage helper; ties go to the first held weapon). New row field `weaponPick: "primary"` in the allow-list entry, applied in `restrictChoices`. The effect allows only one modified weapon, so offering a second has no value.
2. **Narrow the traits statically.** `allowedChoices` for the trait flags: `deadly-d6`, `disarm`, `shove`, `trip`, `versatile-b`, `versatile-p`, `versatile-s`. **`nonlethal` is dropped from the offer (a specifier call):** a monster fighting to hurt gains nothing from a trait that only makes damage nonlethal. The weapon's own traits still filter the list (#3360's family rule): a weapon with `trip` loses `trip`, and one with a versatile trait loses the versatile entry it has.
3. **Rank 4: the top pairs by a reviewed preference order (a specifier call).** `traitPreference: ["deadly-d6", "trip", "disarm", "shove", "versatile-b", "versatile-p", "versatile-s"]` (damage first, then the maneuver traits, then damage-type changes). Pairs are unordered and unique, ranked by the sum of their positions, and the first `CHOICE_ENTRIES_PER_FEAT_CAP` are offered, so a hero with legendary Crafting always gets 8 entries, not zero.
4. **The cap stays at 8, with no paging.** It limits the AI's vocabulary for every feat and one feat should not enlarge it. The debug line for an over-cap feat stays.
5. **Review record.** The row in `tests/fixtures/stance-choice-review.json` records `weaponPick` and `traitPreference`; the ratchet test keeps them in step.

## Tests (live-shaped)

Live-shaped held weapons (`getRollOptions("item")` returning `item:melee` and `item:hands-held:1`) and a compendium-shaped one:

- Two held weapons offer only the primary one's traits.
- A single weapon offers seven or fewer traits and never `nonlethal`.
- A weapon with a `deadly` die already has `deadly-d6` removed by family.
- Rank 4 offers exactly 8 pairs in preference order with no duplicate pair.
- A feat over the cap with no `weaponPick` still offers nothing (the existing behaviour for other feats).

## Architecture impact

`scripts/feat-effect-choices.mjs` gains the two row fields and the pair ranking; no new module. Run `update-architecture-docs` only if its imports change.

## Deployment impact

World reload.
