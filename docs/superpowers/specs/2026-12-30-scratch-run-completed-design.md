# Scratch hook to mark a hosted dungeon run completed (#4424)

Refs #4424, #4378, #4306, #4284, #4417. Stays open as the tracker.

## Intent

#4378's live check needs the "run is complete" refusal line (a player's click on a trap, stairs or room-feature prop when the run is completed). The ops-verifier cannot complete a run from a script. Owner rule: a step the verifier cannot complete is a bug. This adds a scratch-only hook that sets and clears `run.completed`.

## Goals / non-goals

- Goals: a GM-only `module.api.testing` hook that sets a scratch scene's run to completed and back, touching only that scene's `dungeonRuns` entry.
- Non-goals: driving the goal path (it needs a full dungeon and awards XP and loot), any change to `isAuthorizedRequest` or the refusal reasons, any write to a real run.

## Current state

- `run.completed` lives in the scene's entry of the world setting `dungeonRuns`; `createRun` starts it `false` (`dungeon-runner.mjs` ~308), the goal path sets it `true` (~454).
- `isAuthorizedRequest` refuses a widened action when `run.completed`; `explainRequestRefusal` then returns `runComplete` (#4378).
- `replaceRunState(sceneId, state)` writes `{ ...all, [sceneId]: state }`; scratch hooks such as `descendDungeon` already reach it through `deps`.
- A scratch scene needs both the `scratch` flag and the `zz-scratch` name prefix (`isScratchScene`).

## Design

`module.api.testing.setRunCompleted(sceneId, completed)` in `scratch-dungeon.mjs`, beside `descendDungeon`, which already holds the guard and the run-state deps.

- Guards: GM only; the scene passes `isScratchScene` (flag AND prefix); the scene already has a run (`getRunState` non-null); `completed` is a boolean. A refusal throws and nothing is written.
- Write: through the existing `replaceRunState`, so there is no new settings code. The written state is `{ ...state, completed }`; only that scene's entry changes. Clearing writes `false` (the `createRun` value). Idempotent.
- Races: `dungeonRuns` is shared with real runs and `settings.set` replaces the whole map. The hook reads the map and writes with no `await` between. After the write it checks that every other scene's entry is unchanged and reports it.
- Result: `{ ok, sceneId, completed, was, otherRunsUntouched }`.

## Approaches

1. Chosen: a hook beside `descendDungeon`, reusing `replaceRunState`.
2. Rejected: a standalone leaf with its own settings write. It duplicates `replaceRunState` and adds a second write path to a shared world setting.
3. Rejected: complete the run by driving the goal path. It needs a full dungeon, awards XP and loot, and cannot be cleared.

## Acceptance

The verifier starts a hosted scratch dungeon, calls `setRunCompleted(sceneId, true)`, and a player's click on a trap, stairs or prop shows the "run is complete" line (#4378). `setRunCompleted(sceneId, false)` makes the same scene reusable.

## Tests

- Each refusal pinned: not GM, unknown scene, a real scene, the flag without the prefix, the prefix without the flag, no run, a non-boolean value.
- After the call only the named scene's entry changed (deep compare of every other entry).
- After `true`, `explainRequestRefusal` returns `runComplete` for a party owner and `isAuthorizedRequest` refuses; after `false` both allow again.
- Fixtures use the live shape of the setting: an object keyed by scene id.

## Calls of mine (for the owner to check)

- Clearing writes `false` and does not delete the key; both read the same to `isAuthorizedRequest`.
- A run that really completed through the goal path may also be cleared with this hook, since the scene is scratch-only.

## Architecture impact

None (no new file or import).

## Deployment impact

Code module only: the release job bumps the version; a Foundry reload picks it up. No container or host change.
