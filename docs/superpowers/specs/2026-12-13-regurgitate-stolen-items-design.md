# Regurgitate stolen items by Interact (#2354)

Refs #2354, #1979, #1591, stays open as the tracker. Left out of #1979 (`docs/superpowers/specs/2026-12-12-claim-wealth-design.md`). Text is from pf2e 8.7.2 (Nalfeshnee, Claim Wealth).

**Builds on:** `scripts/stolen-items.mjs` (#1979: `claimItems`, `releaseStolenItems`, the `stolenItems` flag record) and #2321's token HUD hook shape.

## Problem

Claim Wealth: the demon can "Interact to regurgitate any number of these items into their hand or onto the ground." #1979 stores claimed items in `stolenItems` on the nalfeshnee's actor and releases all of them only on death or teleportation. Nothing releases some of them by choice. An item in hand has a combat use only if the demon can wield it, and nothing in the module values a stolen item to the AI, so there is no rule for why the AI would choose to.

## Approaches

1. **A GM-only control, no AI rule (chosen).** Covers the full text with no invented AI motive and is reusable if the owner later wants an AI rule.
2. An AI rule now (for example drawing a stolen weapon it can use). Needs a model of weapon use that does not exist. Rejected.
3. Leave it out. The demon could never release a single item. Rejected.

## Design

1. **The control.** A GM-only token HUD button on the Nalfeshnee's token, built on the same hook shape as #2321's, shown only when the token's actor has stolen items. It lists the stored items; for each the GM ticks it and chooses "into hand" or "onto the ground". A "regurgitate all" shortcut ticks every row.
2. **The cost.** In combat, on the demon's turn, it spends 1 action (the Interact) through the module's action accounting and is refused with a notice when no action is left. Outside combat it is free.
3. **Onto the ground.** A loot token on the demon's square holding the item with its stored data unchanged, as `releaseStolenItems` does for death.
4. **Into hand.** The item is restored as an item on the demon's actor with its stored data, and equipped in hand when the demon has a free hand, read from its held items. With no free hand it goes to the ground and the card says so. A container returns with its contents.
5. **The record.** `releaseStolenItems` gains a partial mode that releases only the chosen entries and leaves the rest in `stolenItems`. The death and teleport paths still release everything, unchanged.
6. **The AI** does not regurgitate on its own; it uses only the existing death and teleport path.
7. **Display.** A card names the demon, each item released and where it went.
8. **Left out.** Any AI rule for when to regurgitate, which needs a model of weapon use; consuming another extradimensional space.

## Owner-review points

Keeping the AI out of this entirely is this spec's call. Charging 1 action in combat follows the text's Interact.

## Testing

Chosen items are released and the rest stay in `stolenItems`; ground items become a loot token with unchanged data; an into-hand item is restored and equipped with a free hand and goes to the ground without one; a container returns with its contents. In combat the control costs 1 action and is refused with none left; outside combat it is free. The control is shown only to the GM and only with stolen items. Death and teleport still release everything. Fixtures carry the live shape of held items and equipped state as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes (and likely `lang/`), so a world reload after the update; no restart.
