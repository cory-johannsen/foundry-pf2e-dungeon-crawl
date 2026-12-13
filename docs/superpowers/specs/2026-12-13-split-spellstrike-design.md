# Split Spellstrike (#2246)

Refs #2246, stays open as the tracker. Left out of #1873 (`docs/superpowers/specs/2026-12-12-double-spellstrike-design.md`). Texts are from pf2e 8.7.2 (Magus feats). Shares the multi-target spell rule with #2241 (`docs/superpowers/specs/2026-12-13-whirlwind-spell-design.md`).

**Builds on:** #1389's Spellstrike (`scripts/spellstrike.mjs`, the text-pinned `MAGUS_FEATS` table, `spellstrikeEligibleSpell`), the Spell Swipe two-Strike precedent, and the cast-rank target reader the #2241 plan adds (`spellMaxTargets(spell, rank)`).

## Problem

Split Spellstrike (Magus, level 10, 2 actions): "Requirements: you're wielding two melee weapons, each in a different hand, and your Spellstrike is charged. Make a Spellstrike with a spell that can target at least 2 creatures or that has an area. You can make two melee Strikes instead of one, but each must be made with a different weapon and target a different creature. Increase your multiple attack penalty normally after each Strike rather than increasing it for Spellstrike as a whole. If you're in Arcane Cascade, you can apply twofold tine's extra benefit between the two Strikes." `spellstrikeEligibleSpell` rejects every area spell and the module does not check for two weapons.

## Approaches

1. **Spells that name 2 or more targets, no area spells, shared eligibility change with #2241 (chosen).**
2. Include area spells now. Needs Expansive Spellstrike's placement rule, not modelled. Rejected.

## Design

1. **The entry.** A reviewed `MAGUS_FEATS` entry, text-pinned with `verifiedText`; a changed text disables it. The cost is read from `system.actions.value`.
2. **Offering.** Two melee weapons, one in each hand, and a charged Spellstrike. The spell names a number of targets of 2 or more, read from its target text at the cast rank through `spellMaxTargets`; an unreadable text is not offered. Two enemies must be within reach of the two weapons.
3. **The Strikes.** Two melee Strikes instead of one, each with a different weapon against a different creature. The multiple attack penalty increases normally after each Strike, so the second Strike takes the next penalty step, unlike a normal Spellstrike.
4. **The spell.** One cast, one slot and one Spellstrike charge. The effect reaches each foe a Strike hits, up to the spell's maximum targets, through the existing single-target executor run once per hit foe, with the attack roll or save per foe.
5. **Shared change with #2241.** Both feats need the multi-target eligibility rule; whichever plan lands first adds the shared helper and the other imports it.
6. **Display.** The card names both weapons, both foes, which Strikes hit and which foes the spell affected.
7. **Twofold tine.** The module does not model it, so a card note tells the GM it may apply in Arcane Cascade; nothing changes automatically.
8. **Left out.** Area spells (until Expansive Spellstrike is modelled) and twofold tine's extra damage; filed by the reporter if the owner wants them.

## Owner-review points

Twofold tine is a GM note only. The plan checks how a live actor identifies a weapon held in each hand.

## Testing

Offered only with two melee weapons in different hands, a charged Spellstrike, a spell naming 2 or more targets at its cast rank and two enemies in reach. The two Strikes use different weapons and creatures and the penalty rises after each. One slot and one charge are spent; the effect reaches each hit foe up to the maximum. Area spells and unreadable texts are not offered. A changed text disables the entry. Fixtures carry the live shape of held weapons, spell target text at heightened ranks and the charge as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
