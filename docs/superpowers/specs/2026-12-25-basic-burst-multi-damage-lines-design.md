# Basic-save bursts with a second damage line no trait limits (#3651)

Refs #3651, #3481, #3648, #3649, #3653. Date 2026-12-25.

## The texts (pf2e 8.7.2)

| Text | Carrier | Damage | Also |
|---|---|---|---|
| Poisoned Bolts | Ratfolk Shank Squad | 2d6 piercing plus 2d6 poison, Reflex DC 22, 10-ft burst within 60 ft | shrinks to 5 ft at 2 segments |
| Fire in the Hole! | Brastlewark Sapper Squad | 2d6 fire plus 1d6 bludgeoning, Reflex DC 18, 10-ft burst within 30 ft | critical failure: Deafened for 1 round |
| Apocalyptic Roar | Executor Archdragon (two creatures) | 9d8 sonic plus 6d12 spirit, Will DC 44, 30-ft burst within 120 ft | once per day |
| Seiya! Soiya! | Dancing Night Parade | 3d10 sonic plus 4d6 mental, Will DC 41, 10-ft burst within 20 ft | squares wording (#3648) |

**Laruhao is not a second copy.** It has no ability named Seiya! Soiya!. Its "Dance, Puppets, Dance!" says "the dancing night parade can use either Seiya! Soiya! or the two-action version of Wasshoi! Wasshoi! as a reaction": a leader commanding an allied troop, out of scope here.

## Why the family refuses a second unlimited line

- The validator rejects it: "damage[i] must be limited by onlyTraits (a second line no trait limits is not modeled)".
- The executor rolls each line once for the ability and calls `applyBasicSaveDamage` once per line per creature (`scripts/npc-basic-burst-execute.mjs`, ~124). That is harmless for Sacred Salvo, where the second line hits only undead.
- For two lines that hit every creature it applies one effect as two separate damage applications: a creature brought to 0 HP by the first line is then damaged while dying, so its dying value rises a second time. RAW the whole effect is one damage instance with several damage types, applied once. The pack's own `@Damage[3d10[sonic],4d6[mental]|options:area-damage]` is one roll with two parts.

## Design (owner approved 2026-12-25): one damage application per creature, then four rows

1. **Roll every line once for the ability, apply once per creature.** The executor builds one `DamageRoll` holding all the row's lines, so every creature shares the same dice. For each creature it applies that roll once, with the lines that do not hit it dropped (a trait-limited line, such as Sacred Salvo's vitality, is dropped for a creature without the trait). The roll is posted as one chat message ("2d6 piercing + 2d6 poison"). The plan's first task checks how pf2e builds a multi-instance roll and how it halves and applies resistances per instance, then reproduces that exactly. Roll results are keyed by line index, so two lines of one type cannot collide.
2. **Lift the validator rule.** A second unlimited line becomes valid and the audit stops reporting it as uncovered. Sacred Salvo's row moves to the single-application path with its tests unchanged.
3. **Rows now (2 texts):** Poisoned Bolts and Seiya! Soiya! (with #3648's squares guard).
4. **Rows that wait (2 texts):** Fire in the Hole! waits on #3649's `riders` (the Deafened critical failure); Apocalyptic Roar waits on #3653's frequency capability.
5. **Left out:** "Dance, Puppets, Dance!" (a leader using an ally troop's ability as a reaction); the reporter is asked to ticket it.

## Tests (live-shaped)

An unlinked Ratfolk Shank Squad and Dancing Night Parade from the pack items, with creatures from the real pack:

- A creature at 1 HP that fails the save is damaged once and its dying value rises once, not twice.
- A creature with piercing resistance 5 and poison immunity gets each instance reduced separately.
- A success halves; a critical success takes none.
- Sacred Salvo still gives vitality to undead only.
- A changed pack text disables the row.

## Architecture impact

`scripts/npc-basic-burst.mjs`, its executor and the audit tool, with no new import; `update-architecture-docs` only if the imports change.

## Deployment impact

World reload.
