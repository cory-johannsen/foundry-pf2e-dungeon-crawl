# Area damage: one roll per cast (#4485)

Owner ruling (2026-12-30): one damage roll per area cast or trigger; each creature's save, halving, doubling and resistances apply separately to that roll. A per-occurrence effect (a creature's own end-of-turn aura save, an ongoing emanation at each creature's turn) is a separate trigger per creature and keeps one roll each.

## One roll per cast (changed or already shared)

| Route | File | Status |
|---|---|---|
| Unleash Psyche emanation | `unleash-psyche.mjs` | changed: `onceRoll`, rolled when the first creature takes full damage |
| Area spell with a save (`castAreaSpellAndApplySavesMarked`, covers Wheel of Misery) | `combat-npc-abilities.mjs` | changed: the spell's own card rolled once |
| Tier-scaling area spell | `combat-strike-executors.mjs` | changed |
| Auto-hit area spell (save tier and no-save flat) | `combat-strike-executors.mjs` | changed |
| Dual area spell, harm loop (heal loop keeps its own rolls) | `combat-spell-executors.mjs` | changed |
| Breath weapon, cone or line | `combat-strike-executors.mjs` | changed |
| Devastating Spellstrike emanation | `combat-strike-executors.mjs` | changed |
| Area-degree cone (Thrash and kin) | `npc-area-degree-execute.mjs` | changed: one roll per distinct damage formula (a different degree can give a different formula) |
| Foe-area damage (`foeAreaDamage`) | `combat-npc-abilities.mjs` | changed: one roll posted once |
| `rollSharedDamageAndSaves`, point-area save, Blood Spray | `combat-spell-executors.mjs`, `blood-engorged.mjs` | already one roll (untouched) |

## Per-occurrence (unchanged on purpose)

The end-of-turn aura save (`npc-aura-save.mjs`), the ongoing emanation (`npc-ongoing-execute.mjs`), and the per-turn region effects roll once per creature per occurrence.

## Not swept here

Routes not listed (mandible frenzy, swarming bites and other single-target or multi-strike abilities) are not area casts and keep their rolls.
