# Battle-form feats: Spirit Guide Form and Worm Form (#3316)

Refs #3316, #3210, #3211, #3212. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-20-action-feat-choice-allowlists-design.md`.

## Finding

The ticket's premise is half wrong: the pf2e system already implements battle forms. Both feats have a feat-effect in the pack and both are `candidate: list` (2 options) in `tests/fixtures/choice-effects-audit.json`.

- **Effect: Worm Form** carries two `BattleForm` rule elements (purple worm, hybrid): AC 20 + level, Huge size, speeds, strikes, `canCast: true` on the hybrid only.
- **Effect: Spirit Guide Form** uses plain rule elements: `ActorTraits` (incorporeal), `Resistance`, two `Strike` rows, force `DamageDice`.

The module need not reimplement statistics (prefer the system's own implementation). What it lacks is a safe way to offer the feat while the AI is in the form.

## Texts (pf2e 8.7.2)

- Spirit Guide Form: 2 actions, once per day, 1 minute; end early as a free action; "can't use any other actions granted by this archetype" meanwhile.
- Worm Form: 2 actions; "must have enough space to expand into or the ability is lost"; gains the animal trait; can be Dismissed.
- A battle form's attacks are the only Strikes allowed (the system's own rule).

## Design (owner approved 2026-12-26)

A new leaf `scripts/battle-form.mjs`, with the existing choice-effect route:

1. **Allow-lists** (both rows leave `off` in `tests/fixtures/stance-choice-review.json`): Spirit Guide Form `claw`, `jaws`; Worm Form `purple-worm`, `hybrid`. Plain lists in `scripts/feat-effect-choices.mjs`.
2. **Space guard (Worm Form):** offered only when the Huge footprint (4x4 squares) fits at the token's position without crossing a wall or another creature's token; otherwise not offered (the safe reading of "the ability is lost").
3. **Form state:** `inBattleForm(actor)` is true while the system's `battle-form` roll option is set (Worm Form) or the Spirit Guide effect is present. While true the turn loop skips actions the form forbids: spellcasting (the hybrid keeps it through its own `canCast`) and, for Spirit Guide Form, the archetype's other actions. Each gate is a reviewed list, not a guess.
4. **No stacking:** the feat is not offered while any battle form is active.

## Left out (flagged for the owner)

- Re-targeting strike choices needs nothing: the system replaces the actor's strikes and the AI reads them.
- Token resizing is the system's.
- Other battle-form spells (about 50 spell effects carry `BattleForm`; the guard would help them): offering them is separate work; the reporter is asked to file it.

## Plan Task 1

Check, before planning: the exact roll options the system sets for a battle form; the list of actions a battle form forbids, from the system's own text; and where the turn loop already skips actions for a state like this, so the new gate reuses that place.

## Tests (live-shaped)

A live character with the real effect item, the live roll-option array and the live strikes list, through the allow-list and the gates:

- both feats are offered with the allowed choices only;
- Worm Form is declined with a wall or token in the footprint and offered in open space;
- in form, a spell is not offered, and Spirit Guide Form blocks the archetype's other actions;
- a second form is not offered;
- the ratchet record rows are updated for both.

## Architecture impact

A new leaf `scripts/battle-form.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

World reload (module code under `scripts/`).
