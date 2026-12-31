# Ability-gate printout: an `actionsRemaining` what-if for the verifier (#4472)

Refs #4472, #4441, #2970. Stays open as the tracker.

## Intent

The ops-verifier needs to read the ability-gate explanation (`explainCombatantAbilityGates`, `npc-ability-gates.mjs`) live for the #4441 check, including with a given number of actions left. Owner rule: a step the verifier cannot complete is a bug.

## Finding

The capability mostly exists. `module.api.explainNpcAbilityGates({ combatId?, combatantId?, actorName? })` has been on `module.api` since #2970 (`module.mjs` ~884). It calls `explainCombatantAbilityGates` and returns plain JSON (rows, opponents, distances, line of sight, actions remaining). It is read-only: it creates no template, rolls nothing, posts no chat and writes nothing. The verifier most likely looked only under `module.api.testing`. The one real gap: the wrapper never passes `actionsRemaining` to `explainCombatantAbilityGates`, which accepts it, so the verifier cannot ask "is this ability offered with 1 action left?". This was read from source, not run live.

## Goals / non-goals

- Goals: an optional `actionsRemaining` what-if on the existing call; the verifier told where the call is.
- Non-goals: a second entry point, a scratch guard (the read is harmless on any combat), renaming or removing the existing call, any write.

## Design

1. Add an optional `actionsRemaining` to `explainNpcAbilityGates`. It must be an integer 0 to 3; anything else returns `{ error }` (the wrapper's existing refusal style) and nothing runs.
2. It is passed to `explainCombatantAbilityGates` and the result's `actionsRemaining` reports the value used. It is a what-if on the printout only and never writes to the turn state.
3. No new scratch hook. The `readHeldTurn` hook is guarded only because its `includePending` mode writes; this call never does.
4. The specifier comments the exact call and its parameters on #4472 and #4441, which answers "the verifier cannot reach it".

## Approaches

1. Chosen: add the one optional parameter; no new name.
2. Rejected (offered to the owner, not chosen): a thin `testing.explainAbilityGates(combatId, combatantId, { actionsRemaining })` guarded like the scratch family. It matches the verifier's habit of looking under `testing`, but it is a second name for one printout and a guard that refuses a read the existing call already allows.

## Tests (written first, live-shape combatant and combat)

- `actionsRemaining` 0, 1 and 3 changes a cost-gated row's `offered` and its `cost:` reason.
- A bad value (negative, 4, fractional, a string) returns `{ error }` and writes nothing.
- With no `actionsRemaining` the result is unchanged (pinned).
- The call creates no chat message, template or flag.

## Calls of mine (for the owner to check)

- The ticket's ask, a way to read the printout, is met by the existing call plus the option.
- The existing call is neither renamed nor removed.

## Architecture impact

None.

## Deployment impact

Code module only: the release job bumps the version; a Foundry reload picks it up. No container or host change.
