# The Voricose's Surgical Rend, and no wound bonus on Rend (#2049)

Refs #2049, stays open as the tracker. Follow-up to #1763 (`docs/superpowers/specs/2026-12-10-npc-strike-leftovers-design.md`), with the owner's OK; the scope addition (Rend gets no wound die) is the owner's decision of 2026-12-10.

**Builds on:** #1763's shipped Surgical Rend (`scripts/surgical-wound.mjs`, `executeRend` and `handleDamageRollForWound` in `scripts/dungeon-combat.mjs`, the `rend` override table).

## Findings

- The Stolen Fate Voricose's Surgical Rend ("This functions as Rend, dealing claw damage", then the same wound wording) has a different text hash from the Interlocutor's, so #1763's entry does not match it. Its item also carries `DamageDice 1d6 precision` with selector `strike-damage` and predicate `target:effect:surgical-rend`: its own Strikes already deal the extra die against a creature carrying the Surgical Rend effect. The Interlocutor's item has no such rule.
- The module's wound hook (`handleDamageRollForWound`) adds a separate 1d6 to any weapon or melee damage card against a wounded target. On a Voricose Strike that already carries the rule's die, a wounded target would take the die twice.
- `executeRend` rolls the claw damage through `rollStrikeDamage`, which creates an ordinary weapon damage card, so the hook adds the wound's 1d6 to a Rend. Rend is not a Strike, and the text says only "Strikes against the creature" deal the extra die.
- The shared excluded-trait list (undead, construct, ooze, plant, fungus, elemental, incorporeal) is the one the owner approved on #1763. The system's own `modeOfBeing` already excludes undead and construct as non-living; the rest are the reviewed reading of "organs and muscle". It is confirmed here and unchanged.

## Approaches

1. **Voricose entry, skip the follow-up when the attacker's own rule already adds the die, and mark Rend cards (chosen).**
2. Edit or strip the Voricose's own rule. Alters a system item and breaks on the next system update. Rejected.
3. Drop the module follow-up for module-rolled NPC Strikes altogether. Loses the bonus for every other attacker. Rejected.

## Design

1. **Voricose entry.** A second entry in the `rend` override table, pinned by the Voricose's own `descriptionHash` and `verifiedText`, with limb `claw` and the same wound parameters as the Interlocutor's (the system's Surgical Rend effect, the shared excluded-trait list). It runs through the existing `executeRend`.
2. **No double application.** The hook skips a damage card when the attacking actor carries an item whose rules include a `DamageDice` predicated on `target:effect:surgical-rend`: that rule already added the die to the Strike's own roll. Every other attacker still gets the module's follow-up. The check reads the card's origin actor and is generic, so it covers any creature with such a rule. A critical hit doubles precision dice on both paths alike.
3. **Rend gets no wound die.** `executeRend` marks the damage card it creates with a module roll option on the card's context (for example `pf2edc:rend`), and the hook skips any card carrying it, whether or not the target is wounded. The plan picks the exact mechanism (an option passed to `rollStrikeDamage`, or a message flag set before the card is created) and verifies it reaches `message.flags.pf2e.context.options`.
4. **Audit.** The Voricose's row in group J moves from unmodeled to modeled, and #1763's group J note is updated.

## Testing

The Voricose entry matches its own hash and not the Interlocutor's, runs as Rend with limb claw and wounds a living target; a Voricose Strike against a wounded target gets no module follow-up, a Strike by any other attacker still does, and a creature without the rule is unaffected; a Rend damage card on a wounded target gets no 1d6, a Strike card on the same target does, and Rend's own wound still lands; the trait-list test passes and the audit fixture is updated.

## Architecture impact

None.

## Deployment impact

A runtime change to a damage hook; the plan confirms whether a world reload is needed.
