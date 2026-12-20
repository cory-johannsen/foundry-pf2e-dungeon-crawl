# Choosing which party members take part in an encounter (#3078)

Refs #3078, #3076, #2208, #1562, #1733, #1574. Builds on the Generate Encounter dialogs and generator (`scripts/encounter-generator.mjs`, `scripts/encounter-forces-dialog.mjs`), `xpBudget` (`scripts/encounter-roster.mjs`), `stageCombatForEncounterId` and `startCombatForEncounterId`, `createCombat` (`scripts/combat-leaves-2.mjs`), `combatantTokens` (`scripts/combat-leaves.mjs`), `spawnPartyTokens` (`scripts/foundry-api.mjs`), `grantPartyXp` and `moveLootToParty`.

## Problem

The encounter builder always builds for the whole party. The GM wants to choose which party members take part; the rest are left out of the encounter.

## Rules (looked up, GM Core via Archives of Nethys)

- **Budget** (GM Core p.75, the Encounter Budget table): an XP budget for a party of 4 and a Character Adjustment for each character more or fewer. `xpBudget(tier, partySize)` already implements it, so the subset's size feeds the budget.
- **XP** (GM Core p.56, Rewards, XP Awards): "The party is a team, so any XP awarded goes to all members of the group." The rulebook's example has the rogue "off in a vault stealing treasure during the battle" and the party still gets the XP. "Each character gains XP equal to the total XP of the creatures and hazards in the encounter." Nothing addresses a character who is absent or leaves an encounter; the only related sentence is "When tracking individually, you'll need to decide whether party members get XP for missed sessions."

## Existing pieces

Both dialogs take `partySize` from every party character (`encounter-generator.mjs`, the block reading `game.actors.party.members`); the same list spawns party tokens on a new encounter scene. `createCombat` makes a combatant for every party token on the scene (`combatantTokens`). `grantPartyXp` gives each party character the XP; `moveLootToParty` pays the shared Party actor.

## Design

1. **The selection.** Both Generate Encounter dialogs get a "Party members taking part" list: a checkbox per party character, all checked by default, at least one required. It is per encounter and not saved between encounters.
2. **Budget.** `partySize` is the number checked, in both dialogs and every budget table, so the tier thresholds, per-force caps and budget warnings use the subset. The party level is unchanged (a party shares one level; the selection changes the budget by size only).
3. **Left out.** The chosen actor ids ride with the encounter like the loot list (the `stageCombatForEncounterId` and `startCombatForEncounterId` options) and are saved as a Combat flag `participants`. `createCombat` makes combatants only for the checked members' tokens; a new encounter scene spawns only the checked members' tokens (`spawnPartyTokens` gets the subset); on an existing scene the left-out members' tokens stay where they are, untouched, and are not combatants, so they take no turns and are not targeted.
4. **XP and loot, as written.** Left-out members still receive the encounter's XP, because GM Core awards XP to all members of the group; loot still goes to the shared Party stash. No code change there. The chat card still lists everyone.
5. **Hand-started fights and the journal block.** A hand-started fight already lets the GM add combatants, so it needs nothing. The dungeon runner's rooms use no dialog and take the whole party. The journal Encounter block (#1733) has no selection and takes the whole party, as today. #3076's scratch note is unaffected.
6. **Left out.** A saved default selection, a different party level for the subset, and a "who gets XP" setting.

## Owner-review points

Left-out members receive full XP because the rulebook says the party is a team. Giving them none would depart from the rule as written, so it needs the owner's explicit approval and a note on the ticket. A left-out member's token remains on the scene and can be caught by an area effect there.

## Testing

The subset's size reaches `xpBudget`, the caps and the warnings; a subset of 1 is legal and selecting no one is refused. A combat made with a subset has combatants only for the checked members' tokens and carries the `participants` flag; the whole-party default is unchanged; a new encounter scene spawns only the checked members' tokens. XP still goes to every party character and loot to the Party actor. The staged and started paths both carry the selection, and the dungeon-run path with no dialog uses the whole party. Fixtures carry the live shape of the Party actor's `members`, the combatants' tokens and the combat's flags.

## Architecture impact

None expected.

## Deployment impact

`scripts/`, `templates/` and `lang/` changes: a world reload after the update.
