# Prop-token refusal reason Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A player's targeting click on a room-feature prop token with no hosted run (or a run they cannot act in) is told why, instead of nothing.

**Architecture:** One pure predicate `isOwnPropClick` in `room-feature-tokens.mjs` and one call in `triggerRoomFeatureToken` to #4378's `refusalNotice`, behind a one-second per-token guard. The router, `isAuthorizedRequest`, `WIDENED_ACTIONS` and `explainRequestRefusal` are not edited.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-prop-token-refusal-reason-design.md (issue #4390; refs #4390, #4378, stays open as the tracker)`

## Global Constraints

- **Depends on:** PR #4389 (#4378) is MERGED (checked while planning), so `refusalNotice` and `explainRequestRefusal` exist; no `blocked` label.
- `routeTargetTokenEvent` stays pure and still returns `null`; no auth change; a GM is never checked (`refusalNotice` already returns false for a GM).
- One notice per targeting event of this user; the same token inside 1000 ms posts once (as `trapDisableInFlight` guards a double trap click).
- A refused plan on a live run, or a treasure already claimed, stays silent.
- `module.mjs` rules: no `game` or socket read at load; the new code runs inside the existing hook handler. Foundry 14 only. Agents never bump `module.json`.
- Deployment impact: none (module code only). Architecture impact: none (one pure function in an existing module; no import changes).

## Live data shape

| Field read | Live shape | How checked | Fixture |
|---|---|---|---|
| `targetToken` hook args | `(user: User, token: Token placeable, targeted: boolean)`; `user.id` is a string | `module.mjs` ~1196, 1250 | plain objects; also a bare `TokenDocument` (the `doc = token?.document ?? token` fallback) |
| `flags[MODULE_ID]` | plain object on the token document, `roomFeatureKind` a string (`treasure`, `puzzle`, `skill_challenge`), `roomFeatureRoomId` a string; undefined on an ordinary token | `room-feature-tokens.mjs` ~136 | with, without, and `undefined` flags |
| `sceneId` | `doc.parent.id` string, `token.scene.id` fallback; null for a token with no scene | `module.mjs` ~1198 | string and null |
| run state | `getRunState(sceneId)`: plain object or null; read by `refusalNotice` itself | #4378 plan | `getRun` injected |

## Review Focus

1. A click that is not this user's own targeting-on event (un-target, another user's event) never posts (Task 1).
2. An ordinary token (no `roomFeatureKind`) never posts, so unrelated target clicks stay silent (Task 1).
3. Repeat targeting events on one prop token within a second post once; a different token posts separately (Task 2).
4. A GM click posts nothing and reads no run (Task 2).
5. A live run with an allowed click goes the old way: no notice, `handleRoomFeatureClick` runs (Task 2).

---

## File Structure

- Modify `scripts/room-feature-tokens.mjs`: add `isOwnPropClick` and `noticeForUnroutedPropClick`.
- Modify `scripts/module.mjs` (`triggerRoomFeatureToken`, ~1196): one call and one guard Map.
- Tests: `tests/room-feature-tokens.test.mjs` (predicate); `tests/room-feature-prop-refusal.test.mjs` (new, the helper).

---

### Task 1: `isOwnPropClick`

**Files:** Modify `scripts/room-feature-tokens.mjs`; Test `tests/room-feature-tokens.test.mjs`.

**Interfaces:** Produces `export function isOwnPropClick({ userId, gameUserId, targeted, flags, sceneId }): boolean`.

- [ ] **Step 1: Write the failing table test** `isOwnPropClick (#4390)`: true only for `{ targeted: true, userId: "u1", gameUserId: "u1", flags: { roomFeatureKind: "treasure" }, sceneId: "s1" }`; false for each of: `targeted: false`; `userId: "u2"` (another user's event); `flags: undefined`; `flags: {}`; `sceneId: null`; `sceneId: ""`. Also assert `routeTargetTokenEvent` still returns `null` for the no-run case (the router is unchanged).
- [ ] **Step 2: Run** `npx vitest run tests/room-feature-tokens.test.mjs`. Expected: FAIL (not exported).
- [ ] **Step 3: Implement** `isOwnPropClick` next to `routeTargetTokenEvent`, using the same guard order as its first four lines; it returns a boolean and never throws.
- [ ] **Step 4: Run** the test again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4390): isOwnPropClick predicate`.

### Task 2: The refusal call in `triggerRoomFeatureToken`

**Files:** Modify `scripts/room-feature-tokens.mjs`, `scripts/module.mjs` (~1196-1206); Test `tests/room-feature-prop-refusal.test.mjs`.

**Interfaces:**
- Consumes: `isOwnPropClick` (Task 1), `refusalNotice(actionName, args, deps)` from `dungeon-remote.mjs` (#4378; returns true when it posted).
- Produces: `export function noticeForUnroutedPropClick({ click, tokenId, now, guard, refuse }): boolean` in `room-feature-tokens.mjs` (`click` is the `isOwnPropClick` input plus `sceneId`; `guard` a `Map` the caller owns; `refuse` is `refusalNotice`). `triggerRoomFeatureToken` calls it right after `if (!route)` and returns. `module.mjs` cannot be imported by a test, so the logic lives in the helper and the wrapper test drives it.

- [ ] **Step 1: Write the failing tests** with an injected `refuse` spy and `now`: (a) own click, no run (spy returns true): the spy is called once with `("roomFeatureInteract", { sceneId })`; (b) the same token again at +500 ms: not called again; at +1500 ms: called; (c) a second token inside the window: called; (d) a non-own click (un-target): not called; (e) the spy returns false (an allowed click or a refused plan on a live run): nothing else posts and nothing throws; (f) with the real `refusalNotice` and injected `user`, `getRun`, `members`, `notify`: a GM posts nothing and never calls `getRun`; no run gives the `NoRun` lang key, a completed run `RunComplete`, an active run with a non-owner non-host `NoPartyCharacter`; (g) a source scan: `module.mjs` calls `noticeForUnroutedPropClick` between `routeTargetTokenEvent(` and `handleRoomFeatureClick(`.
- [ ] **Step 2: Run** `npx vitest run tests/room-feature-prop-refusal.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `noticeForUnroutedPropClick` (guard keyed by token id, entries older than 1000 ms are replaced) and the single call site in `module.mjs` with a module-level `const propNoticeGuard = new Map()`.
- [ ] **Step 4: Run** the new test, `tests/room-feature-tokens.test.mjs tests/refusal-reason.test.mjs tests/dungeon-permissions.test.mjs`, the module-load test and the ~31 whole-`scripts/` scan guards, through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4390): say why a prop token click is refused`.

## Gate

- Targeted tests as in Task 2 Step 4.
- Live check by the ops-verifier from a second (player) client on a scratch scene under the zz scratch scope with NO hosted run: targeting a prop token shows the no-run line once; then with a hosted run, the click behaves as before.
- Deployment impact: none. Architecture impact: none.

## Self-review

- Spec coverage: predicate (Task 1), one call site and the router unchanged (Task 2), no-spam guard (Task 2), GM exempt (Task 2 f), tests (both tasks), live (gate).
- Departure from the spec: the call goes through a small exported helper rather than inline in `module.mjs`, because `module.mjs` cannot be imported by a test; behaviour is the spec's.
- Types: `isOwnPropClick` returns boolean; `noticeForUnroutedPropClick` returns boolean (true when `refuse` posted).
- Proportion: short; no code bodies beyond signatures.
