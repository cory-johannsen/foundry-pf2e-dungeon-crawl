# Explainer: the path-hit gate of a move ability (#3676)

Refs #3676, #2809, #2380. Date 2026-12-25.

## What happens today

- For a move ability with a `moveSave` plan, `computeNpcMoveEntries` (`scripts/combat-leaves-4.mjs`, ~4012 to 4036) tries each posture (approach, retreat) for each target. It silently skips a pair whose route `planNpcMove` rejects.
- For a pair that plans, it computes the creatures the route would catch (`moveSaveSetFor`, scored by `scorePathHits`) and drops the pair when no enemy is caught (`if (!option.hits.enemies) continue`). The whole ability is skipped when no pair survives (`if (!validPostures.length) continue`).
- `moveRow` (`scripts/npc-ability-gates.mjs`, ~177) prints none of this, so an ability that fails only here ends with "unexplained: the real move vocabulary does not hold this ability ... (the printout is out of date)".
- A `pathDamage` plan computes the same hits but drops nothing, so it has no gate to explain.

## Design (owner approved 2026-12-25)

1. **`moveRow` prints the path-hit gate for a `moveSave` plan,** one reason per posture and target pair:
   - Unroutable pair: `plan: <posture> vs <target>: <planNpcMove's own reason>` (the silent `if (!planned.ok) continue`).
   - Route catches no enemy: `path-hit: <posture> vs <target>: the planned path (<n> squares) catches no enemy within <reach> ft of its squares; nearest enemy: <name>, <k> squares beyond the path's reach`.
   - No pair survives: one summary line, "no posture and target pair has a route that catches an enemy", so the reader sees the whole-ability skip.
2. **Same reads, no change to the offer.** The explainer calls the exact functions the offer calls (`planNpcMove`, `moveSaveSetFor`, `moveSaveSetOpts`, `scorePathHits`), so it cannot disagree with the offer about what a route catches. Nothing in `computeNpcMoveEntries` changes.
3. **The nearest-enemy hint** is the smallest footprint-aware gap, in squares, between any square of the planned path and an enemy token, minus the move's reach: the reader learns which creature would satisfy the gate and how far off it is.
4. **A cap.** At most 6 pairs are listed, then "(+N more)".
5. **A parity test guards drift.** It runs the explainer and the real `computeNpcMoveEntries` over the same fixtures and asserts an ability is offered exactly when the explainer prints no path-hit reason.
6. **Left out:** any change to how the offer decides (the ticket's "reads only" holds), and `pathDamage` plans, which have no gate.

## Tests (live-shaped)

An unlinked creature carrying Wailing Dive from the real pack item (the plan names the carrier from the pack), with enemies in range and out of range:

- An enemy beside the path gives no path-hit reason and the ability is offered.
- No enemy near the path prints the `path-hit` line with the nearest enemy's name and gap.
- An unroutable pair prints `plan: ...` with the planner's reason.
- The "unexplained" line no longer appears for an ability that fails only this gate.

## Architecture impact

`scripts/npc-ability-gates.mjs` gains imports from `scripts/npc-move-save.mjs` and `scripts/npc-move-parse.mjs` (already used by the offer), with no cycle. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
