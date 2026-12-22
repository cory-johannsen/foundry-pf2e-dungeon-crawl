# The `item:hands-held` atom and admitting Inventive Offensive (#3360)

Refs #3360, #3214, #3334, #3348. Date 2026-12-21.

## Real behaviour (pf2e 8.7.2)

- **The atom.** `PhysicalItemPF2e.getRollOptions` emits `item:hands-held:<n>` only when `handsHeld > 0`; `handsHeld` is `carryType === "held" ? equipped.handsHeld ?? 1 : 0` (`pf2e.mjs:47563`). A live held weapon carries `item:hands-held:1` or `:2`; a non-held one carries nothing, so a missing option means 0, not "unreadable".
- **The fallback.** `itemRollOptions` in `scripts/feat-effect-choices.mjs` (compendium-shaped items with no `getRollOptions`) emits only `item:equipped`.
- **The effect.** `Effect: Inventive Offensive` has three ChoiceSets: the weapon (`item:melee` and `gt item:hands-held 0`), the first trait, and the second trait gated by `gte skill:crafting:rank 4` (legendary Crafting; with #3348 an NPC has no rank, so the set is skipped). Two `ItemAlteration`s add the chosen traits while `item:hands-held > 0`.
- **Text the pack does not enforce:** "You cannot add a trait that the weapon already has"; the trait is retained "until you successfully hit and deal damage with the weapon", "only while you wield it", and "only one weapon modified in this way at any time".

## Design (owner approved 2026-12-21)

1. **The atom.** `item:hands-held` joins `COMPARABLE_ATOMS`: the reader returns the `:n` it finds, and 0 when the item supplied roll options but none for hands-held. `itemRollOptions` gains pf2e's own formula for the compendium shape (`carryType === "held"` gives `item:hands-held:<handsHeld ?? 1>`) and `item:melee` for a weapon with no range. Nothing is invented.
2. **Admit `inventive-offensive`** in the allow-list, `endsWithCombat: true`, with a note citing the text. The trait lists keep all eight values, filtered per weapon (3).
3. **The weapon's own traits.** The first and second trait lists drop any trait the chosen weapon already has, by trait family (any `deadly-*` removes `deadly-d6`). This is a specifier call: the pack does not filter, the text says "cannot add a trait that the weapon already has". The chosen weapon comes from the prior pick (`priorPicks`, #3214).
4. **The ending, in new `scripts/inventive-offensive.mjs`.** The effect is removed when the chosen weapon makes a damaging hit (the strike damage seam, matched on the weapon's item id), when the weapon stops being held (`updateItem`, `handsHeld` falling to 0), and at combat end. A new use replaces the previous effect (one weapon at a time). Anything else is the GM's call.
5. **Review record.** Inventive Offensive's row in `tests/fixtures/stance-choice-review.json` changes from `off` to its route; the ratchet test keeps it in step. This closes the #3334 group 1 review for this feat.

## Tests (live-shaped)

A live-shaped weapon whose `getRollOptions("item")` returns `item:melee` and `item:hands-held:1`, and a compendium-shaped one with `system.equipped.carryType`:

- A held melee weapon is offered; a stowed or ranged one is not.
- A missing hands-held reads as 0.
- A weapon with `trip` does not offer `trip`.
- The second trait set is skipped for an NPC.
- A damaging hit by the chosen weapon ends the effect; another weapon's hit leaves it.
- An unwield ends it.
- A second use replaces the first.

## Architecture impact

New `scripts/inventive-offensive.mjs`, imported by `scripts/module.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
