# NPC corpse family: the exceptions to the standard Consume Flesh text (#1685)

Refs #1685, stays open as the tracker. Capability ticket split from #1586 (`docs/superpowers/specs/2026-12-04-requirement-predicate-screen-design.md`).

**Depends on:** #982 (`docs/superpowers/specs/2026-10-09-ai-npc-corpse-abilities-design.md`): the corpse record on the token, `scripts/corpses.mjs` (`corpsesNear`, `markConsumed`) and the `corpseNear` predicate in `scripts/npc-self-parse.mjs`; #1858's predicate set; the save-outcome machinery.

## Scope

About 20 rows whose texts differ from the one form #982 accepts ("adjacent to the corpse of a creature that died within the last hour", once per corpse). The corpse record already stores death time, position, size, level, traits and a consumed-by list.

## Approaches

1. **Extend the corpse predicate with filters and add a reviewed, hash-pinned table for the exceptions (chosen).**
2. Loosen the parser's grammar to accept every variant by pattern. Risks quietly dropping the unmodelable parts of texts such as Yurgak's, which the completeness rule forbids. Rejected.

## Design

1. **Filters.** `corpseNear` gains `minSize`, `requireTraits` (any of), `excludeTraits` and a `sameSpace` option, all reading the corpse record.
2. **Table.** `data/npc-corpse-abilities.json`, one entry per accepted text, pinned by `descriptionHash` and `verifiedText`: its filter, its effect (a heal formula, temporary HP, or a compendium effect) and its once-per-corpse flag as the text says. A new variant fails the audit until reviewed; amounts are cross-checked against the item's enrichers.
3. **Accepted entries.**
   - Consume Organ (Umasi, Valmar): a Small or larger creature that died within a minute; 15 temporary HP and the compendium effect for +1 status to attack and damage for 10 minutes; once per corpse.
   - Consume Living Metal (Ore Louse): died within the hour and had the metal trait or was another ore louse; heals 3d6; once per corpse.
   - Consume Flesh, Augrael: an undead creature destroyed within the hour; heals 2d6.
   - Consume Flesh, Leshy Ghoul and Ghoul Stalker: their wording as written. The Leshy Ghoul text has no once-per-corpse sentence, so it has no limit; Ghoul Stalker's "given body only once" is the once-per-corpse rule.
   - Consume Flesh, Zeal-damned Ghoul: an evil or chaotic creature; accepted only if the plan confirms the corpse record's traits carry alignment, otherwise left out and listed.
   - Extract Bones (Klacktel): a Small or larger dead body in its own space; destroys the corpse, 50 temporary HP for 1 hour, Quickened for 1 round with the extra action usable only to Stride; accepted only if the plan confirms Quickened with that restriction can be applied, otherwise left out and listed.
   - Soul Feeding (Shroudwing, 2 actions): an adjacent dying creature makes a Will DC 18 save; on a failure its dying value rises by 1 and the shroudwing regains 2d8 HP. A reviewed save-outcome entry with the dying creature as target, not a corpse.
4. **Left out and listed.** Absorb Memories (the Occultism check to learn a memory), Yurgak's Consume Flesh (secrets revealed at the GM's discretion), the Canker Cultist (the alternative "lump of decaying flesh" item), Kanker and the Ghast Cultist (location-specific sentences). Each has a benefit or alternative the module cannot apply, so the completeness rule leaves the whole text out.
5. **Execution.** Corpse entries run through the existing corpse executor, which finds the nearest eligible corpse, marks it consumed by this creature and ability, and applies the effect. Soul Feeding uses the existing save-outcome path.
6. **Audit.** Accepted rows move to modeled; left-out rows stay listed with their reasons.

## Testing

Each filter (size, trait include and exclude, age, same space) passes and fails correctly; each accepted entry is offered against a valid corpse and not an invalid one, applies its effect and marks the corpse consumed; a corpse already consumed by that creature and ability is refused where the text has the once-per-corpse rule and the Leshy Ghoul entry is not refused; Soul Feeding's failed Will save raises dying by 1 and heals 2d8, a success changes nothing and a creature that is not dying is not a target; the hash pins and audit fixture pass and an unreviewed variant fails the audit.

## Architecture impact

None expected: edits to existing files and one data table.

## Deployment impact

None.
