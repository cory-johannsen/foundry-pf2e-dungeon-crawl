# Generated Barghests get a goblinoid form (#2181)

Refs #2181, #1931, #2012. Date 2026-12-26.

## Rules text

Barghest and Greater Barghest (`pathfinder-bestiary`, pf2e 8.7.2), Change Shape: "The barghest takes on the shape of a goblinoid (a goblin, hobgoblin, or bugbear) or a wolf, or it transforms back into its true form. … Each individual barghest has only one goblinoid form and one wolf form." The text gives no rule for how an individual's goblinoid form is chosen; the entry only says barghests often rule goblinoid tribes in disguise. Which goblinoid is a story detail, so the choice below is a module call, flagged for the owner. The newer Monster Core barghest has a humanoid and a dog form with different text; the reviewed row does not match it and is unaffected.

## What exists today

The `assumeForm` rows in `data/npc-prose-abilities.json` read the actor flag `flags.pf2e-dungeon-crawl.changeShapeGoblinoid` (`goblin`, `hobgoblin` or `bugbear`). Without it only the wolf form is offered. Generated encounters never set it.

## Design (owner approved 2026-12-26)

1. **Set the flag once per generated barghest, at random.** When a generated encounter places a Barghest or Greater Barghest whose Change Shape text matches the reviewed row (the same name and `descriptionHash` pin the row uses), the module sets the flag on that actor to one of the three values with equal weight.
2. **Set once, never changed.** That fits "each individual barghest has only one goblinoid form": the form is kept for the encounter and for any later re-spawn of the same actor. A flag already present (the GM set it by hand) is never overwritten.
3. **The pick uses the generator's own seeded random source** if it has one, so a seeded dungeon regenerates the same barghests. Plan Task 1 confirms whether it has one.
4. **A chat line** for the GM at placement: "Barghest's goblinoid form is hobgoblin."
5. **A new leaf `scripts/generated-form-flags.mjs`**, called from the same placement code as the #2012 guardian pairing. If the plan finds a shared spawn-time hook, both can register there; that is left to the plan.

## My call (flagged for the owner)

The random pick is not in the rules. The alternatives were a fixed default (every generated barghest alike, equally invented) and GM-only (the status quo, which leaves the goblinoid forms unoffered in an unprepped dungeon). The GM can still override by setting the flag first.

## Left out

Other abilities with a GM-set flag for an individual's story detail; each gets its own row.

## Tests (live-shaped)

An unlinked Barghest and Greater Barghest with their real items:

- a generated barghest gets exactly one of the three values;
- a second spawn of the same actor keeps its value;
- a flag the GM already set is untouched;
- over many seeds all three values occur;
- a creature with a different Change Shape text is not touched;
- with the flag set, the goblinoid form is offered.

## Architecture impact

New leaf `scripts/generated-form-flags.mjs` with one call-through from the placement code. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code under `scripts/`).
