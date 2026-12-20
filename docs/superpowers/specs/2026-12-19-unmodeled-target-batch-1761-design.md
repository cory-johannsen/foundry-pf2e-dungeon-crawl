# The 5 unmodeled-target abilities of capability #1761 (#3046)

Refs #3046, #1761, #1590, #1574. Builds on `docs/superpowers/specs/2026-12-10-npc-check-and-debuff-abilities-design.md`, `data/npc-check-abilities.json`, `scripts/npc-check-abilities.mjs` (`LEFT_OUT`) and the golden `tests/fixtures/npc-self-ability-audit.json`.

## Problem

Five abilities (five creature rows) are listed as still never reaching the AI. None is in `data/npc-check-abilities.json`. Each text was re-read (pf2e 8.7.2) against its entry in the family's own `LEFT_OUT`, which already records the reason. Whole-or-nothing applies.

## Review: all five are correctly never-offered

- **Hunted Fear** (Minotaur Hunter): one Intimidation roll applied to all living creatures within 60 feet that hear the minotaur but cannot see it. The module's Demoralize runs once per target, so it would roll once per creature. The +4 circumstance bonus "in a maze or similarly difficult-to-navigate structure" has no readable condition (no maze model), so an entry would roll below the text.
- **Cite Precedent** (Barrister): a Legal Lore DC 20 check, then a -2 circumstance penalty on "the next Diplomacy check an opponent attempts in a legal argument", and later attempts fail "until a new topic with different precedents is being argued". The module has no legal-argument or topic model.
- **Fickle Prophecy** (False Priest): the target is "someone" (no ally or foe is named), and the 1d8+4 temporary HP last "until the false priest removes them by rebuking the target", a rebuke the module has no action for. The linked effect's badge value is a number the table cannot supply.
- **Kharnas's Blessing** (Graveknight of Kharnas): the sigil's -2 status penalty applies only to saves against "any creature that previously served Kharnas"; the linked effect predicates on a `serves-kharnas` roll option the module never sets, and the hazard-bypass benefit has no hazard hook. Applying the effect would be inert.
- **Hypnotic Stare** (Kurnugian Jackal): the -2 Will penalty lasts until the end of the jackal's next turn, but the linked effect expires at the start of that turn (a turn short), and the stare can be held on only one opponent at a time and be dismissed as a free action, neither of which the table expresses.

## Design

No code change. The audit golden's rows for these five move from `unmodeledTarget` to never-offered with the reasons above. Left out (each could be ticketed later): a once-per-group roll for Demoralize, a maze or structure condition, a legal-argument model, a rebuke action, a service-to-Kharnas roll option and hazard-bypass hook, and a one-target-at-a-time stare with a free-action dismissal.

## Owner-review points

None.

## Testing

The audit golden reflects the moved rows; no entry is added, so no new behavior is offered.

## Architecture impact

None.

## Deployment impact

None: audit fixture rows only.
