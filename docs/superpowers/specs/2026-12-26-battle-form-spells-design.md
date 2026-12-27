# Offering the other battle-form spells to the AI (#3958)

Refs #3958, #3316, #170. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-26-battle-form-feats-design.md` and its plan `docs/superpowers/plans/2026-12-26-battle-form-feats.md` (new leaf `scripts/battle-form.mjs`: `inBattleForm`, `hugeFootprintFits`, `formForbids`).

## Re-derived from the pack (pf2e 8.7.2)

27 spells say "battle form" (the reporter's count; the request's "about 50" was loose). Each spell's effect items were read for their rule elements. Where a spell lists several effects (Dinosaur Form 6, Demon Form 5, Devil Form 4), the choice of form is the choice of effect, not a ChoiceSet.

## Classification (owner approved 2026-12-26)

The completeness rule: a spell is offered only when the system's own rules carry every benefit in its text.

| Group | Spells | Decision |
|---|---|---|
| A: offered (19), effect rules a closed set (`BattleForm`, `ChoiceSet`, `DamageDice`, `FlatModifier`, `Resistance`, `AdjustStrike`, `AdjustModifier`, `Strike`, `Note`) | Pest Form (1), Devouring Dark Form (1), Animal Form (2), Insect Form (3), Ooze Form (3), Aerial Form (4), Dinosaur Form (4), Elephant Form (4), Fey Form (4), Aberrant Form (5), Elemental Form (5), Plant Form (5), Daemon Form (6), Demon Form (6), Sacred Form (6), Angel Form (7), Cosmic Form (7), Primal Herd (10), Devil Form (6; one `RollOption` to review) | Offered, each a hash-pinned reviewed row. |
| B: never offered (8) | Dragon Form (`GrantItem` breath weapon plus `ItemAlteration` and `DamageAlteration`), Element Embodied (`Aura`), Monstrosity Form (`Aura`, `GrantItem`), Nature Incarnate (`Aura`), Apex Companion (no `BattleForm`: a size and temporary-HP spell), Avatar, Familiar Form, The Everfull Moon (no effect item at all) | Recorded with the reason: the effect does not carry the text, or there is nothing to apply. |

## Design

1. A reviewed table `data/battle-form-spells.json`, one row per group A spell, pinned by `descriptionHash`: the effect UUIDs (one per form where the spell has several), cast cost, rank, duration, and each effect's `Note` text for the card. A changed description disables only its row.
2. The form is the effect: for multi-effect spells the AI's candidate list has one entry per effect (capped at 8, `CHOICE_ENTRIES_PER_FEAT_CAP`); for a ChoiceSet spell the existing choice machinery narrows the legal picks.
3. A self-cast route: the existing buff-spell path (`castBuffSpellAndApply`, which fetches the spell-effect UUID and creates it on the target) targets allies; this adds a self target for these rows, then applies the chosen effect with the pick baked in.
4. Reuse #3316's helpers (`inBattleForm`, `hugeFootprintFits`, `formForbids`, no stacking) once its plan lands: a Huge form is offered only when the footprint fits, and nothing is offered while any battle form is active.
5. Ratchet `tests/fixtures/battle-form-spells-review.json`: all 27 as `row` or `never offered + reason`; it fails on a new pack spell or a changed hash.

## My calls (flagged for the owner)

- Offer policy: a battle form removes spellcasting (except where the effect says `canCast`), so a caster turning into a bear wastes its spells. A form is offered only when the actor has no ready attack, debuff or heal spell candidate this turn and its own best Strike is weaker than the form's; for a non-caster that is simply "the form's Strike beats mine". This is a named reading, not a rule from the text.
- Which form: the best expected Strike damage (from the effect's strikes and attack modifier), ties by table order.
- Group B stays out even where strong (Dragon Form), because its breath weapon or aura is not carried.

## Left out

Group B; any form that grants a Speed type the AI's movement cannot use (the plan lists them).

## Plan Task 1

Read each group A effect live (the ChoiceSet flags, whether the form's `Note` rules matter in play) and the live shape of the spell's cast cost and slot use for a self cast.

## Tests (live-shaped)

A live caster and a live fighter with real spell items, spell effects and slots:

- a form is offered to the actor with no ready spells and refused to one that has them;
- only the best-damage form is chosen and the effect is created with the pick baked in;
- a Huge form is refused when blocked;
- a second form is refused while one is active;
- a changed description drops one row;
- the ratchet fails on an unlisted spell.

## Architecture impact

A new table and a self-cast route in existing modules; the plan checks `docs/architecture.md`.

## Deployment impact

World reload (module code under `scripts/` and `data/`).
