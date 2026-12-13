# Paired Shots (#2276)

Refs #2276, stays open as the tracker. Left out of #1877 (`docs/superpowers/specs/2026-12-12-pistol-twirl-design.md`). Texts are from pf2e 8.7.2 (Gunslinger feats).

**Builds on:** #1390's firearm state (`scripts/firearm-state.mjs`: the reviewed `GUNSLINGER_FEATS` table, `wieldedWeapons`, `firearmFacts`) and the combine helpers of the player-side Flurry of Blows (`scripts/flurry-of-blows-logic.mjs`: `combineHits`, `buildCombinedDamageRoll`, #1718).

## Problem

Paired Shots (Gunslinger, level 4, 2 actions): "Requirements: you're wielding two weapons, each of which can be either a loaded one-handed firearm or loaded one-handed crossbow. Your shots hit simultaneously. Make two Strikes, one with each of your two ranged weapons, each using your current multiple attack penalty. Both Strikes must have the same target. If both attacks hit, combine their damage and then add any applicable effects from both weapons. You add any precision damage, only once, to the attack of your choice. Combine the damage from both Strikes and apply resistances and weaknesses only once. This counts as two attacks when calculating your multiple attack penalty." The Strike executor rolls and applies each Strike's damage separately.

## Approaches

1. **A reviewed entry combining the two Strikes through the existing combine helpers (chosen).**
2. Apply each Strike separately. Applies resistance twice, against the text. Rejected.

## Design

1. **The entry.** A reviewed entry in `GUNSLINGER_FEATS`, text-pinned with `verifiedText`; a changed text disables it. The cost is read from `system.actions.value`.
2. **Requirements.** Two wielded weapons, each a loaded one-handed firearm or crossbow, read through the firearm state, and a target within range of both.
3. **The Strikes.** Two ranged Strikes, one with each weapon, both against the same target, each at the Gunslinger's current multiple attack penalty (the second takes the same penalty as the first). The activity counts as two attacks, so the penalty rises two steps afterwards. Each Strike spends its own ammunition and follows its own misfire rules.
4. **The damage.** If both hit, the damage is combined into one instance per damage type with `combineHits` and `buildCombinedDamageRoll`, so resistances and weaknesses apply once to the combined damage. The effects of both weapons apply (their own riders, such as critical specialization or a rune's damage).
5. **Precision damage.** Added only once, to the attack of the Gunslinger's choice. The module adds it to a critical hit when there is one, since precision damage doubles on a critical hit, otherwise to the first Strike. A player Gunslinger gets the choice as a prompt.
6. **A miss.** If only one Strike hits, its damage applies on its own as an ordinary Strike. If neither hits nothing applies. Both ammunition are spent either way.
7. **Display.** The card names both weapons, each Strike's result, the combined damage, the precision choice and the resistance applied once.
8. **Left out.** Ostentatious Reload (left out in #1877's audit) and a two-handed or one-weapon use of the feat.

## Owner-review points

The precision choice favours a critical hit by default, a call the text leaves to the Gunslinger. The plan checks the combine helpers work with ranged strike data and the per-Strike critical state.

## Testing

Offered only with two loaded one-handed firearms or crossbows and a target in range of both. Both Strikes use the same penalty and the penalty rises two steps afterwards. When both hit, the damage combines once per type and a resistance is subtracted once; precision damage is added once, to a critical hit when there is one. One hit applies as an ordinary Strike; no hit applies nothing; ammunition is spent either way. A changed text disables the entry. Fixtures carry the live shape of wielded weapons, strike data and damage rolls as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
