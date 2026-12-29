# deleteScratchDungeon: no "canvas.scene is null" error without a viewed scene (#4237)

Refs #4237, #4177, #4188, #4152. Stays open as the tracker. Owner-approved design (2026-12-29).

## Problem

`deleteScratchDungeon` (`scripts/scratch-dungeon.mjs`) records `combat <id>: <message>` when `combat.delete()` throws (~469). Live (ops-verifier, v0.134.706) it logs "can't access property id, canvas.scene is null" when the GM client is not viewing a scene, though the combat is still deleted.

## What was read

No module code does an unguarded `canvas.scene.id`: the `canvas.scene` lines in `scripts/` either use `?.` or only build text, and the `deleteCombat` hooks avoid it. The pf2e system reads `canvas.scene?.id` safely (`pf2e.mjs` 17751, 58355). The throw most likely comes from Foundry core's `Combat` delete, the pf2e system, or another installed module; it cannot be pinned down statically, and it is not guessed.

## Design

1. `deleteScratchDungeon` keeps the first stack frame of each caught error in its result (diagnostic only), so the source is named.
2. The plan's first task reproduces it on a GM client with no viewed scene (read-only, by the ops-verifier; nothing is written to the live world without the owner's OK) and fixes the source if it is module code: read `combat.scene` or `game.scenes.viewed`, never `canvas.scene`, in code that can run with no viewed scene (#4152).
3. If the throw is in Foundry core, the pf2e system or another module, `deleteScratchDungeon` re-checks `game.combats.has(id)` after a throw. A combat already gone counts as deleted and the throw is returned as a `warnings` line, not an `errors` line. The delete result is otherwise unchanged (the combat deleted, the same recorded actors and scenes removed).
4. It never activates, views or changes a scene to make the error go away.
5. **Flagged:** the true source is unknown until the live run; the spec covers both outcomes.

## Tests

Delete a scratch combat with `canvas.scene` null and a hook that throws that error: no `errors` entry, the combat deleted, a `warnings` entry, the same recorded actors and scenes removed. A throw with the combat still present stays an error. Fixtures use the live return shape of `deleteScratchDungeon`.

## Architecture impact

None expected.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
