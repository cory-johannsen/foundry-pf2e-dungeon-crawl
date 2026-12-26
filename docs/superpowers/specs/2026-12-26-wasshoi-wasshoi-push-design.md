# Wasshoi! Wasshoi!: a cost-scaled area save with a push (#3840)

Refs #3840, #3735, #2230, #3270. Date 2026-12-26.

## Rules text

Dancing Night Parade, Wasshoi! Wasshoi! (`fists-of-the-ruby-phoenix-bestiary/book-3-king-of-the-mountain/dancing-night-parade.json`, tag pf2e-8.7.2; the structured action count is 1, the text says "1 to 3"; once per round): "The night parade dances with wild abandon, unintentionally striking nearby creatures. It deals damage to each adjacent creature (DC 41 basic Reflex save), and any creature that fails its save is pushed 10 feet in any direction as the night parade bounces it overhead. The damage depends on the number of actions. 1: 1d10+7 bludgeoning. 2: 4d10+14 bludgeoning. 3: 6d10+14 bludgeoning."

## What exists today

The #2230 family (`scripts/npc-cost-scaled-area-save.mjs`, `scripts/mandible-frenzy.mjs`) already has one cost row per action count with a formula and type, `oncePerRound` (#3270, Crush Skulls), the 5-foot emanation used as "adjacent", troop segments (`segmentEnemiesInEmanation`), and `executeCostScaledAreaSave`, which rolls the damage once, has each victim save separately and returns `failedIds`. `grep -i Wasshoi` finds nothing in `data/` or `scripts/`. The only missing part is the push; `pushTokenAway(combat, combatant, target, squares)` is the existing push.

## Design

1. **A reviewed entry** in `data/npc-cost-scaled-area-saves.json`: name "Wasshoi! Wasshoi!", pinned by `descriptionHash`, `emanationFeet: 5`, `save: reflex`, `dc: 41`, `oncePerRound: true`, costs `1d10+7`, `4d10+14` and `6d10+14` bludgeoning (all `recordsFailures: false`), `heldBy: ["Dancing Night Parade"]`.
2. **A new optional field `pushOnFailure: { feet: 10 }`**, valid on any entry. The validator and the JSON schema in `data/schema/` gain it; `feet` must be a positive multiple of 5.
3. **The push runs in a new leaf `scripts/cost-scaled-push.mjs`.** After the damage, every id in `failedIds` is pushed through `core.pushTokenAway`. A failure and a critical failure both push (the text says "fails its save"). `executeCostScaledAreaSave` gains one line that calls the leaf.
4. **"In any direction" is the parade's choice.** My call (flagged for the owner): the module pushes straight away from the parade, one of the allowed directions. The chat line says so and the GM can move the token by hand for another. The walls, occupants and fall checks the push already does stay.
5. **A troop caster** with several segments pushes each victim away from its nearest segment, as the other segment-aware rows do.
6. **Chat line:** "Goblin fails and is pushed 10 feet."
7. **Seiya! Soiya!** (#3735's other command) is unchanged. Wasshoi! becomes offered through the #3735 `useAbility` kind as soon as the row exists.

## Plan Task 1

Confirm the signature and the unit (squares or feet) of `pushTokenAway`'s distance argument.

## Left out

The GM or the module planner choosing the direction; a picker can be added later without changing the row shape.

## Tests (live-shaped)

An unlinked Dancing Night Parade with its real item: each cost offers the right formula; the entry is not offered again in the same round; a failure and a critical failure push 10 ft while a success and a critical success do not; a blocked push leaves the victim in place with a note; a changed text switches the entry off; Mandible Frenzy and Crush Skulls are unchanged.

## Architecture impact

New leaf `scripts/cost-scaled-push.mjs` imported by `scripts/mandible-frenzy.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code under `scripts/`, `data/`).
