# Choosing the +2 parry bonus from weapon facts (#3320)

Refs #3320, #3209, #3210, #3211, #3212. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-20-action-feat-choice-allowlists-design.md`.

## Texts (pf2e 8.7.2)

- Extravagant Parry (swashbuckler 1): "+1 circumstance bonus to AC until the start of your next turn, or a +2 circumstance bonus if you have a free hand or are wielding a weapon with the parry trait. You lose this circumstance bonus if you no longer meet this feat's requirement" (wielding one or more one-handed weapons).
- Twin Parry (shared class feat 4) and Twinned Defense (fighter, swashbuckler): "+1 circumstance bonus to AC until the start of your next turn, or +2 if either weapon has the parry trait", while wielding two melee weapons, one in each hand.
- Dueling Parry (fighter 2) already works: its own `AdjustModifier` rules set the +2 from a free hand; nothing to choose.

## The code today

The pack choices are numbers or strings (Extravagant Parry and Twinned Defense: `1` no, `2` yes; Twin Parry: `"no"`/`"yes"`). `scripts/feat-effect-choices.mjs` pins each to the always-correct "no" (+1) because the module cannot verify the facts, so the +2 is never granted. The four rows are `allow` in `tests/fixtures/stance-choice-review.json` with `allowedValues` `[1]` or `["no"]`.

## Design (owner approved 2026-12-26)

1. A new pure leaf `scripts/parry-bonus.mjs` with `parryBonusFor(actor, feat)` returning 2 or 1:
   - Extravagant Parry: 2 when the actor has a free hand (the same hands-held count the `handFree` predicate uses) or any wielded weapon carries the `parry` trait; otherwise 1.
   - Twin Parry and Twinned Defense: 2 when either wielded weapon carries the `parry` trait; otherwise 1.
2. An allow-list entry gains an optional `choiceFrom: "parryBonus"`. At offer time it resolves to exactly one allowed value, mapped to the pack's own shape (`1`/`2` or `"no"`/`"yes"`). The static `allowedChoices` stays as the fallback, so an unreadable actor still gets the safe +1.
3. The weapon facts are read from the live wielded weapons (`wieldedWeapons`, `scripts/firearm-state.mjs`) and their traits, never from the compendium.
4. Dueling Parry is unchanged; the ratchet record notes it was reviewed here.

My call, flagged for the owner: the choice is made once, when the effect is created, as a player picks Yes or No once. If the character changes weapons mid-round the effect is not re-evaluated; the system already enforces "you lose this bonus if you no longer meet the requirement" for the requirement itself, and a changed grip is a named limit.

## Left out

Re-evaluating the bonus when the grip changes mid-round.

## Plan Task 1

Read live which shape `traits` has on a wielded weapon (a Set on the derived item, an Array in `system.traits.value`) and confirm the hands-held count for a one-handed weapon plus an empty hand, and for a two-weapon grip.

## Tests (live-shaped)

Live characters with real weapon items (one with the parry trait, one without), held in one or both hands:

- Extravagant Parry: free hand gives 2; a parry weapon with a full grip gives 2; a non-parry weapon with both hands full gives 1;
- Twin Parry and both Twinned Defenses: two non-parry weapons give 1, either having parry gives 2, each mapped to the right value shape;
- an unreadable actor gives 1;
- the ratchet rows' `allowedValues` become the computed route.

## Architecture impact

A new leaf `scripts/parry-bonus.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

World reload (module code under `scripts/`).
