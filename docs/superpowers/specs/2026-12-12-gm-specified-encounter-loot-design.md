# GM-specified loot for a Generate Encounter fight (#1562)

Refs #1562, stays open as the tracker.

**Builds on:** #1309's payout (`docs/superpowers/specs/2026-12-03-standalone-encounter-loot-design.md`, `moveLootToParty` and `resolveCombatInner` in `scripts/dungeon-combat.mjs`) and the dialogs in `scripts/encounter-generator.mjs` and `scripts/encounter-forces-dialog.mjs` (#1083).

## Context

#1309 pays defeated NPCs' own gear and coins to the party stash on a victory in any combat that is not a dungeon run. The owner wants a GM to be able to specify what drops instead. **Owner decision:** the override belongs per encounter, in the Generate Encounter dialog.

## Findings

Each encounter already has an id, and the combat started for it is created with that id (`stageCombatForEncounterId` and `startCombatForEncounterId`, with `forces` passed in at creation). The dialog's loot list can ride along as a flag on the Combat and `moveLootToParty` reads it when the fight ends. A fight started by hand has no Generate Encounter dialog, so it has no override and pays the NPCs' own gear as today.

## Approaches

1. **Per-encounter override in the Generate Encounter dialog (chosen, the owner's decision).**
2. A per-scene override, which covers hand-started fights too but is not where the GM sets up a generated encounter. Rejected by the owner.
3. A per-NPC list, which is the most work for the GM. Rejected.

## Design

1. **The dialog.** Both Generate Encounter dialogs, the simple one and the advanced multi-force one (#1083), get an optional Loot section: items dragged in from the sidebar or a compendium, each with a quantity; a coins field (pp, gp, sp, cp); and a checkbox "Also pay the NPCs' own gear", off by default. The advanced dialog has one loot section for the whole encounter, not one per force.
2. **Storage.** The list is saved as a flag on the Combat when it is created, passed beside `forces` through `stageCombatForEncounterId` and `startCombatForEncounterId`. Items are stored as a source document and quantity, so they survive the compendium or world item being edited later. The flag lives as long as the Combat.
3. **The payout.** When the combat ends in victory on a non-dungeon scene, `resolveCombatInner` reads the flag.
   - **Replace (default):** the payout is the listed items and coins, not the defeated NPCs' own gear.
   - **With the checkbox on:** the listed items and coins are paid in addition to the NPCs' own gear.
   - **No flag or an empty list:** the #1309 payout runs unchanged.
   - **Card and warnings:** the existing chat card (`PF2EDC.Encounter.LootToParty`) and failure warning are reused. A failed transfer warns and combat still resolves.
   - **No payout** on a flee or a wipe, as today.
4. **Left out, ticketed.** Per-force loot lists in the advanced dialog, and an override for hand-started fights.

## Testing

An override replaces the NPCs' own gear on a victory; with the checkbox on it adds to it; an empty list or no flag pays exactly as #1309; a flee or wipe pays nothing; a dungeon-run fight is unaffected; the items survive the source item being deleted; a failed transfer warns and combat resolves; the dialog's list round-trips into the Combat flag for both the staged and the started paths; the existing #1296 and #1309 tests still pass. After merge the ticket goes to `verification`: a live Generate Encounter with a two-item list, then a victory, checking the party stash and the card.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `templates/` changes, so a world reload after the update; no restart.
