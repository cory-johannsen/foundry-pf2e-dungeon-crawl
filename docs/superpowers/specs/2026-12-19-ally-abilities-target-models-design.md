# Ally abilities with a different target model (#1946)

Refs #1946, #1758, #1949, #2740, #1574. Builds on `docs/superpowers/specs/2026-12-10-ally-area-buffs-and-heals-design.md` (the reviewed table `data/npc-ally-area-effects.json`, `allyMatchesBuffFilter`, the completeness rule), `scripts/npc-ally-area-table.mjs`, `scripts/npc-ally-area-apply.mjs` and #981's ally-buff path.

## Problem

Six abilities split off from #1758 do not fit the ally-area family: Stay in the Fight!, Cleansing Earth, Prepare Fangs, Body Shield, Bark Orders and Call Dancers. The ticket asks which share a design and how each target model is expressed.

## Findings (pf2e 8.7.2 texts and linked effects)

- **Stay in the Fight!** (Standard Bearer, 2 actions): "Each ally affected by inspiring aura gains 10 temporary Hit Points that last for 1 minute." The linked effect is complete (`TempHP` 10). The target set is the allies carrying the Standard Bearer's Inspiring Aura effect, which pf2e marks with `flags.pf2e.aura {slug, origin}`.
- **Prepare Fangs** (Aspis Oppressor, Enforcer, Usurper, 2 actions): "For 1 round, all daggers wielded by the oppressor and allies within 30 feet of them deal an additional 4 poison damage." The linked effect is a `FlatModifier` on `dagger-damage` worth the effect's counter badge, whose default is 1, so the table must set the badge to 4. The flavor line says "Aspis allies"; the mechanical sentence says "allies within 30 feet", which is followed.
- **Cleansing Earth** (Humanitarian Hermit, 3 actions, once per hour): 20 temporary HP to allies in a 30-ft emanation (the effect covers it), plus "plants grow and become difficult terrain" that allies "can ignore", for 1 minute. The terrain half is in no effect.
- **Body Shield** (Favored Thrall): Stride to end adjacent to Ilnaphrae or Xarbaene, then "they grant any adjacent vampires a +1 circumstance bonus to AC" until their next turn. The effect holds the +1 only; whether adjacency is judged once or kept up as creatures move is not written.
- **Bark Orders** (Laslunn and three sergeants): "Allies who hear and understand this order can use a reaction to Step": a reaction the allies choose to take later, with no trigger.
- **Call Dancers** (Laruhao): restores 30 HP to "the dancing night parade", a named group with no trait, name or link in the data.

## Design

1. **Stay in the Fight! and Prepare Fangs go into the reviewed table** `data/npc-ally-area-effects.json` (#1758), hash-pinned and whole-or-nothing.
   - A new filter `hasAuraEffect`: the ally carries an effect whose `flags.pf2e.aura.slug` is the named aura and whose `origin` is the user. Unreadable data means false, as for the other filters. Stay in the Fight! has no radius; its set is whoever carries the aura effect.
   - A new entry field `badge`: the counter value set on the applied effect (4 for Prepare Fangs). The effect lives 1 round and is swept at combat end like other ally effects.
2. **Cleansing Earth is left out, ticketed.** The temp HP is covered but the text also makes the area difficult terrain that allies ignore, so modelling only the temp HP breaks the completeness rule. It needs the encounter-map terrain zones of #2740 and a per-actor "ignores difficult terrain" read (`scripts/terrain-modes.mjs` has one for some actors). The reporter files it for after #2740 is built.
3. **Bark Orders joins #1949's family** (an ability that grants allies a reaction or action they take later), so there is one design for reaction grants. This spec records only the pointer.
4. **Body Shield and Call Dancers stay out of the module.** Body Shield: the text does not say whether adjacency is judged once or kept up, and it targets two named creatures, so modelling it would be a guess. Call Dancers: the module cannot identify "the dancing night parade"; ticketed only if the owner wants the group identified by name.
5. **Audit and vocabulary.** The two modeled rows move from `unmodeledTarget` to modeled and the fixture fails on a new unreviewed variant, as in #1758.

## Owner-review points

Prepare Fangs follows the mechanical sentence ("allies within 30 feet"), not the flavor line's "Aspis allies". The `hasAuraEffect` filter depends on the live aura effect's flag shape (`flags.pf2e.aura`), which the plan confirms with a read-only live query before building, per CLAUDE.md.

## Testing

`hasAuraEffect` matches an ally carrying the user's Inspiring Aura effect, ignores one carrying another source's and fails closed on unreadable data. Stay in the Fight! gives 10 temporary HP to each affected ally for 1 minute. Prepare Fangs sets the badge to 4, lasts 1 round and a changed description disables the entry. Fixtures carry live-shaped aura effect items with `flags.pf2e.aura` alongside compendium-shaped ones.

## Architecture impact

None expected.

## Deployment impact

`data/` and `scripts/` changes: a world reload after the update.
