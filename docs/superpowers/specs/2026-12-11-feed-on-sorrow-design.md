# Feed on Sorrow: heal per enemy with a listed condition (#2033)

Refs #2033, stays open as the tracker. Follow-up split from #1687 (`docs/superpowers/specs/2026-12-10-nearby-creature-abilities-design.md`; refs #1588), which left this ability out.

**Builds on:** #1687's nearby-creature scan and table (`scripts/npc-nearby-creature.mjs`, `scripts/npc-nearby-creature-apply.mjs`, `data/npc-nearby-creature-abilities.json`) and the NPC self-heal path (`applyNpcSelfHeal` in `scripts/dungeon-combat.mjs`).

## Scope

Feed on Sorrow (Popobawa, Ndede; 1 action; concentrate, healing, occult, vitality; once per round): the user regains 10 Hit Points for each enemy within a 30-foot emanation that has one of 11 conditions (Confused, Doomed, Dying, Enfeebled, Fatigued, Frightened, Sickened, Slowed, Stunned, Stupefied, Wounded), to a maximum of 40 Hit Points. Both creatures carry the identical text, including the word "popobawa" in the Ndede's.

## Approaches

1. **A count-based use of the existing scan, one reviewed entry (chosen).** The scan already returns the creatures matching a filter inside a radius; this counts them instead of picking the nearest.
2. A separate scanner for this ability. Duplicates #1687's filter and radius logic. Rejected.

## Design

1. **Entry.** One reviewed entry in `data/npc-nearby-creature-abilities.json`, pinned by `descriptionHash` and `verifiedText`, covering both creatures. The Feed on Sorrow row is removed from `LEFT_OUT`.
2. **The count.** The entry names an enemy filter, the 11 condition slugs, a 30-foot radius measured from the user's token, and a per-match healing amount of 10 with a cap of 40. The scan counts each qualifying enemy once, however many listed conditions it has ("for each enemy ... that has one of the following"). An enemy is a combatant the module treats as hostile to the user, as #1687 does.
3. **The heal.** `min(40, 10 x count)`, applied to the user as vitality healing through the existing NPC self-heal path, never above its maximum HP.
4. **When it is offered.** Only when the count is at least 1, the user is below its maximum HP, and the once-per-round frequency is available (the same per-round limit other NPC abilities use). With no qualifying enemy it is not offered, since using it would heal nothing.
5. **Audit.** `tools/npc-self-audit.mjs` (about line 310, `"Feed on Sorrow": 1687`) is re-pointed to #2033, and the audit fixture moves the two rows to modeled.
6. **Left out.** Nothing: all 11 conditions exist on pf2e 8.7.2, and Dying and Wounded count as conditions.

## Testing

Zero enemies with a listed condition means not offered; one heals 10; five heals 40, not 50; an enemy with two listed conditions counts once; an ally or an enemy outside 30 feet does not count; a condition outside the list does not count; healing never exceeds maximum HP; the frequency blocks a second use in the same round and allows it the next; the hash pin passes for both creatures and a changed text disables the entry; the fixture and its ticket pointer.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.
