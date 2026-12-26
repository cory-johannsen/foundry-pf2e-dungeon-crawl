# Silent no-op NPC debuff spells (#3924)

Refs #3924, #3900, #3877, #3685. Date 2026-12-26.

## Finding

`parseConditionsByOutcome` (`scripts/agent-candidates.mjs`) reads only conditions written as `@UUID[Compendium.pf2e.conditionitems.Item.…]{Label}` tags. A Failure or Critical Failure paragraph that names a condition without a labelled tag, or says "As failure, but…", parses to nothing, so `castDebuffSpellAndApplyCondition` casts, spends the slot and applies nothing. A parsed condition also carries no duration and no turn-end record, so a "safer parser" cannot fix the class.

Re-derived from the pack (pf2e 8.7.2) with the code's own scope (`isDebuffSpellInScope`: single target, save, no damage, 1 to 3 actions, at least one labelled condition tag): 65 spells in scope; 29 have a Failure or Critical Failure paragraph that parses to nothing while the text names a condition or duration. Paralyze (fixed in #3900) is one, so 28 remain, matching worker-1's count (Temporal Distortion's critical failure, "As failure…", names no condition word). All 28 degree texts were read. Some parse wrongly rather than to nothing: Wilding Word's failure parses to Sickened 1 now, but the text says "each time it damages you".

## Design (owner approved 2026-12-26)

1. **Reviewed degree rows** in `data/spell-degree-rows.json` (the #3685 route, pinned to the pack text by `descriptionHash`, used by the caster path through `spellDegreeRowFor`) for spells whose effect is conditions the module can apply. A row carries each degree's conditions, durations and penalties, and a per-degree GM note for a rider the module does not model. A row replaces the parse, which also fixes the parsed-but-wrong ones.
2. **A never-offered record** for spells whose main effect is not a condition. They leave the offer, so no slot is spent on nothing. The runtime scope check reads the list by `descriptionHash`, so a changed pack text reopens it.
3. **A ratchet.** `tests/fixtures/debuff-spell-review.json` lists every in-scope spell as `parses`, `row` or `never offered` with the reason. A test fails on a new unreviewed pack spell, on a `parses` spell with an empty degree, and on a `row` or `never offered` hash that no longer matches.

## The 28

### Row, fully modelled (5)

- **Mind Games:** failure Stunned 1, critical failure Stunned 2.
- **Magical Fetters:** failure Clumsy 3 plus a -10 ft Speed penalty for 1 minute; critical failure also Slowed 1 for the duration.
- **Confusion:** failure Confused for 1 minute with the existing turn-end save that ends it; critical failure Confused for 1 minute, no save.
- **You're Mine:** critical failure Controlled for 1 round.
- **Manifestation of Spirits:** failure Stupefied 3 for 1 minute; critical failure also Confused for 1 round.

### Row plus a GM note for the unmodelled rider (13)

Heart's Desire (can't use reactions; difficult terrain), Synesthesia (the sense swap), Kiss the Ring (forced Stride and Drop Prone, no hostile actions), Heinous Future (lasts until 8 hours of rest), Dominate (Controlled with the turn-end save; the critical failure's only-on-a-new-order save is a note), Roaring Applause (can't use reactions, Slowed 1, Fascinated), Infectious Comedy (Slowed 1, Prone, no actions or reactions), Ghoulish Cravings (the Sickened floor), Coral Scourge (the escalating Clumsy), Ranage's Circle (Clumsy until it moves; Immobilized or Restrained), Unending Tears (Dazzled, Stupefied 1, can't speak), Vision of Beauty (the move toward the image), Mask of Terror (the wasted action).

### Never offered (10), with reasons

- Wilding Word: conditions on "each time it damages you".
- Root in Place and Cursed Metamorphosis: transformation into a tree or an animal.
- Amalgamizing Leap: fusion and teleport.
- Albatross Curse: roll twice on the next save.
- Charitable Urge: a forced gift of an item.
- Tanglecurse: terrain and a d4 spore table.
- Divinity Leech: counters the target's divine spell.
- Achaekek's Clutch: a curse on persistent bleed.
- Temporal Distortion: a d4 picks one of three conditions.

## Flagged for the owner

- A "row plus GM note" spell applies its conditions and whispers the rest. If a spell that only half works should not be offered, those 13 move to never offered.
- The 36 in-scope spells that already parse are not re-reviewed beyond the ratchet's empty-degree check.

## Plan Task 1

Check the row schema can carry a Speed penalty selector and a per-degree GM note (#3685 and #3799 use the same writer), and how the caster path reaches `spellDegreeRowFor`.

## Left out

Extending the parser; modelling any never-offered effect.

## Tests (live-shaped)

A live NPC caster with a prepared spell and a live-shaped target:

- each row applies the right condition, value and duration per degree;
- a never-offered spell is not a candidate;
- the ratchet fails on an unreviewed new spell, an empty degree on a `parses` spell, and a hash change;
- Paralyze and Enfeeble are unchanged.

## Architecture impact

None beyond rows and a fixture.

## Deployment impact

World reload (data and module code).
