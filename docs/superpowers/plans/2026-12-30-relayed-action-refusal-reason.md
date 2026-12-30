# Relayed dungeon action: tell the player why it was refused — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A player whose relayed dungeon action is refused is told the reason (no hosted run, run complete, no party character, not the host), before a dialog opens where possible, instead of the generic "check that a GM is connected".

**Architecture:** One pure function `explainRequestRefusal` in `scripts/dungeon-permissions.mjs` reuses the predicates `isAuthorizedRequest` already uses and never changes them. The GM's ack gains an optional `reason` computed by the same function, so all sixteen `requestDungeonAction` call sites share the fix; a client helper `refusalNotice` runs the same function before the dialog on the seven widened player click paths.

**Tech Stack:** Foundry VTT 14, ESM `scripts/*.mjs`, vitest, `lang/en.json`.

**Spec:** `docs/superpowers/specs/2026-12-30-relayed-action-refusal-reason-design.md` (issue #4378; refs #4378, stays open as the tracker).

## Global Constraints

- `isAuthorizedRequest` and `WIDENED_ACTIONS` are NOT edited (spec non-goal). No new permission; only the clicking player is told.
- New lang keys: `PF2EDC.Dungeon.Refusal.NoRun`, `.RunComplete`, `.NoPartyCharacter`, `.NotHost`. `PF2EDC.Dungeon.RequestFailedWarning` becomes exactly "No answer from a GM client. Check that a GM is connected." and is used for timeouts only.
- A GM is never checked client-side (a GM acts directly, no relay).
- Foundry 14 only, no v13 fallbacks. Agents never bump `module.json`.
- Deployment impact: none (module code and lang only). Architecture impact: none (one pure function in an existing module; no import changes; `loot-to-stash.mjs` keeps its lazy import).

## Live data shape

| Field read | Live shape | How checked | Fixture |
|---|---|---|---|
| `run` (`getRunState(sceneId)`, client and GM) | plain object from world setting `dungeonRuns` keyed by scene id: `{ hostUserId, completed? }`; `null` when none | `dungeon-runner.mjs:208` | plain objects, not Documents |
| `user` | a `User` document: `id`, `isGM`, and `active` as a live getter. GM side: `game.users.get(requestingUserId)` | `canRelayRoomFeature` (`dungeon-permissions.mjs:158`) reads `active` and `isGM` | `{ id, active, isGM }` objects; client side passes `{ ...user, active: true }` exactly as `canUserSendWidenedAction` does |
| `partyMembers` | `game.actors.party.members`, an Array of Actors; `m.type === "character"`, `m.ownership` a plain `{ [userId]: level }` object, OWNER = 3 | `ownsPartyCharacter` (`dungeon-permissions.mjs:149`) | the `partyMembers` fixture of `tests/dungeon-permissions.test.mjs:507` |
| ack | socket message `{ type: "dungeon-action-ack", id, ok, reason? }`; `reason` is one of the four codes or `"failed"`; an older GM client sends no `reason` | `dungeon-remote.mjs:236,293` | an ack with and without `reason` |

## Review Focus

1. A GM clicking never gets a notice and never reads the run (Task 3 test).
2. The ack of an older GM client has no `reason`: the player sees the new "could not complete" line, not the timeout line (Task 2 test).
3. A handler that throws acks `ok: false`: the player sees the "could not complete" line, not "No answer from a GM client" (Task 2 test).
4. A pre-click refusal sends nothing: no relay call, so no second warning from the ack (Task 3 tests).
5. A host who owns no party character is still allowed (pinned by the Task 1 table).
6. A `lootToStash` click whose token has no scene (`sceneId: null`) reads no run and reports `noRun` (Task 3 test).

## File Structure

- Modify `scripts/dungeon-permissions.mjs`: add `REFUSAL_REASONS`, `REFUSAL_LANG_KEYS`, `explainRequestRefusal`.
- Modify `scripts/dungeon-remote.mjs`: GM ack `reason`; `requestDungeonAction` message by reason; new exported `refusalNotice`.
- Modify the click paths: `scripts/module.mjs` (`triggerTrapDisableClick`, `triggerStairsClick`, the `handleRoomFeatureClick` deps), `scripts/room-feature-check.mjs`, `scripts/ui/dungeon-app.mjs` (tracker room-feature click, non-GM branch), `scripts/loot-to-stash.mjs`, `scripts/ui/marching-order-app.mjs`.
- Modify `lang/en.json`. Tests: `tests/dungeon-permissions.test.mjs`, new `tests/refusal-reason.test.mjs`.

---

### Task 1: `explainRequestRefusal` and its table test

**Files:** Modify `scripts/dungeon-permissions.mjs`; Test `tests/dungeon-permissions.test.mjs`.

**Interfaces:**
- Produces: `export const REFUSAL_REASONS = Object.freeze({ noRun: "noRun", runComplete: "runComplete", noPartyCharacter: "noPartyCharacter", notHost: "notHost" })`; `export const REFUSAL_LANG_KEYS` mapping each code (plus `failed`) to `PF2EDC.Dungeon.Refusal.NoRun | RunComplete | NoPartyCharacter | NotHost | ActionFailed`; `export function explainRequestRefusal(actionName, user, run, partyMembers): string | null`.

- [ ] **Step 1: Write the failing table test.** In `tests/dungeon-permissions.test.mjs`, a `describe("explainRequestRefusal (#4378)")`. Actions: every member of `WIDENED_ACTIONS`, `"startRun"`, and the host-only `"abandonRun"`, `"retreat"`, `"recordPuzzleStageOutcome"`. Runs: `null`, `{ hostUserId: "h", completed: true }`, `{ hostUserId: "h" }`. Users (non-GM): the owner `p` (owns a party character), the non-owner `x`, the host `h` (owns none). Assert for every combination: `(explainRequestRefusal(a, u, run, members) === null) === isAuthorizedRequest(a, u.id, run, { ownsPartyCharacter: WIDENED_ACTIONS.has(a) && canRelayRoomFeature({ ...u, active: true }, members) })`. Then pin the reasons: widened + `null` run → `noRun`; widened + completed run → `runComplete`; widened + active run + non-owner non-host → `noPartyCharacter`; host-only + `null` run → `noRun`; host-only + active run + non-host → `notHost`; `startRun` + another host's run → `notHost`. A GM user (`isGM: true`) returns `null` for every action (a GM never relays; this is the one deliberate difference from `isAuthorizedRequest`, so it is asserted separately and excluded from the equivalence loop). A user with no `id` returns `notHost`.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-permissions.test.mjs`. Expected: FAIL (`explainRequestRefusal` is not exported).
- [ ] **Step 3: Implement** the three exports in `dungeon-permissions.mjs`. Order for a widened action: no `run` → `noRun`; `run.completed` → `runComplete`; neither the host nor an owner (`canRelayRoomFeature({ ...user, active: true }, partyMembers)`) → `noPartyCharacter`; else `null`. Host-only action: no `run` or no `run.hostUserId` → `noRun`; `run.hostUserId !== user.id` → `notHost`; else `null`. `startRun`: `null` when `!run || run.hostUserId === user.id`, else `notHost`. It calls `isAuthorizedRequest` last as the arbiter: if the reasons above return `null` it returns `null` only when `isAuthorizedRequest` agrees, otherwise `notHost` (so a future change to the rule can never yield "allowed" for a refused request).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4378): explainRequestRefusal`.

### Task 2: The ack carries the reason; the message names it

**Files:** Modify `scripts/dungeon-remote.mjs`, `lang/en.json`; Test new `tests/refusal-reason.test.mjs`.

**Interfaces:**
- Consumes: Task 1's `explainRequestRefusal`, `REFUSAL_LANG_KEYS`.
- Produces: ack `{ type: "dungeon-action-ack", id, ok, reason? }`; `requestDungeonAction` resolves as before.

- [ ] **Step 1: Write the failing tests** in `tests/refusal-reason.test.mjs` (stub `game`, `ui`, `foundry.utils.randomID` with `vi.stubGlobal`; capture the handler passed to `game.socket.on` after `registerDungeonActionSocket()`): (a) a GM-side request refused by authorization acks `ok: false, reason` equal to `explainRequestRefusal(...)` for that user; (b) a handler that throws acks `ok: false, reason: "failed"`; (c) an unknown action acks `ok: false, reason: "failed"`; (d) `requestDungeonAction` given an ack with a reason warns with the localized `REFUSAL_LANG_KEYS[reason]`; (e) given an ack with no reason it warns with `PF2EDC.Dungeon.Refusal.ActionFailed`; (f) on timeout (fake timers) it warns with `PF2EDC.Dungeon.RequestFailedWarning`; (g) an ack `ok: true` warns nothing. Add a lang test: each of the five keys exists in `lang/en.json` and `RequestFailedWarning` equals "No answer from a GM client. Check that a GM is connected.".
- [ ] **Step 2: Run** `npx vitest run tests/refusal-reason.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `registerDungeonActionSocket`: compute `reason` only when `ok` is false: `handler ? explainRequestRefusal(msg.actionName, game.users.get(msg.requestingUserId), run, game.actors?.party?.members ?? []) ?? "failed" : "failed"`; include it in the ack. In `requestDungeonAction`, `done(ok, reason)`: a timeout calls `done(false, null, true)` and warns `RequestFailedWarning`; an ack warns `REFUSAL_LANG_KEYS[reason] ?? REFUSAL_LANG_KEYS.failed`; the ack listener passes `msg.reason`. Add the five lang strings: NoRun "There is no dungeon run in progress here: ask the GM to start one."; RunComplete "This dungeon run is already complete."; NoPartyCharacter "You need to own a character in the Party to do that."; NotHost "Only the run's host can do that."; ActionFailed "The GM client could not complete that request." (**plan call beyond the spec**: a thrown handler and an older GM client's ack have no refusal reason, and the timeout wording would point at the wrong cause again; flagged for the owner). Reword `RequestFailedWarning`.
- [ ] **Step 4: Run** the new test plus `tests/dungeon-permissions.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4378): dungeon action ack carries a refusal reason`.

### Task 3: `refusalNotice` before the dialog on the seven widened click paths

**Files:** Modify `scripts/dungeon-remote.mjs`, `scripts/module.mjs`, `scripts/room-feature-check.mjs`, `scripts/ui/dungeon-app.mjs`, `scripts/loot-to-stash.mjs`, `scripts/ui/marching-order-app.mjs`; Test `tests/refusal-reason.test.mjs`, `tests/room-feature-check*.test.mjs`, `tests/marching-order-app.test.mjs`, and the loot-to-stash test.

**Interfaces:**
- Consumes: Task 1 and 2.
- Produces: `export function refusalNotice(actionName, args, deps = {}): boolean` in `dungeon-remote.mjs`: true when it posted a refusal warning (the caller returns without a dialog or a relay). `deps`: `user = game.user`, `getRun = (sceneId) => getRunState(sceneId)`, `members = game.actors?.party?.members ?? []`, `notify = (m) => ui.notifications.warn(m)`, `localize`. A GM user returns `false` without reading the run. `args.sceneId` missing reads no run (`null`).

- [ ] **Step 1: Write the failing tests.** `refusalNotice`: GM → false, `getRun` not called; player with no run → true and the `NoRun` line; completed run → `RunComplete`; active run and an owner → false and nothing posted; `sceneId: null` → `NoRun`. Per path: `handleRoomFeatureClick` (non-GM) with `refuse` returning true → `relay` not called, no dialog; `promptRoomFeatureCheck` (non-GM, puzzle and skill_challenge) → `promptPuzzleStage`/`promptSkillChallenge` not called; `renderLootStashButton` click with `refuse` true → `relay` not called; the marching-order `#move` non-GM branch → `requestDungeonAction` not called. For the two `module.mjs` paths and the tracker click (not exported), add source-order pins in the style of `tests/trap-disable-ui.test.mjs`: in `triggerTrapDisableClick` the text `refusalNotice("attemptTrapDisable"` precedes `promptTrapDisable(`; in `triggerStairsClick` `refusalNotice("useStairs"` precedes `requestDungeonAction("useStairs"`; in `dungeon-app.mjs` `refusalNotice("roomFeatureInteract"` precedes `requestDungeonAction("roomFeatureInteract"`.
- [ ] **Step 2: Run** the listed files. Expected: FAIL.
- [ ] **Step 3: Implement.** Add `refusalNotice` (it calls `explainRequestRefusal`; `user` is `{ ...game.user, active: true }`, built with the id and isGM read from the live user). Call sites, one line each and non-GM only: `triggerTrapDisableClick` first line after `sceneId` is read (`if (!game.user.isGM && refusalNotice("attemptTrapDisable", { sceneId })) return;`); `triggerStairsClick` before the relay (`useStairs`); `handleRoomFeatureClick` and `promptRoomFeatureCheck` take a new optional dep `refuse(actionName, args) => boolean` (`roomFeatureInteract` before the relay; `attemptPuzzleStage` / `attemptSkillChallenge` before each dialog), and the `module.mjs` deps object at ~1228 passes `refuse: refusalNotice`; the tracker's non-GM branch of the room-feature click (`dungeon-app.mjs` ~1824); `renderLootStashButton` takes an injectable `refuse` defaulting to a wrapper that lazily imports `dungeon-remote.mjs` (keeps the no-cycle rule of `relayDungeonAction`) and skips the relay when it returns true; the marching-order `#move` non-GM branch (`setMarchingOrder`). No other file changes its imports.
- [ ] **Step 4: Run** the files of Step 1, then the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`, about 31 files) and every test that reads `module.mjs` or `dungeon-app.mjs` source (`grep -ln "module.mjs\|dungeon-app.mjs" tests/*.test.mjs`) through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4378): tell a player why a relayed click is refused, before the dialog`.

## Gate

- Targeted tests of Tasks 1-3 and the scan guards pass; CI `test` green; PR auto-merged with "Refs #4378, stays open".
- Deployment impact: none. Architecture impact: none (pure function added to an existing module, no import changes; no `docs/architecture.md` edit).
- **Live (ops-verifier, second client as a player, "zz scratch scope")**: on a scratch scene with no hosted run, a player's click on a detected trap shows the `NoRun` line and opens no dialog; after the host starts a run, the same click opens the dialog as before. No world write beyond the scratch scene.

## Self-review

- Spec coverage: reason function and table test (Task 1), ack reason and wording (Task 2), pre-click notice on the seven actions (Task 3), live gate. The spec's "fifteen other call sites share the fix" holds through the ack reason with no per-site edit.
- Calls beyond the spec: the `ActionFailed` line (Task 2); the GM returning `null` from `explainRequestRefusal` (the spec's table has a GM column).
- Types: `explainRequestRefusal(actionName, user, run, partyMembers)` matches `canUserSendWidenedAction`'s argument order; `refusalNotice` returns a boolean everywhere it is used.
