# Energy Ablation: a cast-time resistance grant on the spellshape subsystem (#4038)

Refs #4038, #3337, #3359, #1120. Date 2026-12-27. This spec replaces the Energy Ablation section of `docs/superpowers/specs/2026-12-26-cast-spell-derived-choices-design.md` (its `lastSpellCastInstead` mode); the rest of that spec stands.

## What was found (pf2e 8.7.2)

- Text (wizard 2, spellshape, 1 action): "If your next action is to Cast a Spell that deals at least one type of energy damage (acid, cold, electricity, fire, force, sonic, vitality, or void), you gain resistance to an energy damage type of your choice equal to the spell's rank. The resistance lasts until the end of your next turn. You get the resistance regardless of whether or not your spell dealt damage."
- The pack already has the resistance as an effect: `Effect: Energy Ablation` (feat-effects) has two ChoiceSets, `energyAblationType` (all energy types) and `energyAblationRank`, and a `Resistance` rule using both; duration 1 round, expiring at turn end. The AI path copies that effect and sets the two picks (as #3359's `applyChoice` does); it builds no resistance by hand.
- Pack data discrepancy: the feat's own `ItemAlteration` that links the effect to a spell card is predicated on the traits acid, cold, electricity, force, sonic, vitality and void: fire is missing though the text lists it. The text is the source of truth, so the AI path includes fire. A player casting a fire spell gets no card link from the system; that is outside this ticket and goes to the reporter.
- The spellshape machinery (`scripts/spellshape-state.mjs`, `scripts/spellshape-pending.mjs`): the feat records a pending modification and `applyPendingSpellshape` keeps only the spell candidates the modification applies to; `applies()` already reads a candidate's `damageTypes` for Chaotic Spell. The one thing that does not fit is `scripts/feat-action-shapes.mjs:324`, which refuses a feat with a `selfEffect`.

## Design (owner approved 2026-12-27)

A seventh modification kind, `selfResistance`, one entry and not eight (the type is chosen at cast time, so one record carries the list of the eight types):

1. Pin and kind: `ENERGY_ABLATION_PIN_HASH` (the feat's text hash, like `CHAOTIC_SPELL_PIN_HASH`) in `classifySpellshape` produces `{ kind: "selfResistance", types: [the eight], effectUuid }`. `validateModification`, `EXECUTABLE_KINDS`, `sameModification` and `describeModification` learn the kind. A drifted text is ignored.
2. The selfEffect carve-out: `feat-action-shapes.mjs` lets this one pinned feat past its `selfEffect` refusal.
3. Which spells: `applies()` keeps a spell candidate only when its `damageTypes` include one of the eight; a non-energy spell is filtered out, as the text requires. No damage has to land.
4. At cast time: `applyModificationToCast` returns `{ selfResistance: { type, rank } }`. After a successful cast (not a failed start, as `spellshapeCastFailed` already tests) the executor creates the effect copy on the caster with the type and rank picks set. A cast that fails to start keeps the pending record and creates nothing.
5. Rank is the cast rank, taken from #3337's cast stamp; a cantrip uses its auto-heightened rank.
6. Type pick (my call, flagged): the energy type the opponents are most known to deal (counting their Strikes' and spells' damage types), ties by table order; with none known, the cast spell's own type.
7. Offer policy for the feat (my call, flagged): offered only when a ready energy-damage spell candidate exists (otherwise the pending record would be wasted), at least 2 actions remain, and at least one opponent is known to deal an energy type; once per turn, as every spellshape.

## Left out

A player's casts (they keep the system's native card link, which omits fire); per-type entries; a `createChatMessage` cast-time hook (the AI executor already knows the cast succeeded).

## Plan Task 1 (live)

Read the live shape of a spell candidate's `damageTypes` (Set vs Array) and rank; how the effect copy's `rulesSelections` are stored once the picks are set; where the executor consumes the cast options; and what `FEAT_STATE_META` needs for a new row.

## Tests (live-shaped)

A live wizard with the real feat and spells:

- energy-damage spells (including a fire one) are kept and a non-energy spell is filtered out;
- a cast creates the effect with the chosen type and the cast rank, and the resistance shows on the actor;
- a failed cast creates nothing and keeps the record;
- a heightened cast and a cantrip give their own ranks;
- the type pick follows the opponents' damage;
- a drifted text is ignored;
- the audit row moves from "candidate: query".

## Architecture impact

None expected (edits to existing modules).

## Deployment impact

World reload (module code under `scripts/`).
