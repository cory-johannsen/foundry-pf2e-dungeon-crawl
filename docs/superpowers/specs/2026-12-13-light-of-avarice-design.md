# Light of Avarice (#2353)

Refs #2353, #1979, #1591, stays open as the tracker. Left out of #1979 (`docs/superpowers/specs/2026-12-12-claim-wealth-design.md`). Text is from pf2e 8.7.2 (Nalfeshnee, level 14; 2 actions, divine, light, mental, frequency once per hour).

**Builds on:** `scripts/stolen-items.mjs` (#1979; reads the glow flag `lightOfAvarice { sourceTokenId, expiresAtWorldTime }`), the save path (`rollSaveWithReactions`), the module's frequency tracking, the reviewed-entry tables pinned by `descriptionHash`, and #2334's three-clock expiry pattern.

## Problem

"Beams of unholy light shoot from the nalfeshnee toward four items within 60 feet. If someone is holding or wearing a targeted item, they can keep it from being affected with a successful Reflex DC 34 save. For 1 minute, the affected items glow in nauseating colors. Any non-demon is Sickened 2 and Slowed 1 as long as it holds, wears, or touches a glowing item. Recovering from the sickness requires a successful Will DC 29 save instead of a Fortitude save. Ending the sickness this way ends the slowed condition and makes the creature temporarily immune to Light of Avarice for 24 hours. If the creature removes or drops the item, both conditions end immediately but the creature doesn't become immune." In the module it is a report-only row in `tests/fixtures/npc-save-ability-audit.json`, so no item glows and Claim Wealth reads a flag a GM sets by hand.

## Approaches

The text leaves one sensible design except for "holds, wears, or touches", which the module has no model for. **Derive it from where the item is and reconcile the conditions on every change (chosen).** Only the casting moment (misses "as long as it holds" and the drop rule) and tracking touch as an action (needs a contact model no other ability uses) were rejected.

## Design

1. **One reviewed entry** (Nalfeshnee, pinned by `descriptionHash`) replacing the report-only row.
2. **Choosing the items.** Up to four items within 60 feet: items carried or worn by creatures, items in loot tokens and items on the ground. The AI prefers items held or worn by non-demon enemies, then unattended items worth claiming (#1979's Claim Wealth takes only unattended glowing items). Offered once per hour through the frequency tracking, and only when an eligible item is in range.
3. **The save.** A creature holding or wearing a targeted item rolls Reflex DC 34 through the existing save path; a success keeps that item unaffected. A demon holder is unaffected by the effect, but its item still glows.
4. **The glow.** An affected item gets the `lightOfAvarice` flag with an expiry 1 minute ahead in world time, replacing the hand-set flag.
5. **The conditions.** While a non-demon holds or wears a glowing item (the item is on its actor and equipped), it carries module-managed Sickened 2 and Slowed 1 effects tagged with the source and the item. They are re-checked when an item's equipped state changes, an item is created or removed on an actor, or the glow expires. Dropping or removing the item ends both at once with no immunity. "Touches" is limited to an item that has just moved onto a creature's actor; beyond that it is a GM note.
6. **Recovery.** A sickened AI creature's turn offers a 1-action Retch with a Will DC 29 save in place of Fortitude. The Sickened condition's retch rule applies: a success reduces Sickened by 1 and a critical success by 2. When Sickened reaches 0 this way, the Slowed effect ends and a 24-hour immunity effect is applied. A player retches by hand; the card says so and the GM resolves it.
7. **Expiry.** When the glow expires (1 minute of world time, the round change or the combat deleting, whichever comes first, as in #2334), the conditions end with no immunity.
8. **Display.** The card names the demon, each affected item, who saved and who is now Sickened and Slowed.
9. **Left out.** Modelling contact beyond picking an item up.

## Owner-review points

The item preference in point 2 and applying the retch rule to reduce Sickened by 1 per success (so one success on Sickened 2 does not yet end the slow) are this spec's calls. The text's "ending the sickness" is read as reaching Sickened 0.

## Testing

The entry pins its hash and a changed text disables it. Up to four items in 60 feet are chosen, a holder's Reflex success keeps the item unaffected, and affected items get the flag with the right expiry so #1979's Claim Wealth reads it. A non-demon holding a glowing equipped item is Sickened 2 and Slowed 1, a demon is not, and dropping or unequipping the item ends both with no immunity. Retch: a success reduces Sickened by 1, a critical success by 2, and reaching 0 ends Slowed and applies the 24-hour immunity; an immune creature is not affected again. Expiry ends the conditions with no immunity. Once per hour is enforced. The audit row moves to offered. Fixtures carry the live shape of item equipped state and flags on items as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
