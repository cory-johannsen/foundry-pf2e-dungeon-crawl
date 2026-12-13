# Shattering Spellstrike (#2227)

Refs #2227, stays open as the tracker. Left out of #1871 (`docs/superpowers/specs/2026-12-12-devastating-and-overwhelming-spellstrike-design.md`). Texts are from pf2e 8.7.2.

**Builds on:** #1389's Spellstrike (`scripts/spellstrike.mjs`, the text-pinned `MAGUS_FEATS` table) and `arcaneCascadeBonus`'s stance reader (#1871).

## Problem

Shattering Spellstrike (Magus, level 4, 2 actions; force, magus): "Requirements: you're in Arcane Cascade stance and wielding an improvised weapon. Make a Spellstrike against a target with your improvised weapon. If the attack hits, it deals an additional 2d6 force damage as your improvised weapon breaks. If the spell used wasn't a cantrip or focus spell, increase this additional damage by the spell's rank. If the item has a Hardness greater than your level, or if it's an artifact, cursed item, or other item that's difficult to break or destroy, it doesn't break and you don't deal additional damage." The module does not model improvised weapons, and PF2e has no "improvised" item field.

## Approaches

1. **A module flag `improvised` on the held weapon, set by the GM or the owning player (chosen).** The owner's addition: the player can set it because they picked up the item. Foundry already lets a player edit flags on items they own, so no permission code is needed.
2. Infer it from the item (category or price). A guess the rules do not make. Rejected.
3. Leave the entry out. The ticket asks for it. Rejected.

## Design

1. **The entry.** A reviewed entry in `MAGUS_FEATS`, text-pinned with `verifiedText`; a changed text disables it. The cost is read from `system.actions.value`.
2. **The flag.** `improvised: true` on the held weapon item, set by the GM or the player who owns the item (a small toggle on the item's sheet header, or its flags). The module never sets it; a weapon without it is not improvised.
3. **Offering.** In the Arcane Cascade stance (the #1871 reader), wielding an `improvised` weapon, a charged Spellstrike, a legal spell and a target in reach; not offered otherwise.
4. **The cast.** A Spellstrike with the improvised weapon through the existing executor, so the charge, MAP and the slot are handled as today.
5. **The break.** On a hit the weapon breaks and the Spellstrike deals an additional 2d6 force damage, plus the spell's rank for a non-cantrip, non-focus spell. The weapon is deleted from the actor.
6. **No break.** If the weapon's Hardness is greater than the Magus's level, or it carries a second flag `unbreakable` (artifact, cursed, or otherwise hard to break), it does not break and the extra damage is not dealt; the card says why. The Spellstrike's own damage still applies.
7. **A miss.** The weapon is not broken and no extra damage is dealt.
8. **Left out.** Statistics for improvised weapons and changes to how the module picks up items; filed by the reporter if the owner wants them.

## Owner-review points

The flag is honour-system, so a player could set it on a good weapon, though the break then costs them the weapon. Hardness is read from the item's `system.hardness` when present; a missing value counts as 0.

## Testing

Offered only in the stance with an `improvised` weapon, a charged Spellstrike, a legal spell and a target in reach. A hit breaks the weapon and adds 2d6 force (plus the spell's rank for a non-cantrip, non-focus spell). Hardness above the Magus's level or `unbreakable` means no break and no extra damage, with the reason on the card. A miss breaks nothing. A weapon without the flag is not offered. A changed text disables the entry. Fixtures carry the live shape of item flags, hardness and the stance effect as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
