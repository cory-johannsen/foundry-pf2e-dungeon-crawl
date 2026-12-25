# Basic-save bursts with a rider or an unparsed sentence (#3647)

Refs #3647, #3481, #3649. Date 2026-12-25.

## What the 16 texts say (pf2e 8.7.2)

| Rider | Texts | Pack wording |
|---|---|---|
| Recharge | Black Water Breath (4 texts), Crystal Burst (3), Steel Lightning Breath (4) | "can't use X again for 1d4 rounds" |
| Extinguish | Black Water Breath (same 4) | "All non-magical fire in the radius is extinguished." |
| Hidden bonus | Longbow Barrage (Woodland Scouts) | "If the scouts are Hidden or undetected, this deals an additional 2d6 precision damage." |
| Range bonus | Storm of Daggers (Charau-ka Shrieker Crew) | "The range increases by 15 feet if the charau-ka are above their targets." |
| Move after | Sharpened Advance (Xulgath Ravening) | "then the troop either Steps or Strides up to 15 feet toward the area they attacked" |
| Terrain and condition | Take Root (Lomori Sprout) | Immobilized until it Escapes on a failure; difficult terrain for 1 minute, after which creatures still immobilized automatically Escape |
| Exposure | Acid Rain (Dezullon Thicket) | "exposing any creature struck to amnesia venom" |

## What the code already has

- The `abilityRecharge` combat flag (`isAbilityRecharged`), the store breath weapons use.
- The detection matrix: `stateFor(combat flag "detection", userId, targetId)` gives hidden, undetected or unnoticed per pair.
- The `step` / `move` helpers, which already do "Stride toward a point".
- No amnesia venom row in `data/npc-afflictions.json`.

## Design (owner approved 2026-12-25): 14 of 16 texts covered, 2 stay GM cards

1. **Recharge (11 texts).** Row field `recharge: { dice: "1d4" }`. On use the module rolls the dice and writes the rounds into the `abilityRecharge` store; the offer is gated on `isAbilityRecharged`.
2. **Extinguish (4 texts; specifier call).** The module has no model of magical versus non-magical fire. The row carries `gmNote: "extinguishFire"`: the use posts a GM-only whisper naming the burst's radius and centre. Damage, save and recharge are automated; the GM extinguishes the fire. Recorded in the row's reviewer note.
3. **Hidden bonus (1 text).** A damage line `{ formula: "2d6", precision: true, when: "userHiddenFromTarget" }`, applied per target when the scouts' detection state toward that target is hidden, undetected or unnoticed. The type is the attack's (piercing), since the text names none and precision damage takes the attack's type. It rolls inside the one basic-save roll.
4. **Range bonus (1 text).** `rangeBonus: { feet: 15, when: "userAbove" }`: 45 ft instead of 30 when the crew's token elevation is above the chosen target's, read at offer time. The plan reads the live elevation shape first.
5. **Move after (1 text).** `after: { move: { feet: 15, toward: "burstCenter" } }`: the troop Strides up to 15 ft toward the burst centre, even when the burst hits nothing. "Steps or Strides up to 15 feet" is one Stride of up to 15 ft, since a Step is a 5-ft Stride.
6. **Left as GM cards (2 texts; explicit decisions).**
   - **Take Root** needs the Immobilized-until-Escape failure outcome (the #3649 category) and a timed difficult-terrain area (no module capability).
   - **Acid Rain** needs a reviewed affliction row for amnesia venom.
   - The reporter is asked to ticket the timed difficult-terrain area and the amnesia venom row; Take Root is revisited after #3649's spec.
7. **Audit and rows.** `tools/audit-basic-burst-saves.mjs` moves the 14 texts to covered; the rows go in `data/npc-basic-burst-saves.json`, each pinned by `descriptionHash`. A changed text disables its row.

## Tests (live-shaped)

An unlinked Sea Dragon (Young), a Woodland Scouts troop and a Shrieker Crew from the real pack items:

- After a use the recharging ability is not offered; it returns after the rolled rounds.
- The extinguish whisper goes to the GM only, with the radius and centre.
- The 2d6 precision applies only to targets the scouts are hidden from.
- The range is 45 ft only when the crew is above the target.
- The Stride after the burst moves the troop toward the centre, up to 15 ft.
- A changed pack text disables the row; Take Root and Acid Rain stay cards.

## Architecture impact

`scripts/npc-basic-burst.mjs` and its executor gain the five fields, reusing the recharge store, the detection matrix and the move helper. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
