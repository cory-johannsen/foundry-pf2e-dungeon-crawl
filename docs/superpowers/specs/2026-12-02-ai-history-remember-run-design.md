# AI Action Log History: Remember the Last-Viewed Run

**Issue:** #1236 — persist the History-mode run selection so reopening History returns to the run the user last viewed.

**Builds on:** #1150 / `docs/superpowers/specs/2026-10-10-ai-history-run-selector-design.md` (the Run select, `listArchivedRuns`, `historyRunId` on the app instance, its reset when the current run changes or the window closes), #1013 (History mode), #950 (`AiActionLogApp`). Related: #1237 (API deep link), #1238 (prune old runs), #1153 and #1152 (downloads).

**Status:** Approved. Scope decided in a foreground session with the owner on 2026-12-02 (see "Resolved decisions").

**Dependency:** the plan must come after #1150's plan, whose `listArchivedRuns` and `historyRunId` this uses.

## Summary

#1150 adds a Run select to History mode, but the selection lives on the window instance and is discarded when the window closes, so History always reopens on the current run. This spec stores the last-viewed run in a **client-scope setting** so reopening History returns to it. It also keeps the live run in front: **a new run resets History to the current run**, and a remembered run that no longer exists falls back silently.

## Investigation findings

Confirmed against the repo and the #1150 spec.

- **Today's lifetime (per #1150).** `historyRunId` lives on the app instance; it resets when the current run changes (`historyId` changes) or the window closes. The default is the current run, or the newest run when there is no current run.
- **`listArchivedRuns`** returns every run the user can open, newest first, with the current run always included. It is the right place to check that a remembered run still exists.
- **Archived runs can vanish.** A run's journal can be deleted, and #1238 will add a prune control; a remembered run may therefore be gone by the next open.
- **Download and Current mode** already follow the viewed run and the live combat respectively (#1150), so neither needs to change.

## Resolved decisions

1. **Storage (ticket):** a client-scope setting, so it is per browser and per world.
2. **New run resets (owner):** when a new run starts while an older run is remembered, History opens on the new current run. Remembering applies only within one current run's lifetime.
3. **Missing run (proposed, approved):** a remembered run that no longer exists falls back silently to the current run.
4. **Scope of memory (proposed, approved):** only the run. The encounter stays "the newest encounter of the selected run"; the combatant and round filters are not remembered.

## Approaches considered

- **A setting holding `{ viewed, current }` with a pure resolver (chosen).** The reset on a new run falls out of comparing the stored `current` with the present one; no extra hooks.
- **A setting holding only the viewed run, cleared by a hook on run change.** Needs a listener for run changes and misses runs started while this client was closed.
- **Remember across new runs.** The most literal reading of "last viewed", but History would open on stale data after a new run starts. Rejected by the owner.

## Design

### Setting

- `aiHistoryLastRun`: a client-scope setting, hidden from the config menu, registered in `scripts/settings.mjs`.
- Value: a JSON object `{ viewed, current }`, where `viewed` is the `historyId` the user last selected and `current` is the current run's `historyId` at that moment. Default empty.

### Resolver (`scripts/ai-history-store.mjs`, pure)

```js
resolveRememberedRun({ stored, currentHistoryId, runs }) → historyId
```

- Returns `stored.viewed` only when `stored.current === currentHistoryId` and `stored.viewed` is among `runs`.
- Otherwise returns the current run, or the newest run when there is no current run (#1150's default).
- A missing, empty or malformed `stored` falls back the same way.

### Window (`ai-action-log-app.mjs`)

- Opening History initializes `historyRunId` from the resolver, once per open, using `listArchivedRuns` for `runs`.
- Choosing a run writes `{ viewed: <chosen>, current: <present current> }` to the setting. Choosing the current run stores it, which is equivalent to clearing.
- Closing the window no longer discards the choice; the resolver restores it on the next open. #1150's reset when the current run changes now comes from the resolver comparing `current`.
- Current mode, Download and the encounter selection behave as in #1150.

## Error handling

- A setting read or write failure is swallowed; the default (current run) applies and the window never breaks.
- A remembered run that has been deleted, or a value from an older run, falls back to the current run without a message.
- A malformed stored value is ignored.

## Testing

- **Resolver (pure):** remembered run returned when the current run matches and the run exists; fallback to the current run when a new run started, the run was deleted, the stored value is empty or malformed, or there is no current run (newest run).
- **Window (mocked setting):** the choice is written on selection, restored on reopen, and survives a close; choosing the current run stores it.
- **Regression:** with nothing stored, #1150's behavior is unchanged; Current mode and Download are unchanged.
- **Live verification:** pick an older run, close and reopen History and confirm it returns there; start a new run and confirm History opens on it.

## Architecture impact

None. A setting registration and one function in an existing file; no import edges change.

## Deployment impact

None. Foundry module code only (`scripts/`); no agent-service container, image or host changes. Installed copies pick it up through the `module.json` version bump.

## Out of scope

- Remembering the encounter, combatant or round selections.
- Syncing the choice across users or devices (the setting is per browser).
- The API deep link with `historyId` (#1237) and pruning old runs (#1238).
- Any change to Current mode or to Download.

## Left to the plan

The exact setting key and registration placement; where the resolver is called from in the window's History initialization; the shape of the injected setting accessor for tests.
