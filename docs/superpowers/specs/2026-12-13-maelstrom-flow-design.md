# Maelstrom Flow (#2242)

Refs #2242, stays open as the tracker. Left out of #1872 (`docs/superpowers/specs/2026-12-12-sustaining-steel-design.md`). Texts are from pf2e 8.7.2 (Magus feats).

**Builds on:** #2227's `improvised` and `unbreakable` item flags (`docs/superpowers/specs/2026-12-13-shattering-spellstrike-design.md`), the `MAGUS_FEATS` table, and the item frequency counter the module reads for once-per-period abilities.

## Problem

Maelstrom Flow (Magus, level 10, 1 action; once per hour): "Requirements: you're wielding an improvised weapon. You pour energy into an improvised weapon, speeding its destruction to grant it power. The overloaded energy grants your improvised weapon the effect of the astral, corrosive, extending, or frost rune for 1 minute, after which the item is destroyed. If the item has a Hardness greater than your level, or if it's an artifact, cursed item, or other item that's difficult to break or destroy, it is not destroyed, and this ability only lasts until the end of your turn. This effect doesn't count against the number of property runes a weapon can have based on its potency rune, but a given weapon can only have one application of Maelstrom Flow at a time." The module has no improvised-weapon concept; #2227 adds one as an item flag.

## Approaches

1. **An `AdjustStrike` rule-element effect adding the chosen property rune (chosen).** The system's own strike and damage handling does the work.
2. Edit the item's rune fields directly. Counts against the rune limit and must be undone by hand. Rejected.

## Design

1. **The entry.** A reviewed `MAGUS_FEATS` entry pinned by name and description hash; a changed text disables it. The cost is read from `system.actions.value`; the once-per-hour limit is the item's own frequency counter.
2. **Offering.** The Magus wields a weapon flagged `improvised` (set by the GM or the owning player, per #2227) that does not already carry a Maelstrom Flow effect. Four candidates, one per rune: astral, corrosive, extending, frost.
3. **The effect.** An effect on the Magus with an `AdjustStrike` rule element adding the chosen property rune to the improvised weapon, lasting one minute (ten rounds) of world time. The rune does not count against the weapon's rune limit, and a weapon has at most one application at a time.
4. **The end.** When the minute ends, the weapon is destroyed (deleted from the actor). If its Hardness is greater than the Magus's level, or it carries the `unbreakable` flag (artifact, cursed, or otherwise hard to break), it is not destroyed and the effect lasts only until the end of the Magus's turn. The card says which applied.
5. **Left out.** Statistics for improvised weapons and rune choice by the target's traits (the model picks among the four candidates by the usual scoring); filed by the reporter if the owner wants them.

## Owner-review points

The destroy step uses world time, so a weapon is only destroyed while the world clock runs. The plan checks the `AdjustStrike` rune addition is read by the AI's strike damage, with live-shape fixtures.

## Testing

Not offered without an `improvised` weapon, with an existing application, or after use within the hour; four candidates otherwise. Applying one adds the rune to the weapon's strike without touching its rune fields; the weapon is destroyed after one minute; Hardness above the Magus's level or `unbreakable` means no destruction and the effect ends at the end of the turn. A changed text disables the entry. Fixtures carry the live shape of item flags, effects and the frequency counter as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
