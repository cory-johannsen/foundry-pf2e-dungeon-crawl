# Journal encounter entries: a structured Encounter block (#1733)

Refs #1733, stays open as the tracker. Follow-up from the #1719 design dialogue (owner decision, 2026-12-07); #1719 is verified live and closed.

**Builds on:** #1719's journal flow (`scripts/journal-encounter.mjs`, `docs/superpowers/specs/2026-12-07-journal-encounter-generation-design.md`), #1222's pinned creatures (`scripts/encounter-pins.mjs`, `docs/superpowers/specs/2026-12-02-encounter-builder-pinned-creatures-design.md`), #1562's per-encounter loot list (`docs/superpowers/specs/2026-12-12-gm-specified-encounter-loot-design.md`) and the Generate Encounter builder's prefill (`scripts/encounter-generator.mjs`, `scripts/encounter-forces-dialog.mjs`). Nothing spawns without the GM pressing Generate, and the PF2e budget still decides the roster.

## Problem

#1719 derives builder parameters from the prose of a journal entry through the agent service. A GM who wants exact control (traits, a boss, named creatures, prescribed loot) has no way to say so in the entry.

## Approaches

1. **An optional structured block in the entry's text, covering parameters, creatures and loot (chosen).** The machinery for all three already exists (builder prefill, pinned creatures, the loot section), so the block only feeds it.
2. Parameters only now, with creatures and loot as two later tickets. Smaller, but it leaves two cheap pieces undone.

## Design

1. **The block format** (specifier's call, for owner review). A line that is exactly "Encounter:" (any case), followed by consecutive "Key: value" lines, ending at the first line that is not one:
   ```
   Encounter:
   Traits: undead, humanoid
   Exclude: fire
   Environment: forest
   Boss: yes
   Difficulty: severe
   Creatures: Troll x2, Ogre Boss
   Loot: Healing Potion x2; 50 gp; 3 sp
   Pay NPC gear: yes
   ```
   Keys are case-insensitive and come from a closed list: Traits, Exclude, Environment, Boss, Difficulty, Creatures, Loot, Pay NPC gear. An unknown key is listed in the notice and ignored.
2. **Reading it.** A new line-preserving text reader turns block tags (paragraphs, line breaks, list items) into newlines, because `stripHtml` collapses everything to one line. The block is read from the viewed page, or all text pages when none is viewed, as #1719 does.
3. **Parameters.** Validated like #1719's suggestions: traits and excluded traits against the compendia's, environments against the known list, difficulty against trivial to extreme, boss yes or no. An unknown value is dropped and listed in the notice. A trait in both lists is dropped from both.
4. **Precedence.** A field in the block replaces the agent service's suggestion for it. A field the block does not set is still derived from the prose. When the block sets all of traits, environment, boss and difficulty, the service call is skipped. Block fields show "from the entry" as their reason in the builder.
5. **Creatures.** Each name is looked up in the creature compendia by exact name (case-insensitive), with "x2" or "2x" as a count. When a name matches more than one creature, the first in the module's usual compendium order wins. They are pinned to the first force (#1222), whose pinned XP counts against its share as for a hand-pinned creature. A name that is not found is listed in the notice and dropped.
6. **Loot.** Each item is looked up in the equipment compendia by exact name, with a quantity; coins as "50 gp" with pp, gp, sp and cp; "Pay NPC gear: yes" ticks #1562's checkbox. They fill #1562's loot section and the GM can edit before Generate. A missing item is listed in the notice and dropped.
7. **Failure.** A malformed or empty block is a notice, and the builder opens with what could be read. If the service is down, the block's fields still pre-fill and the rest stay unfilled, with the existing notice.
8. **Left out.** A block for more than one force, and hostility or ally settings per creature: filed by the reporter.

## Testing

The line-preserving reader, the block boundaries, key matching and counts ("x2", "2x"). Parameter validation and dropping, and precedence over derived values (all four set skips the service call). Creature and item lookup by name, including a name not found and a name with more than one match, and the coin forms. The loot checkbox, the first-force pinning and the failure paths. Fixtures carry the live shape of a journal page's content (HTML with paragraph breaks), not only plain text. After merge the ticket goes to `verification`: a live journal entry with a block opening the builder pre-filled with its parameters, pinned creatures and loot, then Generate.

## Architecture impact

None expected: edits to the journal file and the builder's prefill.

## Deployment impact

`scripts/` and `lang/` changes, so a world reload after the update; no restart.
