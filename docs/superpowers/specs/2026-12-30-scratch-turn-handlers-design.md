# Scratch test hooks: turn-start/turn-end handlers and the aura-entry check (#4417)

Refs #4417, #4393, #4306, #4284, #3458, #2530, #4380. Stays open as the tracker.

## Intent

The ops-verifier cannot verify #4393 (smoke cone blast plus Fortitude round, Maelstrom entry, aura start/end saves, Maelstrom hold, Erosion aura on a troop) without writing a token position or advancing the held scratch combat's turn by hand. Owner rule: a step the verifier cannot complete is a bug. This adds the missing capability, scratch-only.

## Goals / non-goals

- Goals: two GM-only hooks on `module.api.testing` that run the production turn-start/turn-end handlers for one combatant, and the production aura-entry check as if a token moved to a cell, on a held `zz` scratch combat.
- Non-goals: advancing the real turn, playing any AI turn, writing a token position, any change to production behaviour, resolving or ending the combat.

## Current state

- A turn change runs about 20 handlers in sequence in one `updateCombat` hook (`module.mjs` ~1748-1840). They infer the combatant from `combat.previous` / `combat.combatant`.
- Entry: `checkAuraEntry` (`npc-aura-enter-hooks.mjs`) reads the old position from `preUpdateToken` and the destination from the update payload (`noteArrival`, `positionOf`), then runs `runAuraEntry` and `runAuraHealEnter`.
- Scratch hooks live in `scratch-*.mjs` and share the `extraApi` spread (`module.mjs` ~876). `assertScratchHeldCombat` and `isScratchPlayerActor` are in `scratch-hazard-turn.mjs`.

## Design

New leaf `scripts/scratch-turn-handlers.mjs`, spread into `extraApi` with one call-through line in `module.mjs`.

### Guards (both hooks, same as `runCandidate`)

GM only; combat exists; `assertScratchHeldCombat(combat, verb, {requireZz: true})`; a one-call-at-a-time lock; the named combatant / token exists on that combat; `phase` is `"start"` or `"end"`; `toCell` is finite and inside the scene. Also refused: a combat holding a real player's character, a Party member or a player-owned actor (the handlers would roll for them); a `zz` clone passing `isScratchPlayerActor` (#4380) is allowed. A refusal throws and nothing runs.

### `testing.runTurnHandlers(combatId, { combatantId, phase })`

Runs a fixed per-phase handler list against a read-only view of the combat that names the combatant as current (`start`) or previous (`end`). The combat's turn is never advanced and no AI turn is played.

- Start: `detonateDuePendingBlasts`, `applyErosionAuraTurnStart`, the turn-start half of `runAuraEnterTurnEvents` (`runAuraTurnStart`, the hold's pull), `runAuraHealTurnStart`, `applyOverwhelmTurnStart`, `runSustainedTurnStart`.
- End: `runAuraOwnSaves`, the turn-end half of `runAuraEnterTurnEvents` (`runAuraTurnEnd`, the re-save and hold), `clearMandibleFrenzyOnTurnEnd`.
- Never called: `maybeResolveCombat` (a decisive blast cannot delete the scratch combat), `startTurnDancing`, `emitTurnStart`, `autoPlayCombatantTurnIfDue`, the deleting sweeps (summons and similar).
- Result: `{ ok, phase, combatant, ran: [{ name, error|null }], messages, notes, round, turn }`. Production swallows handler errors, so each handler's error is reported here. `messages` are the chat ids created during the call; `notes` the GM whisper lines (as `runCandidate`).
- The view wraps the real combat (methods bound to it, so flag writes land on the real combat); only `previous` and `combatant` are overridden. If a handler cannot take the view, the builder may split that handler's combatant argument instead; the constraint is no turn advance and no combat write beyond what the handlers themselves do (saves, conditions, flags, chat).

### `testing.runAuraEntry(combatId, { tokenId, toCell })`

- Split the tail of `checkAuraEntry` into one exported function taking `(combat, tokenDoc, before, core)` and used by both production and the hook, so both run the same code including the heal-aura entry (`runAuraHealEnter`).
- The hook passes the token's current position as `before` and a view of the token document at `toCell` as the destination. The token document is never written and `noteArrival`'s map is not touched.
- A troop segment's token id works: entry is judged segment by segment (#4393, `combatantForToken`).
- Result: `{ ok, tokenId, toCell, messages, notes, round, turn }`.
- Name: the new key exists only on `module.api.testing`; the production `runAuraEntry` export is unchanged.

## Approaches

1. Chosen: curated phase list in a new leaf, plus a drift pin test.
2. Rejected: refactor the `updateCombat` hook to one shared handler list. It cannot drift but reorders the hottest hook and risks #2388.
3. Rejected: advance the real turn on the held combat. It is the step the verifier cannot do, and it fires every handler.

## Tests

- Each refusal pinned: non-`zz` scene, no `holdAi`, not GM, unknown combat / combatant / token, bad phase, bad cell, real player character present, second call while one runs.
- Neither hook changes a token position or the combat's turn / round.
- Drift pin: a source scan fails when `module.mjs`'s `updateCombat` handler calls a turn-start/turn-end handler that is neither on the hook's phase lists nor on its explicit excluded list.
- `checkAuraEntry` still calls the shared function with the same arguments (existing tests unchanged).
- Fixtures use the live shapes of `combat.previous` and the token document, beside the compendium shapes (CLAUDE.md "Testing").

## Calls of mine (for the owner to check)

- `toCell` is `{ col, row }` in grid squares, the token's top-left footprint cell, converted with the scene grid.
- The phase lists leave out sweeps that delete things and every AI-turn start.
- A real player character anywhere in the combat is a refusal, even when it is not the named combatant.

## Architecture impact

New leaf `scripts/scratch-turn-handlers.mjs`; refresh `docs/architecture.md` prose and `GROUPS` in the same merge (the Mermaid block and clusters doc are generated, never edited by the PR).

## Deployment impact

Code module only: the release job bumps the version; a Foundry reload picks it up. No container or host change.
