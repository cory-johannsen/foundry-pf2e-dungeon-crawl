# Multiple forces and per-creature ally or hostile in the journal Encounter block (#2406, #2407)

Refs #2406, #2407, #1733, #1443, #1574. Builds on `docs/superpowers/specs/2026-12-12-journal-encounter-block-design.md` (`scripts/journal-encounter-block.mjs`), the builder's force model (`scripts/encounter-forces-dialog.mjs`: `defaultForce`, `hostility`, `allied`, `filters`, `pinned`; `scripts/encounter-pins.mjs`) and #1443's allied force (`docs/superpowers/specs/2026-12-03-allied-force-state-design.md`).

## Problem

The block is one flat list of keys that fills only the first force of the builder (#2406), and it has no way to mark a named creature as an ally or hostile (#2407). The builder holds hostility and ally state per force, not per creature, so a per-creature setting is a force assignment; both tickets share one design.

## Design

1. **More forces.** The existing flat block stays exactly as it is and fills force 1. Additional forces follow as sections: a line that is exactly "Force: <name>" (any case), then consecutive key lines until the next "Force:" line or a line that is not a key. A section accepts Traits, Exclude, Creatures, Hostility (`players` or `all`) and Allied (`yes` or `no`). Environment, Boss, Difficulty, Loot and Pay NPC gear stay encounter-wide and are read only from the top block; in a section they are listed in the notice and ignored.
   ```
   Encounter:
   Environment: forest
   Creatures: Troll x2
   Force: Bandits
   Traits: humanoid
   Creatures: Bandit Captain, Ruffian x3
   Hostility: all
   Force: Hunters
   Creatures: Elf Scout (ally)
   Allied: yes
   ```
2. **Per-creature setting.** A creature name may end in "(ally)" or "(hostile)". No tag: the creature stays in its section's force and takes that force's alignment. A tag matching the force's alignment: no change. A differing tag: the creature goes into an auto-created force of that side, "Allies" (allied, `hostility: players`) or "Hostiles" (not allied); one auto force per side, shared by every section, so the builder never gets two.
3. **Validation.** The parser reads sections and tags, and `blockToSuggestion` validates through the same path as today: an unknown key, an unknown Hostility value, a repeated force name, a creature that cannot be found and an empty section each produce a notice and are dropped. Creatures per force use the pin cap (`MAX_PINS_PER_FORCE`) and pinned XP counts against that force's share as for a hand-pinned creature. A force count beyond the builder's own limit is dropped with a notice.
4. **Prefill.** Force 1 as today; extra forces through `defaultForce(i, ...)` with the parsed fields, so shares are the builder's defaults (no `Share` key). Each field set by the block shows "from the entry" as its reason.
5. **Spawning.** Unchanged: #1443's allied handling spawns an allied force friendly and flagged.
6. **Failure.** A malformed section is a notice and the builder opens with what could be read, as today.
7. **Left out.** A per-force Environment or Difficulty (the budget is encounter-wide) and a Share key.

## Owner-review points

The "Force:" section syntax and the "(ally)" and "(hostile)" tags are the specifier's call for format; a tag that differs from its force moves the creature into an auto "Allies" or "Hostiles" force because the builder's model has no per-creature alignment.

## Testing

The flat block is unchanged; sections split on "Force:"; keys match case-insensitively; an encounter-wide key in a section is ignored with a notice. Untagged and matching tags stay in their force; a differing tag creates the shared auto force once, even across two sections; Hostility and Allied values are validated. An unknown creature, a duplicate force name, an empty section, the pin cap and the force cap each give a notice; the builder prefill shows each force with its pins. The line-preserving reader still handles ProseMirror HTML with the new lines. Fixtures carry the live shape of a journal page's content (HTML with paragraph breaks) as well as plain text.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `lang/` changes: a world reload after the update.
