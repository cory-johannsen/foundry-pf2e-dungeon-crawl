# Arcane Shroud (#2240)

Refs #2240, stays open as the tracker. Left out of #1872 (`docs/superpowers/specs/2026-12-12-sustaining-steel-design.md`). Texts are from pf2e 8.7.2 (Magus feats).

**Builds on:** `inArcaneCascade` (`scripts/sustaining-steel.mjs`), the generic own-event trigger of #2166 (`docs/superpowers/specs/2026-12-12-turn-start-feat-trigger-design.md`), the module's self-effect path, and the item-flag pattern used for improvised weapons in #2227.

## Problem

Arcane Shroud (Magus, level 14, no action; concentrate, magus): "When you take this feat, choose three of False Vitality, Fleet Step, Invisibility, Mountain Resilience, Resist Energy and See the Unseen. When you use Arcane Cascade, choose one of the spells you selected. You're affected by this aftereffect spell until the end of your next turn, though it ends early if the stance ends or another circumstance ends it (such as taking a hostile action while invisible). If you're 18th level or higher, a False Vitality or Resist Energy from Arcane Shroud is heightened to 4th rank. Special: you can select this feat a second time to add the remaining spells to your set of choices." The feat has no rule elements, so Foundry records no choice, and the module has no hook on entering the stance.

## Approaches

1. **A module flag on the feat item listing the chosen spells (chosen).** A stat block records only that the creature has the feat; there is nothing else to read.
2. Offer all six spells. Ignores "choose three". Rejected.
3. Offer the first three alphabetically. An invented rule. Rejected.

## Design

1. **The feat.** A reviewed entry pinned by name and description hash; a changed text disables it.
2. **The chosen spells.** A module flag `arcaneShroudChoices` on the feat item lists up to three spell slugs from the six; a second selection adds the remaining three, so the list can hold six. The GM or the player who owns the feat sets it; the module never does. With no flag or an empty list the aftereffect is not offered and the audit says why.
3. **The trigger.** Using Arcane Cascade offers the aftereffect as a choice among the flagged spells. It is not an action; it rides on the stance entry through the #2166 own-event trigger, firing on stance entry in the same turn. The model picks one spell from the flagged list; a player Magus gets the same choice as a prompt.
4. **The effect.** The spell's own effect from the compendium is applied to the Magus through the existing self-effect path, lasting until the end of the Magus's next turn. False Vitality and Resist Energy are heightened to 4th rank at level 18 or higher, otherwise the spell's base rank. No slot is spent.
5. **Ending early.** The effect ends when the stance ends. Invisibility also ends on a hostile action, as the text says. Where the module already ends an effect for a given reason it reuses that path; the stance is the one new end condition, through `inArcaneCascade` at the Magus's turn boundaries and on stance removal.
6. **Display.** The card names the spell chosen, its rank and its end time.
7. **Left out.** A prompt for choosing the three spells when taking the feat and any change to how character feats are chosen; filed by the reporter if the owner wants them.

## Owner-review points

The flag is honour-system. The plan checks each of the six spell effects exists as a compendium effect and notes any that need a hand-built stand-in.

## Testing

Not offered with no flag or an empty list; offered with the flagged spells only. Entering the stance offers the choice and applies the chosen effect until the end of the Magus's next turn; heightened to 4th rank at level 18 for False Vitality and Resist Energy; no slot spent. The effect ends when the stance ends; Invisibility ends on a hostile action. A changed text disables the entry. Fixtures carry the live shape of the feat flag, effects and the stance effect as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
