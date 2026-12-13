# Arcane Consumption on an unattended magic item (#2334)

Refs #2334, stays open as the tracker. Left out of #1956 (`docs/superpowers/specs/2026-12-12-counteracting-abilities-design.md`). Text is from pf2e 8.7.2 (Hexmoth +16, Hexworm +11; 1 action).

**Builds on:** #1956's two reviewed Arcane Consumption entries (pinned by `descriptionHash`), `scripts/counteract.mjs` (`rollCounteract`, `counteractRank`) and the loot tokens (corpse loot, room props, dropped weapon tokens such as #2277).

## Problem

Arcane Consumption: "The hexmoth attempts to consume the magic of an adjacent magical effect or unattended magic item. It attempts a counteract check against the target with a +16 modifier. On a success, the magical effect ends. A magic item instead becomes a mundane item for 1 round. The hexmoth gains 2d8 Hit Points." #1956 models the effect half only, because the module does not model item magic. The only thing it knows about an item's magic is the `magical` trait in `system.traits.value`, read by one compendium filter helper (`scripts/foundry-api.mjs`); nothing in combat or loot reads it.

## Approaches

1. **Remove the `magical` trait for 1 round, with a flag and a restore hook (chosen).** Does what the text says, with a data change any future reader of the trait sees; costs one flag and one hook.
2. Heal only, no trait change. Skips the "mundane" half. Rejected.
3. Leave it out until something reads item magic. Leaves the Hexmoth and Hexworm with no use for the ability except on effects. Rejected.

## Design

1. **Entries.** The item half is added to #1956's two Arcane Consumption entries (same hashes); no new entry.
2. **The target.** A loot token adjacent to the creature (a corpse's loot, a room prop, a dropped weapon token) whose actor holds at least one item with the `magical` trait. The creature picks the highest-level such item. The option is offered only when such an item is adjacent and the module can resolve it.
3. **The check.** `rollCounteract` with the entry's modifier (+16 or +11). The counteract rank is the creature's own (level halved, rounded up, as in #1956); the item's counteract rank is its level halved and rounded up, and the check's DC is the standard DC for the item's level.
4. **On a success.** The item loses its `magical` trait for 1 round. A flag on the item records the original traits and the world time to restore them, and a restore hook puts the trait back when that time passes. The creature gains 2d8 HP. On a failure nothing changes and the action is spent, as in #1956.
5. **Scope of "mundane".** Only the trait changes, because nothing in combat or loot reads item magic today. Anything that reads the trait later sees the item as mundane, and the card says so. Property runes and effects the item grants are not touched.
6. **When the AI uses it.** The effect half is preferred when a recorded effect is in range. The item half is offered only when no effect is in range and a magical item is adjacent. A creature at full HP is not offered the item half.
7. **Display.** The card names the item, the counteract result and the HP gained, and states that it is mundane until a stated round.
8. **Left out.** Item effects and runes, and anything that would make a mundane item behave differently, which no code reads yet.

## Owner-review points

The DC for an item is not a number the rules give a creature check, so the standard DC for its level is this spec's call. The preference in point 6 is also this spec's call.

## Testing

A Hexmoth next to a loot token holding a magical item is offered the item half; on a success the item has no `magical` trait, the flag holds the original traits and the creature heals; on a failure nothing changes. The trait returns after 1 round. No item half with no magical item adjacent, with an effect in range, or at full HP. A changed text disables the entry. Fixtures carry the live shape of item traits (Set or Array as the system holds them) and of the loot token's actor as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
