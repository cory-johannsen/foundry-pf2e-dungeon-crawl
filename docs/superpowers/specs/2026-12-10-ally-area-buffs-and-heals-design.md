# Buffs and heals for allies in an area (#1758)

Refs #1758, stays open as the tracker. Capability ticket from the #1590 screen (unmodeledTarget gap, group A).

**Builds on:** #981 (`docs/superpowers/specs/2026-10-09-ai-npc-ally-buffs-design.md`; `allyEffectArea`, `resolveAllyBuffTargets` in `scripts/dungeon-combat.mjs`), #1056 (`abilityImmunity` window), #1772 (`docs/superpowers/specs/2026-12-08-hear-and-understand-allies-design.md`; `hearsAndUnderstands`).

## Scope

Eleven abilities: Dire Warning, No Quarter!, Battle Cry, Reminder of Doom, Call to Action, Call to Blood, Lantern of Hope, Recount Epic, Enraging Whistle, Inspired Recitation and Healing Pulse.

Not here (ticketed or pointed):
- Song of the Skies and Living Shields: their linked effects do not encode the full text: #1945.
- Stay in the Fight!, Cleansing Earth, Prepare Fangs, Body Shield, Bark Orders, and Call Dancers (a named group the module cannot identify): #1946.
- Inspiring Display (one chosen kobold): pointer comment on #1759.

## Findings

`#981`'s `allyEffectArea` family applies a linked effect to allies in an emanation with a closed filter set (ancestry or trait, level bound, "themself and", "willing"), recognized by a regex parser. The twelve effect-bearing texts use at least six sentence forms (a named subject, "their allies", "themself and all ...", "each caligni within ...", "good allies within ...", "all allied creatures who heard the epic"). Loosening the regexes would also match unreviewed abilities. `#1057`'s `areaHeal` recognizes only Halo Pulse's choose-one-effect aura shape, so Healing Pulse fits neither family. Checking the linked effects: ten carry the full benefit in their rule elements (Inspired Recitation's includes `TempHP`); Song of the Skies carries only a fly Speed; Living Shields has no rule elements.

## Approaches

1. **A reviewed table producing the existing `allyEffectArea`-shaped descriptor (chosen).** Hash-pinned, no regex loosening.
2. Loosen the regex parser. Puts all the risk in one parser; a reworded text could be matched with no review. Rejected.

## Design

1. **Table** `data/npc-ally-area-effects.json`, keyed by ability and pinned by `descriptionHash` (a changed description disables the entry). Each entry has the radius, `includeSelf`, filters, the linked effect and optional extras. It takes precedence by name and hash; the regex parser is unchanged.
2. **New filter types** evaluated in `allyMatchesBuffFilter` (unreadable data means false): `hears` (reusing `hearsAndUnderstands`: Battle Cry, Recount Epic), `alignmentTrait` (Lantern of Hope's "good allies"), and a named-trait group read from the ally's traits (Call to Action's guild-member; if it is not readable from traits, that entry is left out and listed). `levelAtMost` exists (No Quarter!).
3. **Subject forms** are carried by each entry's `includeSelf` and filters, so no sentence-form regexes are needed.
4. **Extras.** Inspired Recitation's linked effect carries `TempHP`; after benefiting, an ally gets an `abilityImmunity` window (#1056) for the ability. Healing Pulse: a `heal` payload of 5d8 to the turtle and each living ally within 10 ft, including those normally immune to electricity, a 1-minute self-lockout and a temporary-immunity window.
5. **Completeness rule.** An entry is accepted only when its linked effect plus its own fields cover every benefit in the text; anything else is left out and listed in the audit with the missing part.
6. **Effects** keep the ally-buff path's tagging and combat-end cleanup; unlimited-duration effects (Lantern of Hope) are swept at combat end as in #981.
7. **Vocabulary and audit.** Each offered entry is described to the model with its radius, filters and the allies it would affect. The rows move from `unmodeledTarget` to modeled and the table's fixture fails on a new unreviewed variant.

## Testing

Each new filter type; the hear filter uses `hearsAndUnderstands`; the table takes precedence over the regex parser; Inspired Recitation's immunity window; Healing Pulse's heal, lockout and immunity; a changed description disables an entry; the fixture.

## Architecture impact

None unless the table loader is a new file, which the plan decides and records.

## Deployment impact

None.
