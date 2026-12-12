# Fanatical Frenzy and Bully's Rage (#1586)

Refs #1586, stays open as the tracker. The `requirementPredicate` screen (`docs/superpowers/specs/2026-12-04-requirement-predicate-screen-design.md`) left four abilities with no ticket: Bully's Rage, Fanatical Frenzy, Scent of Blood and Drunken Rage (the Drunkard). This spec gives them owners.

**Builds on:** #1668's rage table (`data/npc-rage-abilities.json`, `scripts/npc-rage.mjs`, `LEFT_OUT_RAGE`), #1686's own-state table (`scripts/npc-own-state.mjs`) and #1688's event log (`scripts/creature-events.mjs`). Texts are from pf2e 8.7.2.

## The abilities

- **Fanatical Frenzy** (8 creatures, 4 audit rows; Cultist, Screaming Grub Cultist and Priest, Deskari Cultist, Div Worshipper, Weak Div Worshipper, Groetus's Chosen, Vaggas the Fanatic): "Requirements The cultist has taken damage and is neither Fatigued nor already in a frenzy. Effect The cultist flies into a frenzy that lasts 1 minute. While frenzied, the cultist gains a +1 status bonus to attack rolls and a +2 status bonus to damage rolls, and they take a -2 penalty to AC. The cultist can't voluntarily stop their frenzy. After their frenzy, the cultist is fatigued."
- **Bully's Rage** (Bugbear Bully): "Requirements The bugbear bully has dealt damage to a creature or knocked a creature Prone since the start of its previous turn. Effect The bully gains a +2 status bonus to Intimidation checks and damage until the end of its turn."
- **Scent of Blood** (Beast Eidolon): requires "a creature within the eidolon's scent range is taking bleed damage"; 10 temporary HP, +4 damage, Off-Guard, 1 minute, Fatigued for 1 minute after.
- **Drunken Rage** (Drunkard): requires "is drunk" and ends when the drunkard sobers up.

## Approaches

1. **Fanatical Frenzy and Bully's Rage; Scent of Blood ticketed, Drunken Rage recorded (chosen).**
2. Fanatical Frenzy only. Smaller, but Bully's Rage is the same kind of predicate over the same log. Rejected.

## Design

1. **Two new requirement predicates**, in the existing predicate vocabulary and validator, so an entry naming an unknown predicate is rejected:
   - `hasTakenDamage`: true when the creature's current HP is below its maximum.
   - `dealtDamageOrKnockedProne`: true when an event in the creature's previous or current turn lists a damaged target (`damagedIds`), which matches "since the start of its previous turn".
2. **Fanatical Frenzy.** Four entries join the #1668 rage table, one per distinct description hash. Each requires `hasTakenDamage`, not Fatigued and not already frenzied. The effect is as written. The four rows leave `LEFT_OUT_RAGE`.
3. **Bully's Rage.** One entry in the own-state table requiring `dealtDamageOrKnockedProne`. The effect is the +2 status bonus to Intimidation checks and damage until the end of its turn, granted through the linked bestiary effect.
4. **Owner-review points.**
   - "Has taken damage" is read as HP below maximum. A creature healed back to full no longer counts, though the text says only "has taken damage". The event log records damage dealt, not damage taken by the creature itself, and adding that record is a larger change.
   - "Knocked a creature Prone" is read only if the log records it. The log keeps damaged targets, not conditions. If the plan finds Prone is not recorded, the predicate reads the damage half only and the entry says so; that under-offers and never offers wrongly.
5. **Left out.** Scent of Blood, filed by the reporter (a scent range and live bleed damage on a nearby creature, a sensing model the module does not have). Drunken Rage stays unmodelled with its reason recorded in `LEFT_OUT_RAGE` ("is drunk" and "sobers up" have no state; one creature, no ticket). Drain Qi is already recorded as unmodelable.

## Testing

`hasTakenDamage` is false at full HP and true below it. `dealtDamageOrKnockedProne` is true with a damaged target in the previous or current turn, false after a miss or no event, and a stale event from two turns ago does not count. Fanatical Frenzy is offered after damage and not at full HP, not while Fatigued or already frenzied, its numbers match the text, and its four rows move from not-offered to offered in the audit golden. Bully's Rage is offered after dealing damage and not otherwise, and its +2 ends at the end of the turn. A changed text disables an entry; Scent of Blood and Drunken Rage stay not offered with their reasons; `MIN_OFFERED_COUNT` is raised for the rows that moved. The ticket stays open as the tracker; a live check has an AI Cultist take damage and enter its frenzy, and a Bugbear Bully hit someone and use Bully's Rage.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
