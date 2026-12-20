# Per-force loot lists and loot for hand-started fights (#2208)

Refs #2208, #1562, #1083, #1224, #1733, #1574. Builds on `docs/superpowers/specs/2026-12-12-gm-specified-encounter-loot-design.md`, `scripts/encounter-loot.mjs`, `moveLootToParty` (`scripts/combat-primitives.mjs`), the payout in `scripts/dungeon-combat.mjs` (the `loot` flag read), the Generate Encounter dialogs (`scripts/encounter-generator.mjs`, `scripts/encounter-forces-dialog.mjs`) and the tracker context-menu seam of #1224 (`forceHostilityMenuItem`, `scripts/force-hostility-dialog.mjs`).

## Problem

The #1562 override is one loot list per Generate Encounter. Not covered: a separate list per opposing force in the advanced dialog, and an override for fights started by hand with no Generate Encounter dialog.

## Existing pieces

The list is `{items, coins, includeNpcGear}` with a Loot section in the dialogs and `moveLootToParty` as the payout. A combatant's force comes from `forceIdOf(combatant)`; the forces table is the `forces` Combat flag. #1224's mid-combat GM dialog is opened from the combat tracker's context menu.

## Design

1. **Per-force lists.** In the advanced dialog each force card gets its own Loot section (items with quantities, coins, the "Also pay the NPCs' own gear" checkbox). The encounter-wide section stays, relabelled "Encounter loot (paid on any victory)". The simple dialog has one force and is unchanged.
2. **Storage.** A force's list is saved in its entry of the `forces` Combat flag (`forces.<id>.loot`), so it lives as long as the Combat, and `forcesWriteValue`'s `-=` markers handle removal. The encounter-wide list stays in the existing `loot` flag. An empty list stores nothing.
3. **Payout.** On a victory at a non-dungeon scene:
   - The encounter-wide list pays as today.
   - A force's list pays when every hostile member of that force was defeated. An allied force, a force that fled or one with a survivor pays nothing.
   - A force's "Also pay the NPCs' own gear" checkbox applies to that force's own defeated members; off (the default) means its list replaces their gear. With a per-force list, a force's gear is paid only through its own checkbox, not the encounter-wide one.
   - One `moveLootToParty` call per paying list and one combined chat card (`PF2EDC.Encounter.LootToParty` with the totals). A failed transfer warns and combat still resolves.
4. **Hand-started fights.** A "Set loot..." entry in the combat tracker's context menu (the #1224 seam, GM only, shown for a combat that is not over) opens the same Loot section in a small dialog: for the whole fight, and for each force when the combat has a forces table. It writes the same flags, so the payout needs no further change. An existing list is shown for editing.
5. **Left out.** Per-NPC lists, a per-scene default, loot on flee or wipe (no payout today), and per-force loot in the journal Encounter block (#1733; its single list keeps working).

## Owner-review points

Per-force lists pay only when the whole force is defeated (the alternative, a per-member share, is arbitrary and left out). The encounter-wide list and the force lists can both pay in one fight, so the advanced dialog shows two kinds of section.

## Testing

A fully defeated force pays its list; a force with a survivor and an allied force pay nothing; a force's own-gear checkbox affects only that force; the encounter-wide list still pays on any victory; no flag or empty lists pay as #1309; a flee or wipe pays nothing. The forces flag round-trips the per-force list (staged and started paths) and removing a list clears it with a `-=` marker. The tracker entry shows only for the GM on a live combat; editing an existing list shows the old one. The existing #1562 and #1309 tests still pass. Fixtures carry the live shape of the `forces` flag and combatants' `forceId` flag as well as plain objects.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/`, `templates/` and `lang/` changes: a world reload after the update.
