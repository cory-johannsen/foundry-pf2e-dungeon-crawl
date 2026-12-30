# Tell a player why a relayed dungeon action was refused

**Issue:** #4378 (found live by the ops-verifier while checking #2863). Refs #4378, stays open as the tracker.
**Builds on:** `scripts/dungeon-permissions.mjs` (`isAuthorizedRequest`, `WIDENED_ACTIONS`, `canUserSendWidenedAction` #852), `scripts/dungeon-remote.mjs` (`requestDungeonAction`, the GM handler), `scripts/module.mjs` `triggerTrapDisableClick` (#754).
**Status:** Design approved by the owner on 2026-12-30.

## Problem

A player's click on a trap, with no hosted run or a completed one, opens the character and skill dialog and then does nothing visible except a generic "That request couldn't be completed — check that a GM is connected.", which points at the wrong cause. Fifteen other `requestDungeonAction` call sites share the refusal and the same silence.

## Facts read from the code

- Run state is the world setting `dungeonRuns` (`getRunState`), so a player's client can read it. `canUserSendWidenedAction` already applies the relay's rule on the client (the marching-order window uses it).
- `isAuthorizedRequest` allows a widened action only for `!!run && !run.completed` and (the requester owns a party character, or is the run host). Host-only actions need the host.
- The GM handler answers with `{ok: false}` and no reason; `requestDungeonAction` shows the generic warning for any false ack and for a timeout.

## Design

1. **One reason function.** `explainRequestRefusal(actionName, user, run, partyMembers)` in `dungeon-permissions.mjs`, pure. It uses the same predicates as `isAuthorizedRequest` and returns `null` when the request would be allowed, else one reason: `noRun`, `runComplete`, `noPartyCharacter`, or `notHost` (host-only actions). The authorization rule is unchanged: `isAuthorizedRequest` and `WIDENED_ACTIONS` are not edited, and a table test pins that `explainRequestRefusal` returns `null` exactly when `isAuthorizedRequest` returns true.
2. **Before the dialog.** A client helper `refusalNotice(actionName, args)` reads the scene's run, calls `explainRequestRefusal`, and posts a warning naming the reason. It is called at the start of each widened player click path, before any dialog: trap disable (before `promptTrapDisable`), room-feature interact, puzzle stage, skill challenge, stairs, loot to stash, marching order. A GM is never checked.
3. **After the dialog, for races.** The GM's ack gains an optional `reason`, computed GM-side by the same function. `requestDungeonAction` shows the reason's message when the ack carries one, and the generic text only when there was no ack (a timeout). All other call sites get the reason through this with no per-site edit; host-only actions rely on it.
4. **Lang.** New strings `PF2EDC.Dungeon.Refusal.NoRun`, `.RunComplete`, `.NoPartyCharacter`, `.NotHost`. `RequestFailedWarning` is reworded to "No answer from a GM client. Check that a GM is connected." and used for timeouts only.

## Goals / non-goals

- Goals: the clicking player is told the reason, before a dialog where possible; no change to who is authorized; the other relayed actions share the fix.
- Non-goals: changing `isAuthorizedRequest`; a new permission; telling anyone but the clicking player.

## Calls of mine (owner may overrule)

- The pre-click check is on the seven widened actions only; host-only actions use the ack reason.
- `RequestFailedWarning` is reworded for timeouts only.
- A host who owns no party character is allowed, as `isAuthorizedRequest` already says.

## Tests

The table test above (every action, run absent / complete / active, owner / non-owner / host / GM); per widened path, the dialog is not opened and the message is posted; an ack with a reason shows that message; a timeout still shows the generic one. Live gate: a scratch scene with no hosted run (message, no dialog), then a hosted run (the dialog as before).

## Architecture impact

none (one pure function added to an existing module; no import changes).

## Deployment impact

none (module code and lang only).
