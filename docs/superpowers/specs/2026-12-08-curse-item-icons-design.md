# Grayscale Item Icons for Curse of Darkness (#1208)

**Issue:** #1208 — recolor the art of the equipment a creature under Curse of Darkness carries, wields or wears. Deferred from #1096. Related: #1211 (the cursed creature's portrait).

**Builds on:** `docs/superpowers/specs/2026-10-09-curse-suppression-and-removal-design.md` (#1096), `scripts/curse.mjs` (the curse record, `applyTokenFilter`, `clearTokenFilter`, the `refreshToken` grayscale hook), `scripts/module.mjs`.

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose a display-only filter, not a data rewrite.

## Summary

The owb's Curse of Darkness turns a creature's coloration "to washed out shades of gray, along with all equipment it carries, wields, or wears", with an unlimited duration. #1096 applies a grayscale filter to the cursed token. A token does not draw its equipment, so the equipment shows only as item icons in sheets and chat cards. This draws those icons in grayscale while the curse lasts.

## Intent and why

The text says the equipment is recolored too. The only place equipment art is visible is an item icon, so that is where the effect belongs.

## Goals, non-goals, anti-goals

- **Goals:** a grayscale item icon in the cursed actor's sheets and chat cards; driven by the same curse record as the token filter; fully reversible with no stored state.
- **Non-goals:** rewriting any item's `img`; the portrait (#1211); other curses.
- **Anti-goals:** changing item data; the token and the item icons disagreeing about whether the creature is cursed.

## Findings

#1096 stores the curse as an effect with a record in `flags.pf2e-dungeon-crawl.curse` and sets a `tokenFilter` flag on the cursed token, which a `refreshToken` hook turns into a grayscale mesh filter. Item art is shown only in item icons (sheet lists, item sheets, chat cards); the portrait is separate.

## Approaches

1. **Display-only CSS grayscale on item icons (chosen).** No data changes; removing the curse restores colors on the next render.
2. Rewrite each item's `img` to a grayscale copy. Changes real data, needs generated art for every icon and a stash and restore per item. Rejected.
3. Do nothing for equipment. The status quo; leaves the ticket unmet. Rejected.

## Design

1. **Source of truth.** A creature is "desaturated" when it carries a curse whose record sets the grayscale filter, the same record that drives the token filter. The item-icon filter follows that flag's lifecycle (applied and cleared at the same points in `curse.mjs`). A pure helper `isDesaturated(actor)` answers it.
2. **Actor sheets.** A render hook adds the class `pf2edc-desaturated` to the sheet root for a desaturated actor. A stylesheet rule applies `filter: grayscale(1)` to item icons inside it (inventory, strikes, actions, spells), excluding the portrait. The builder verifies the selectors against the live PF2e 8.7.2 markup.
3. **Chat cards.** A `renderChatMessageHTML` hook adds the class to a card's item image when the card's item belongs to a desaturated actor (read from the message's item or speaker).
4. **Refreshing.** When a curse is applied or removed, the module re-renders that actor's open sheets so the filter appears or disappears at once. No data is stored, so nothing needs cleanup.

## Error handling and edge cases

- An unreadable actor or missing record means not desaturated: no class.
- A suppressed curse follows whatever the token filter does (the builder mirrors it so both agree).
- An actor sheet that is not open is unaffected until it renders.

## Testing

`isDesaturated` for each curse state, including suppressed and removed; the class goes on and off the sheet root; chat-card images get the class only for a desaturated actor; a removed curse clears the filter; the portrait is never touched.

## Architecture impact

None, unless the builder adds a file.

## Deployment impact

None.

## Left to the builder

The exact CSS selectors for PF2e's sheets and chat cards; whether the helper lives in `curse.mjs` or beside the hooks.
