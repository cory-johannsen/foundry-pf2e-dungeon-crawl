# Flanking a troop (#2938)

Refs #2938, #2530, #769. Date 2026-12-26.

## Rules text

Troop Defenses (pf2e 8.7.2 glossary, NPC Core): "Troops are composed of many individuals, represented by four 'segments' on a battle grid. Each segment is 10 feet on each side ... You can measure flanking, cover, and the like using the center of any segment." Nothing in the text says a troop cannot be flanked.

## The system

The pf2e NPC class sets `attributes.flanking.flankable = !traits.includes("troop")` (`pf2e.mjs` ~37850). That one derived flag switches flanking off in two places:

- `Token#canFlank` returns false for a non-flankable target, so `isFlanking`, the attack-roll flanking check and the Flanked badge (`scripts/flanking-indicator.mjs`, which only asks `isFlanking`) all say no;
- `isOffGuardFromFlanking` returns false, so the off-guard flanking gives is never applied.

The geometry is already right once the flag is true: each segment is its own token, so `onOppositeSides` measures from the center of the segment token that was targeted.

## Design (owner approved 2026-12-26)

1. **A new leaf `scripts/troop-flankable.mjs`** wraps the NPC actor's `prepareDerivedData` and, after the system's own preparation, sets `system.attributes.flanking.flankable = true` for an actor carrying the `troop` trait. Nothing is stored (no effect item, no flag), so nothing goes stale on a segment token, a copied troop or an import. It registers once inside `Hooks.once("ready")` and installs once, guarded like the existing `applyDamage` wrapper.
2. **An explicit rule-element off switch is respected.** The module's own Timed Self-State writes `flankable: false` through an `ActiveEffectLike` (`scripts/npc-timed-self-state.mjs`). Rule elements run inside the system's `prepareDerivedData`, before the wrapper, so the wrapper must set `true` only when the value is still the system's trait-derived `false`. Plan Task 1 confirms the cheapest reliable test (for example comparing against the trait-derived base value after rule elements).
3. **Flanking uses the segment that was targeted** (my reading of "any segment"): a flank on a segment needs two allies on opposite sides of that segment's own 10-foot square. The four segments are not merged into one shape.
4. **The attacker side is unchanged:** each segment already flanks as its own token.

## Flagged for the owner

"Measure flanking ... using the center of any segment" is read as "the segment being attacked". Treating the whole troop as one big shape would let two characters on opposite sides of the troop flank a segment they are not adjacent to; not recommended.

## Left out

Cover from a troop's segments (the same sentence mentions it; this ticket is flanking only, and cover reads the target token's own geometry).

## Tests (live-shaped)

A troop NPC with `system.traits.value` as an Array containing `troop`, as synthetic token actors on a real grid:

- the prepared `attributes.flanking.flankable` is true for a troop and still false for a creature with `flankable: false` from a rule element;
- two PCs on opposite sides of one 10-foot segment: `isFlanking` is true and the target gets off-guard on the attack roll;
- two PCs on opposite sides of the whole troop but not of the targeted segment: not flanking;
- the Flanked badge appears on the flanked segment only;
- non-troop creatures are unchanged.

## Architecture impact

One new leaf `scripts/troop-flankable.mjs`, imported by `scripts/module.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code under `scripts/`).
