# A scratch-only API to run one hazard turn on demand (#3458)

Refs #3458, #3251, #3028, #3061, #3082. Date 2026-12-21.

## Problem

Under `holdAi` (`scripts/scratch-hold-ai.mjs`, #3082) a hazard combatant is only offered Stride and End turn through `getPendingAgentTurn`; the routine (`playHazardTurn`, `scripts/hazard-turn-runtime.mjs`) never runs. Clearing `holdAi` hands the ops-verifier's party heroes to the real AI. So the Gravehall Trap and Confounding Betrayal routine checks, the -10 Speed and the hazard-area footprint cannot be verified live.

## Design (owner approved 2026-12-21)

1. **The call: `module.api.runHazardTurn(combatId, opts?)`**, GM only. `opts.combatantId` is optional and defaults to the current combatant. It runs exactly the production `playHazardTurn(combat, combatant)`, so what the verifier sees is what the game runs.
2. **Scratch-only, checked before anything runs.** The combat's scene must be flagged `holdAi`, and `isRealPlayScene(scene)` must be false. Either failing throws with the wording style of `markHoldAi` and touches nothing. It also refuses a current combatant that is not a hazard combatant, a second call while one is running, and a non-GM.
3. **What it returns**, plain serialisable JSON for the REST relay: `{ ok, ran, reason, row, steps, hazard: { name, hp, id }, targets: [{ name, id }], messages: [chat message ids posted during the call], round, turn }`. `ran` and `reason` come from `hazardTurn`'s own result (`ran`, `gmCard`, `noArea`, `noGm`, `error`); `row` is the matched routine row's name and `descriptionHash`, or null; `steps` is the routine step count that ran; `round` and `turn` show the combat after the hazard ends its turn.
4. **No gameplay change.** No new path for real play: `playHazardTurn` is called as is, and the hold stays on for AI combatants. New `scripts/scratch-hazard-turn.mjs`, imported by `scripts/module.mjs`, which wires the `api` entry.
5. **Docs.** A "run one hazard turn" paragraph goes in the ops-verifier's harness notes (the plan locates the file that documents `startCombat` and `holdAi`), and a line in `docs/architecture.md`.

## Tests (live-shaped)

A scratch scene flagged `holdAi`, a live hazard actor (`type: "hazard"`, `isComplex`) and a reviewed routine row:

- The call on a held scratch combat runs the routine (Gravehall Trap) and returns `ran: true` with the row, steps and message ids.
- A hazard with no row returns `reason: "gmCard"`.
- A scene without `holdAi` throws and runs nothing; a real-play scene throws.
- A non-hazard current combatant throws.
- A second concurrent call is refused; a non-GM is refused.

## Architecture impact

New `scripts/scratch-hazard-turn.mjs`, imported by `scripts/module.mjs`, importing `scripts/hazard-turn-runtime.mjs` and `scripts/scratch-hold-ai.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
