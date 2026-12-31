# A click on a room-feature prop token with no hosted run says why

**Issue:** #4390 (follow-up to #4378 / PR #4389). Refs #4390, #4378, stays open as the tracker.
**Builds on:** `scripts/room-feature-tokens.mjs` (`routeTargetTokenEvent` ~136), `scripts/module.mjs` `triggerRoomFeatureToken` (~1190), #4389's `refusalNotice` and `explainRequestRefusal`.
**Status:** Design approved by the owner on 2026-12-30.

## Problem

A player's targeting click on a room-feature prop token with no hosted run gets no message. `routeTargetTokenEvent` returns `null` for seven reasons (not targeted, another user's event, no `roomFeatureKind` flag, no scene id, no run state, a refused plan) and the wrapper cannot tell them apart.

## Design

1. **Pure predicate** `isOwnPropClick({userId, gameUserId, targeted, flags, sceneId})` in `room-feature-tokens.mjs`: true only for this user's own targeting-on event (`targeted` true, `userId === gameUserId`) on a token carrying `roomFeatureKind` with a scene id. False for un-target, another user's event, a token without the flag, or no scene id.
2. **One call site.** In `triggerRoomFeatureToken`, when the route is `null` and `isOwnPropClick` is true, call #4389's `refusalNotice("roomFeatureInteract", {sceneId})`. It reads the run itself and posts nothing when the request would be allowed, so a click refused for another reason (treasure already claimed, a refused plan on a live run) stays silent as today. A GM is never checked.
3. **Router unchanged.** `routeTargetTokenEvent` stays pure and returns `null`. No auth change: `isAuthorizedRequest`, `WIDENED_ACTIONS` and `explainRequestRefusal` are not edited.
4. **No spam.** One notice per targeting event of this user; a per-token in-flight guard (as `trapDisableInFlight` does) suppresses a second notice for the same token within one second.

## Goals / non-goals

- Goals: a real click by this user on a prop token with no run, a completed run, or no party character gets the reason.
- Non-goals: notifying on every target event; changing authorization; messages for plan refusals on a live run.

## Calls of mine (owner may overrule)

- A repeat notice for the same token inside a second is suppressed.
- A plan-refused click on a live run stays silent.
- This needs #4389 merged first; the plan orders it behind that PR.

## Tests

`isOwnPropClick` table (un-target, another user, no flag, no scene false; the real click true). `triggerRoomFeatureToken` posts the reason for no run, a completed run and no party character, and nothing for an allowed click or a refused plan; a GM gets none; a repeat inside the guard window posts once. Live: a scratch scene with no hosted run (a reason line), then a hosted run (as before).

## Architecture impact

none (one pure function in an existing module; no import changes).

## Deployment impact

none (module code only).
