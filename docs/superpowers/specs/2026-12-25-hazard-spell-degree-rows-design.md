# Hazard condition spells: a reviewed spell-degree table (#3685)

Refs #3685, #3449. Date 2026-12-25.

## What exists today

- `runCastStep` (`scripts/hazard-routine-cast.mjs`) rolls the d6, builds a proxy caster and calls `castAreaSpellAndApplySaves`, which rolls saves and damage only. The Wheel of Misery's faces 1 (Sleep), 2 (Paralyze), 4 (Blindness) and 6 (Enfeeble) are `gmCard` rows, so it runs only 2 of 6 faces.
- The module already has the pieces for conditions: `applyNpcAbilityDegree` (in `dungeon-combat.mjs`) applies a degree row's conditions with durations in seconds, the caster's next turn start (`actorNextTurnStart`), the target's next turn start (`targetNextTurnStart`), timed penalties and `immuneSeconds`; expiry runs through the `npcAbilityExpiry` store on turn change and on the world clock. The area-degree executors reach the core through an injected object, with no import of the combat core (#2388). `ongoing-schedule` records "a new Will save at the end of each of its turns" (`repeat: { atTurnEnd: true }`).
- Nothing joins "cast this spell" to "apply a reviewed per-degree row". The existing debuff resolver applies bare conditions with no durations.

## Design (owner approved 2026-12-25)

1. **A reviewed table `data/spell-degree-rows.json`.** One row per spell, keyed by spell slug and pinned by the `descriptionHash` of the pack spell text (whole-or-nothing). Each row: the save, an `area` (`single` or `burst` with feet) and four degree rows in the degree vocabulary the module already applies, taken from the pack texts in the plan, never from memory:
   - Sleep (5-ft burst, Will): success a -1 status penalty to Perception for 1 round; failure Unconscious for 1 minute; critical failure for 1 hour.
   - Paralyze (1 creature, Will): success Stunned 1; failure Paralyzed 1 round; critical failure Paralyzed 4 rounds plus the recurring-save record.
   - Blindness (1 creature, Fortitude): success Blinded until its next turn begins (`targetNextTurnStart`); failure Blinded 1 minute; critical failure Blinded with no expiry; `immuneSeconds: 60`.
   - Enfeeble (1 creature, Fortitude): success Enfeebled 1 until the start of the caster's next turn (`actorNextTurnStart`, the hazard's own turn); failure Enfeebled 2 for 1 minute; critical failure Enfeebled 3 for 1 minute.
2. **A new module `scripts/spell-degree-cast.mjs`** exports `castSpellDegreeRow(core, caster, targets, spell, row)`: it casts through the same proxy path as the other faces, rolls each target's save through the core's `rollSaveWithReactions`, then calls the core's `applyDegree` for that target's degree. Sleep's area variant is the target list: every creature in a 5-ft burst centred on the nearest creature, using the burst-target helper the Wheel already uses for Caustic Blast.
3. **One call-through in `dungeon-combat.mjs`:** a single exported core object `SPELL_DEGREE_CORE = { castSpellEntry, rollSaveWithReactions, applyDegree: applyNpcAbilityDegree, ... }`, in the style of `AREA_DEGREE_CORE`. No logic goes into the frozen file.
4. **The Wheel's faces 1, 2, 4 and 6 become `kind: "degreeSpell"`,** dispatched by `runCastStep`, so all six faces run. A face whose table row is missing or whose spell text hash changed stays a GM card with the plain-words reason (#3705).
5. **Paralyze's recurring save** reuses the existing `atTurnEnd` ongoing record. The plan's first task reads what that record automates for a non-NPC carrier and writes it down; any part left to the GM becomes a card line. No new mechanism is invented.
6. **Other users.** Only the Wheel of Misery in the hazards pack casts these four spells. Creatures' spell debuffs keep the existing bare-condition path and are out of scope.
7. **Left out:** a general spell engine and other spells; the table grows by a row per spell when something needs it.

## Tests (live-shaped)

An unlinked Wheel of Misery with its real pack routine, creatures as live actors (conditions as items, saves as statistics):

- Each face at each degree applies exactly the row's conditions, durations and expiry entries.
- Sleep's burst catches an ally of the nearest creature, and each creature rolls its own save.
- Blindness records the 60-second immunity; a second cast inside it applies nothing.
- A changed Sleep text keeps face 1 a GM card with the reason.
- Pack-shaped and live-shaped condition slugs match.

## Architecture impact

New `scripts/spell-degree-cast.mjs` imported by `scripts/hazard-routine-cast.mjs`; a new core object wired in `scripts/dungeon-combat.mjs` and `scripts/module.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
