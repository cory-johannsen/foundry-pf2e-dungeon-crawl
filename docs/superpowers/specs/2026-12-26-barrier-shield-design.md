# Barrier Shield: representing a spell-created barrier (#3984)

Refs #3984, #3339. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-26-take-cover-derived-level-design.md` (Barrier Shield recorded never offered there).

## Text (pf2e 8.7.2)

Barrier Shield (Spell Trickster archetype feat 4, no action): "When you cast Shield, you can modify the spell to create a solid barrier you can use for Cover, but not for blocking. You can't use the Shield Block reaction when the spell is modified in this way, but you (and only you) can spend an action to Take Cover to gain standard cover from it." The Shield cantrip lasts "until the start of your next turn"; its Shield Block ends the spell.

## Token, wall or Region? None

The text gives the barrier no position, size or hit points, and it is usable by "you (and only you)". `scripts/cover-calc.mjs` takes `coverCells` that give standard cover to every attacker whose line crosses them, so a placed token, wall or Region would give cover to everyone (contradicting "only you") and would invent a location the text does not state. What the text grants is three things, all on the caster:

1. The barrier is a "feature that allows you to take cover" for its caster (Take Cover's requirement is "near a feature that allows you to take cover").
2. Take Cover from it gives standard cover ("gain standard cover from it"): Take Cover's own "otherwise standard" outcome, not stepped up to greater by the barrier alone.
3. No Shield Block while the modified Shield is up; the barrier ends with the spell.

## Design (owner approved 2026-12-26)

1. A caster-held module effect "Barrier Shield" (no rule elements), created when the modified Shield is cast, with the Shield spell's own duration (until the start of the caster's next turn), flagged `barrierShield: true`.
2. #3339's Take Cover requirement gate (its "near a feature" check) accepts this flag as a feature, and its level function returns standard, not greater, when the barrier is the only source (existing standard cover from elsewhere still steps up, per Take Cover's own text).
3. Take Cover from the barrier is linked to it: the Cover effect it creates is tagged `fromBarrierShield` and is removed when the Barrier Shield effect ends, because the cover is "from it".
4. Shield Block is withheld: the reaction collector refuses the Shield spell's block while the effect is present.
5. The modification is a casting choice following the spellshape machinery (`scripts/spellshape-state.mjs`) for a cast-time modification; the feat's hash is pinned.

My calls, flagged for the owner: policy: the AI modifies Shield only when the caster cannot Shield Block anyway (no Shield Block feat or reaction), so the modification costs nothing; otherwise it keeps the default block; the text does not say when to choose it, so this is a named reading. No placed object: a visible barrier token would be a different design (a cover item that gives cover to all).

## Left out

Barrier hit points or destruction (the text gives none); a barrier visible on the map.

## Plan Task 1

Confirm the AI casts the Shield cantrip today and where its Shield Block is collected; how the spellshape machinery records a cast-time modification; and the live shape of Take Cover's requirement check from #3339.

## Tests (live-shaped)

A live Spell Trickster with the real feat and Shield spell, and live tokens on a grid:

- a modified Shield creates the Barrier Shield effect with the spell's duration, an unmodified one does not;
- Take Cover is offered next to no other feature and yields standard cover;
- the cover is removed when the barrier ends;
- Shield Block is not offered while it is up;
- a caster with Shield Block keeps the default;
- a drifted feat text is ignored.

## Architecture impact

None expected (extensions in existing modules; the plan checks).

## Deployment impact

World reload (module code under `scripts/`).
