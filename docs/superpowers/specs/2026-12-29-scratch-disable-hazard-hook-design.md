# Scratch-only hook to drive a hazard disable attempt (#4316)

Refs #4316, #3450, #2311, #4177, #4192. Stays open as the tracker. Owner-approved design (2026-12-29).

## Problem

#3450's character card check passed; only the disable attempt through a player click is left, and the relay GM cannot click as a player, so the last check (a disable attempt on Dance of Death) cannot be driven live.

## What was read

The click ends in `attemptTrapDisableForScene(sceneId, actorId, skill, deps)` (`scripts/trap-combat.mjs` ~804). It picks the scene's one live, unspent trap hazard token (flag `trapHazard`, no `trapSpent`, no `trapTriggered`), fires the `onDisableAttempt` reaction hook (#2311, #3450), and rolls through `rollTrapDisableAttempt` (which supplies the hazard's own disable skill and DC, and returns null when the actor lacks the skill). A critical failure triggers the trap and joins the hazard to combat; a success marks it spent and fires `onHazardDisabled` (releases creatures it set dancing); a failure leaves it clickable. The requesting user is checked only when `deps.requestingUserId` is given; omitting it is the trusted direct GM-client call. The function chooses the hazard itself (the first live trap token), so a hook that named one could be wrong on a scene with two.

## Design

1. **The hook.** `module.api.testing.disableHazard(sceneId, { actorId, skill, hazardTokenId? })` calls `attemptTrapDisableForScene` unchanged with no `requestingUserId`, so it runs exactly what a click runs. A new leaf `scripts/scratch-disable-hazard.mjs` holds the guards and result shape; `module.mjs` gets a one-line call-through.
2. **Skill and DC.** `skill` is required and only passed through; `rollTrapDisableAttempt` reads the hazard's own disable skill and DC for it. The hook invents nothing and sets no DC.
3. **Guards, all before anything runs** (a refusal throws): active GM client only; the scene flagged `holdAi`, named `zz...` and not real play; the attempter's actor id in the scene's recorded `scratch.actorIds` and not a Party member; the scene holds exactly one live trap hazard token, or `hazardTokenId` names that one (otherwise "ambiguous", nothing run); no other call in flight.
4. **Return value (plain JSON).** `{ ok, ran, hazard: { id, name }, result: { outcome, total, dc, disabled, skill }, spent, triggered, messages, notes, round, turn }`. `messages`: ids of chat messages created during the call; `notes`: the roll card and GM-whisper lines, capped. A null from the function is `ran: false` with the reason (no hazard, an actor without the skill, or a call already in flight).
5. **No model call, no settings write.**
6. Plan task 1 checks that a scratch-placed Dance of Death carries the `trapHazard` flag (the function will not find it without); if not, the existing scratch setup gets the flag.
7. **Left out:** a player-permission test path (`requestingUserId`), and any new disable rule.

## Tests

Each guard refuses; a success marks it spent and fires `onHazardDisabled`; a critical failure triggers the trap and returns the roll; a failure leaves it unspent; two live hazards refuse as ambiguous; an actor without the skill returns `ran: false`; no setting is written. Fixtures use the live shapes (a hazard token with `trapHazard`, an unlinked token, a hazard actor's disable skills). Live check: the #3450 Dance of Death disable by the ops-verifier in a scratch scene.

## Architecture impact

A new leaf `scripts/scratch-disable-hazard.mjs`; the plan runs `update-architecture-docs`.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
