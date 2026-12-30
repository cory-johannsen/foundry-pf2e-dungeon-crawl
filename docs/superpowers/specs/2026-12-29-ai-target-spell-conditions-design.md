# A player's plain spell: apply its conditions to an AI-controlled target from the save outcome (#4298)

Refs #4298, #4268, #4259, #4291, #3685, #3924. Stays open as the tracker. Owner-approved design (2026-12-29).

## Problem

The AI-caster path applies conditions only through `applySpellshapeEffects` (it needs a spellshape cast and returns at once on null), so a player's plain spell applies no conditions to an AI-controlled target from its save outcome (named limit of PR #4291).

## What exists (read)

The module reads a spell's conditions per degree in two ways: the hash-pinned reviewed rows of `data/spell-degree-rows.json` through `scripts/cast-debuff-degree-route.mjs` (#3685, #3924), and `parseConditionsByOutcome` on the `@UUID` condition tags in the spell text (what `isDebuffSpellInScope` relies on).

## Rules

The conditions come from the spell's own text, per degree of success; the module invents none.

## Design

1. When an AI target's save outcome is known, apply the spell's conditions in order: a reviewed row first, then the parsed condition tags, through `applyConditionWithReactions` so immunities and reactions apply.
2. If neither source reads the spell, post a GM-only note naming the target and the degree, as today.
3. A single-target, non-damaging spell against a troop is dropped by the existing troop-immunity rule (`troop-segments.mjs`); an area spell applies to each segment separately.
4. Each card applies once, marked on the card as the saves are.
5. **pf2e's own card buttons.** In a GM-less run nobody clicks them. pf2e is believed not to apply spell conditions itself (unverified); the plan's first task confirms it so nothing is applied twice. The existing GM "do not click" note covers the buttons.
6. Left out: penalties and forced movement the existing sources cannot read; they stay in the GM note.

## Tests

A degree row applies its conditions; the parsed-tag fallback applies; an unreadable spell gives the note; troops are respected; one application per card. Fixtures use the live shapes (a degree row, a spell's description text, unlinked tokens).

## Architecture impact

None expected.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
