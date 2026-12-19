# Spellshape Chaotic Spell executor (#2163)

Refs #2163, #1856, #1574. Builds on `scripts/spellshape-pending.mjs` (`EXECUTABLE_KINDS`), `scripts/spellshape-state.mjs` (`validateModification`, `changeDamageType`), #1784 (condition source flags) and `docs/superpowers/specs/2026-12-11-spellshape-extend-range-design.md`.

## Problem

`changeDamageType` validates (`{ from[], to }`) but has no executor, and a fixed `to` cannot express Chaotic Spell (level 8 spellshape; bard, oracle, sorcerer, witch, wizard). pf2e 8.7.2: "If the next action you use is to Cast a Spell that deals acid, cold, electricity, fire, or sonic damage, roll a d6. The spell's damage type changes to the type below associated with the result of the roll, and each creature who is damaged by the spell takes the listed additional effect."

| d6 | Type | Added effect on each creature the spell damages |
|---|---|---|
| 1 | Acid | Sickened 1 |
| 2 | Cold | -10 ft penalty to all Speeds until the end of your next turn |
| 3 | Electricity | Off-Guard until the end of your next turn |
| 4 | Fire | Persistent fire damage equal to the spell's rank |
| 5 | Force | No added effect |
| 6 | Sonic | Deafened for 2 rounds |

## Design

1. **One reviewed entry.** `changeDamageType` gains a `table` variant of exactly the six rows above (type, effect); the validator rejects any other table. The entry is pinned by the feat's `descriptionHash` (a changed text disables it), added to the reviewed AI caster allowlist, and `changeDamageType` joins `EXECUTABLE_KINDS`.
2. **Eligibility.** The spell deals acid, cold, electricity, fire or sonic damage (read from the item). Others are filtered out while the record is pending, as other modifications do.
3. **Rolling.** The module rolls the d6 at cast time, never the AI. The roll is shown on the decision card.
4. **Applying the type.** Each damage part of acid, cold, electricity, fire or sonic takes the rolled type; parts of other types are untouched. Immunity, resistance and weakness apply to the new type through the normal path.
5. **Added effect.** Each creature the spell actually damages receives it, with no save. A creature taking 0 damage gets nothing. Sickened 1 and Deafened (2 rounds) are conditions flagged with the source (#1784). Off-Guard and the -10 ft Speed penalty last until the end of the caster's next turn (existing expiry machinery keyed to the caster's turn; the Speed penalty is an effect item). Persistent fire damage equals the cast rank, through the module's persistent-damage path.
6. **Display.** The card shows the roll, the resulting type and the effect line.
7. **Left out.** Other spellshape feats and spells with no matching damage type.

## Owner-review points

"Your next turn" is read as the caster's next turn. A creature whose damage is reduced to 0 by resistance receives no effect, reading "damaged by the spell".

## Testing

Qualifying spell offered, others filtered; each of the six results sets the type and effect; a part of another type is untouched; immunity, resistance and weakness apply to the new type; a creature taking no damage gets no effect; persistent fire uses the cast rank; a non-reviewed table is rejected and a changed text hash disables the entry. Fixtures carry the live shape of the pending record, damage parts and effect items as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
