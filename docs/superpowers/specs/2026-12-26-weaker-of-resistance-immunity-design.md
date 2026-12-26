# A per-use "weaker of resistance or immunity" damage override (#3726)

Refs #3726, #3649, #3653, #3329, #1052, #979, #3481. Date 2026-12-26.

## What exists today

- Pack text (Black Powder Crew and the glossary Naval Crew, Pistol Salvo): 7d4 piercing in a 10-ft burst within 40 feet, Reflex DC 23 basic; "Each creature uses the weaker of its resistance or immunity to piercing or bludgeoning damage, and any that critically fails its save takes an additional 10 piercing damage after doubling." Frequency once per 10 minutes; at 2 or fewer segments the area is 5 ft. No other creature carries this sentence.
- The extra 10 piercing after doubling is already in the failure-riders spec (#3649); the `PT10M` frequency is in the frequency spec (#3653); the 5-ft shrink is in the alternative-areas spec. The only gap is the override.
- `scripts/iwr-adjustments.mjs` (#979/#1052) holds temporary IWR adjustments (auras, timed entries) applied by edit-in-place at the `applyDamage` seam (`withIwrAdjustments`, `applyViewAdjustments`). #3329 (Propel Sphere) added the per-use path: a one-shot `pf2edcIwr` key (`IWR_ARGS_KEY`, `reaction-intercept.mjs`) sent with the damage call, read by the wrapper and stripped before pf2e sees the args; `isDamageWrapperInstalled` reports whether the wrapper exists.

## Design (owner approved 2026-12-26)

1. **A new adjustment kind `weakerOf`** in `iwr-adjustments.mjs`, with `types: ["piercing","bludgeoning"]`. `applyViewAdjustments` handles it per listed type: a creature with both a resistance and an immunity to the type has the immunity removed for that call, so the resistance applies. A creature with only one of the two keeps it (the text chooses between two protections and grants none the creature lacks); a creature with neither is unchanged. Weaknesses are untouched. **Plan Task 1** checks how pf2e's `applyIWR` matches a `physical` resistance against piercing and bludgeoning, so the "has a resistance to the type" test uses the same match.
2. **Per use, not persistent.** The basic-burst row carries `iwr: { weakerOf: ["piercing","bludgeoning"] }`. The executor sends it in the one-shot `pf2edcIwr` key on that burst's base damage call, as Propel Sphere does. The 10 extra piercing is the rider's own damage and follows the rider rules.
3. **Missing wrapper.** If `isDamageWrapperInstalled` is false the row falls back to a GM whisper ("apply the weaker of the resistance or immunity by hand") and applies no damage that ignores the text.
4. **A one-line change report** via the existing `describeChanges` path: "Pistol Salvo used the Goblin's resistance 5, not its immunity".
5. **Left out:** a persistent weaker-of effect, and any change to weaknesses.

## Tests (live-shaped)

The real Black Powder Crew and glossary Naval Crew on unlinked actors, with the prepared `attributes` IWR arrays as the system builds them (class instances).

- Both a piercing resistance and a piercing immunity: damage minus the resistance. A bludgeoning-only case works the same way.
- Only an immunity: still immune. Only a resistance: unchanged.
- The arrays are restored after the call.
- A missing wrapper gives the whisper and no damage.
- Changed Pistol Salvo text keeps the row disabled.

## Architecture impact

`iwr-adjustments.mjs` gains a kind; the basic-burst executor imports the `pf2edcIwr` key. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
