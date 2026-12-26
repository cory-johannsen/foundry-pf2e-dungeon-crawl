# Move-save abilities: a state-conditional move count and a pass-by area (Blood Tide, #3849)

Refs #3849, #3729, #3815, #2380. Date 2026-12-26.

## Rules text

Tide Giant, Blood Tide (`pathfinder-monster-core-2/tide-giant.json`, tag pf2e-8.7.2; 2 actions, primal, water): "The tide giant Swims, or Swims twice if their cloak of high tide is active. Holding out their trident, they slash those they pass, dealing 2d8 piercing and 2d6 bleed damage (DC 24 basic Reflex save) to each enemy the giant moves within 10 feet of during their movement. Each creature can be affected only once during a single use of Blood Tide."

## What exists today

`scripts/npc-move-save.mjs` and `scripts/npc-move-save-execute.mjs` run 18 reviewed rows (`data/npc-move-save-abilities.json`):

- the sets `path`, `adjacent`, `seen`, `near` and `trample`; `adjacent` is creatures next to the mover at any cell of the walk, start included;
- a static `move.repeat` (Ravenous Void and Awful Approach already use 2);
- a save, degree conditions and `strikeDamage { limb }` (a path entry reusing a limb's Strike);
- `cloakActive` (#3729, `scripts/cloak-of-high-tide.mjs`) on main.

Missing: an affected set for "within N feet at any point of the move"; basic-save damage lines on a move-save row (every row today is condition-only or Strike-based); a move count that depends on state; an enemies-only filter.

## Design

1. **A new set `passby`** with `setParams.feet` (same rules as `near`'s): every creature within N feet of the mover at any cell of the walk, start included, built on `affectedCreaturesAlongPath(..., { feet: N })` as `adjacentSet` is with `"adjacent"`. Each creature appears once per use (dedupe by id), which gives "affected only once during a single use".
2. **An optional entry field `foesOnly: true`**, valid on any set: it drops the mover's own side, read the way the troop and ally-aware rows read disposition.
3. **An optional entry field `damage: [{ formula, type }]`** for a basic-save damage line. The lines are rolled together once and each victim applies its degree's share through the existing `applyBasicSaveDamage`, the multi-damage-line shape the basic-burst family settled in #3647 and #3649. Blood Tide's lines are `2d8 piercing` and `2d6 bleed`; "bleed damage" is the bleed damage type applied at once, and the text does not say persistent, so no persistence is invented. The degrees are the basic save (critical success none, success half, failure full, critical failure double). The validator rejects `damage` on a `strikeDamage` row.
4. **A state-conditional count `move.repeatWhen: { cloakActive: 2 }`**: `repeat` normally, 2 while the cloak is active, read from `cloakActive(mover.actor)` when the plan is built (when the ability starts). The cloak flips only at turn start, so it cannot change mid-move. A row without `repeatWhen` plans exactly as today.
5. **The row** "Blood Tide", pinned by `descriptionHash`: cost 2, `modes: ["swim"]`, `repeat: 1`, `repeatWhen: { cloakActive: 2 }`, `set: "passby"`, `setParams.feet: 10`, `foesOnly: true`, Reflex DC 24, `aiOffered: true`.

## Plan Task 1

Read the code and record the answers: does the executor build the affected set from the whole path across both Swims, with each creature once? What does the planner do with `overWaterOnly`, and does Blood Tide need it (my reading: no, the text says Swim)?

## Left out

Other state-conditional counts: add a key to `repeatWhen` when one needs it.

## Tests (live-shaped)

An unlinked tide giant with its real item:

- the cloak inactive gives one Swim and active gives two (the real roll option);
- an enemy passed within 10 ft is hit once even when passed twice;
- an ally is not hit;
- the damage is 2d8 piercing plus 2d6 bleed with the basic-save share per degree;
- a creature just outside 10 ft is not hit;
- a changed text keeps the row off;
- the existing 18 rows plan unchanged.

## Architecture impact

`npc-move-save.mjs` and `npc-move-save-execute.mjs` gain a set, two fields and a damage step; no new files. Run `update-architecture-docs` in the implementing PR if imports change.

## Deployment impact

World reload (module code under `scripts/`, `data/`).
