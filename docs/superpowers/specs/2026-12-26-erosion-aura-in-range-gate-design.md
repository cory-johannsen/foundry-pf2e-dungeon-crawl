# Erosion Aura: a separate in-range gate for the turn-start damage (#3730)

Refs #3730, #3636, #3635, #979, #2388. Date 2026-12-26.

## What exists today

- `applyErosionAuraTurnStart` (`scripts/dungeon-combat.mjs`, ~line 6796) gates each aura's turn-start save and damage with `if (!auraHardnessReduction(combat, bearer, creature, aura.radiusFeet)) continue;`.
- `auraHardnessReduction` (`scripts/strike-equipment-riders.mjs`, ~line 300) returns the aura text's parsed reduction (#3636) inside the radius, else 0, and also 0 when the text states no readable number. One function therefore answers both "is the target in range" and "what is the reduction": an aura with an unreadable number loses its turn-start damage too.
- Impact today: none on real pack text (Guthallath 10, Numerian Guthallah 10, Avatar of Yig 15 all read). The GM is whispered once per unreadable aura (`noteUnreadableReduction`).

## Design (owner approved 2026-12-26): a separate in-range predicate

1. **`auraInRange(combat, bearer, target, radiusFeet)`** in `scripts/strike-equipment-riders.mjs`, beside the function it splits from. Boolean: both tokens exist, the bearer is not defeated, and the footprint-aware `gapSquares` is within `floor(radiusFeet / grid distance)` squares (the measurement `auraHardnessReduction` makes today).
2. **`auraHardnessReduction` is rewritten on top of it:** the parsed number when `auraInRange` holds, else 0. Its behaviour does not change.
3. **Call-through only in the frozen file (#2388).** Line 6796 becomes `if (!auraInRange(combat, bearer, creature, aura.radiusFeet)) continue;` and the name is added to the existing import from `strike-equipment-riders.mjs`. Nothing else in `dungeon-combat.mjs` changes. The implementing PR runs the source-pin tests that read that file.
4. **Result.** An aura with an unreadable reduction still rolls its save and damage at turn start for a creature in range, applies no resistance or Hardness reduction, and the existing one-time GM whisper still fires.
5. **Left out:** the radius default and the reduction parse.

## Tests (live-shaped)

The real Guthallath and Avatar of Yig Erosion Aura items on unlinked actors.

- In range and out of range give true and false from `auraInRange`.
- `auraHardnessReduction` returns 10 or 15 in range and 0 out of range, as before.
- A copy of the aura with no readable number: `auraInRange` true (damage runs), reduction 0.
- A defeated bearer gives false.
- A large footprint at the radius edge gives the same result as today.

## Architecture impact

None (no import changes beyond a name on an existing import).

## Deployment impact

World reload.
