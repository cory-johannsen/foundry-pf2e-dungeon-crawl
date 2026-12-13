# Siegebreaker and Blast Tackle (#2284)

Refs #2284, stays open as the tracker. Left out of #1879 (`docs/superpowers/specs/2026-12-12-gunslinger-shot-modifier-feats-design.md`). Texts are from pf2e 8.7.2 (`actions/class/gunslinger/siegebreaker.json`, `feats/class/gunslinger/level-14/blast-tackle.json`; the pack's `Effect: Siegebreaker`).

**Builds on:** #1390's firearm state (`scripts/firearm-state.mjs`: `GUNSLINGER_FEATS`, `firearmFacts`), the module's Stride-and-Strike plan, its Grapple code, damage riders, and the Hardness handling in `scripts/equipment-damage.mjs`.

## Problem

**Siegebreaker** (Gunslinger class action, 2 actions; requires a firearm with the kickback or scatter trait, or a two-handed crossbow): "Leap or Stride, then make a Strike with the required weapon against an adjacent target. This Strike deals an additional 3d8 bludgeoning damage and ignores 10 points of the target's Hardness (if any), or of their shield's Hardness if the target uses Shield Block. After the Strike, you become Immobilized and position the weapon defensively as the parry trait, gaining a +1 circumstance bonus to AC (or +2 if the weapon has the parry trait). Both effects last until the start of your next turn. If a force would move you while you're immobilized in this way, it must succeed at an appropriate check against your class DC."

**Blast Tackle** (Gunslinger level 14 feat, 2 actions; requires a two-handed crossbow, or a firearm with the kickback or scatter trait): "Attempt to Grapple; if you're wielding your weapon in both hands, you Release one hand to do so. If your Grapple succeeds, you can immediately Strike the target of the Grapple with the required weapon, even if it's a two-handed weapon you're holding in one hand. This Strike deals an additional 3d6 precision damage. As long as the creature remains Grabbed or Restrained, you can use just one hand to reload the weapon and Strike that creature with it."

The module's Strike executor does not chain a Strike to a movement or a Grapple with a rider and a stance afterwards.

## Approaches

1. **Model both, leave the per-hand reload and the class DC check out (chosen).**
2. Siegebreaker only. Blast Tackle reuses the same Grapple and Strike machinery. Rejected.

## Design

1. **The entries.** Reviewed entries beside each other in `GUNSLINGER_FEATS`, text-pinned with `verifiedText`; a changed text disables each. Costs are read from `system.actions.value` (2 each). Requirements read the weapon's traits through the firearm state.
2. **Siegebreaker's move.** A Stride or Leap, then a Strike against an adjacent target, through the Stride-and-Strike plan. The model picks the target. The Strike adds 3d8 bludgeoning as a damage rider and ignores 10 Hardness through the existing Hardness handling, which only matters against objects and shields.
3. **Siegebreaker's stance.** After the Strike the Gunslinger is Immobilized and gains +1 circumstance AC (+2 with the parry trait) until the start of its next turn, through an effect with a rule element. A forced move needing a class DC check is a card note.
4. **Blast Tackle's Grapple.** An Athletics Grapple against the target's Fortitude DC through the module's Grapple code. Releasing a hand is a card note, since the module does not track hands. On a success, an immediate Strike with the required weapon against the grappled creature with an extra 3d6 precision damage (doubled on a critical hit). A failed Grapple ends the activity.
5. **Left out.** Blast Tackle's one-hand reload and Strike while the creature stays Grabbed or Restrained and the class DC check against forced movement, which the module cannot model without per-hand tracking; filed by the reporter if the owner wants them.
6. **Display.** The card names the move or Grapple, the Strike's result, the extra damage and the effect applied.

## Owner-review points

The Hardness bypass matters only against objects and shields, so it is a note in most fights. The plan checks that the Stride-and-Strike plan and the Grapple code can be chained with a damage rider.

## Testing

Siegebreaker is offered only with a kickback or scatter firearm or a two-handed crossbow and an adjacent target after the move; the Strike adds 3d8 bludgeoning and bypasses 10 Hardness; afterwards the Gunslinger is Immobilized with +1 circumstance AC (+2 with parry) until its next turn. Blast Tackle Grapples, and on a success Strikes the grappled creature with an extra 3d6 precision damage, doubled on a critical hit; a failed Grapple ends it. A changed text disables each entry. Fixtures carry the live shape of weapon traits, effects and grab records as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
