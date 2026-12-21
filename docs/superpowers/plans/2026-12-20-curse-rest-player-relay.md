# Curse Rest Player Relay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Rest for the Night pressed on a player's own client reaches the active GM client, which runs the wasting-curse rest handler (`onRest`) for that actor exactly once, so the GM is prompted instead of rolling the save by hand.

**Architecture:** `pf2e.restForTheNight` is a `Hooks.callAll`, so it fires only on the client that ran the rest. A new `scripts/curse-rest-relay.mjs` holds a player-side sender and a GM-side validator and receiver on the module socket (`module.pf2e-dungeon-crawl`), the pattern of `devoted-guardian.mjs` and `combatant-write-relay.mjs`. The GM waits a short settle delay so the rest's own `deleteItem` reaches the GM client before `onRest` reads the actor. A player character's save stays a GM whisper (#2381); nothing about that changes.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-curse-rest-player-relay-design.md` (Refs #3229, stays open as the tracker).

## Global Constraints

- Refs #3229, stays open: no closing keyword anywhere.
- The message is closed: `{ type: "curse-rest", actorId }` and nothing else. No HP or condition data crosses the relay; the GM trusts nothing from the player beyond the actor id.
- The GM side validates: the actor exists and is `type: "character"`, the sender (a user id resolved to a `User`) owns it (`testUserPermission(sender, "OWNER")`), it carries a wasting curse (`wastingCursesOn`), and it was not handled within `RECENT_MS` (reuse the recent-handled record of `curse-hooks.mjs`). Only the active GM acts.
- The player side sends only when the local user is not the GM and the actor carries a wasting curse; it sends nothing otherwise.
- `game.socket` does not exist while `module.mjs` is evaluated (#1568, #2642): the listener registers from a `Hooks.once("ready")` handler through `safeRegister`, never at top level. Exactly one listener for this message type (a second would double the save, cf. #2644); `tests/socket-registration-ready.test.mjs` must pass with the new registration.
- Do not call `registerChoiceSocket` or any other module's socket registration.
- Agents never bump `module.json`. `scripts/dungeon-combat.mjs` is not touched.
- Architecture impact: a new module `scripts/curse-rest-relay.mjs` imported from `module.mjs`, with an edge to `curse-hooks.mjs`; refresh `docs/architecture.md` prose and GROUPS in the same PR with the `update-architecture-docs` skill (never the generated Mermaid block), and run the cycle and export-pin guards.
- Deployment impact: world reload on every client (the player and the GM sides both change); no containers or hosts. The gate names it.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| `pf2e.restForTheNight` argument | the actor document (`type: "character"`), called once per rested character on the acting client | n/a | `curse-hooks.mjs` header (pf2e 8.7.2 ~26527-26640) |
| Socket `senderId` | a user id string, resolved to a `User` via `game.users.get` before the ownership test | n/a | `devoted-guardian.mjs` receiver |
| `actor.hasPlayerOwner` | boolean | n/a | `onRest` already reads it |
| Wasting curse | effect items carrying `flags.pf2e-dungeon-crawl.<WASTING_FLAG>` (`wastingCursesOn(actor)`) | n/a | `wasting-curse.mjs` |
| Settle timing | the interval between the player's rest and the GM client having processed the rest's `deleteItem` for Drained | n/a | Task 2 Step 1 live measurement |

Tests give a player-client rest event, a GM client receiving the message with valid and invalid senders (not an owner, unknown actor, not a character, no curse), a duplicate, and the race where Drained went to 0, alongside the existing `onRest` fixtures.

## Review Focus

- The race: the relay reaches the GM before the GM's `deleteItem` for Drained; with no delay `onRest` ends the curse as stale. With the delay the save still rolls (whisper for a player character).
- A forged message from a user who does not own the actor, or for an NPC or unknown id, does nothing and sends no whisper.
- The same rest handled twice (GM-side hook and relay, or two relayed messages): one run only.
- Two GMs or no active GM: only the active GM acts; with none, the message is dropped silently.
- A player rest on an actor with no wasting curse sends nothing at all.

---

### Task 1: The relay module (sender, validator, receiver)

**Files:**
- Create: `scripts/curse-rest-relay.mjs`
- Modify: `scripts/curse-hooks.mjs` (export the recent-handled helpers the relay needs: a `handledRecently(actor, deps)` and `markHandled(actor, deps)` pair over the existing `recovered` style record, kept separate from the Drained-recovery record; and have the GM's own `registerCurseHooks` rest hook call `markHandled` after `onRest`), `scripts/module.mjs` (the player-side `pf2e.restForTheNight` registration and the ready-time socket registration, each through `safeRegister`; re-read how `registerDevotedGuardianSocket` is wired and mirror it)
- Test: `tests/curse-rest-relay.test.mjs` (create), `tests/socket-registration-ready.test.mjs` (extend its allow-list or expectations only as its own rules require)

**Interfaces:**
- Consumes: `wastingCursesOn(actor)` (`wasting-curse.mjs`), `onRest(actor, deps)` (`curse-hooks.mjs`), `isActiveGmClient`.
- Produces: `RELAY_TYPE = "curse-rest"`; `SOCKET = "module." + MODULE_ID`; `sendCurseRest(actor, deps) -> boolean` (player side: true when a message was emitted); `validateCurseRest(msg, { actor, sender, now, handledRecently }) -> { ok: boolean, reason?: string }` (pure); `handleCurseRest(msg, senderId, deps) -> Promise<{ ran: boolean }>` (GM side; applies the settle delay, re-reads the actor, calls `onRest`, never throws); `registerCurseRestSocket(socket = globalThis.game?.socket)`; `SETTLE_MS` (the value is set in Task 2, start at 1500 as a placeholder constant that Task 2 replaces).

- [x] **Step 1: Write the failing tests.**
  - `sendCurseRest`: a non-GM user with a cursed character emits one `{ type: "curse-rest", actorId }` on the module channel and returns true; a GM user, an actor with no curse, a non-character, or a missing socket emits nothing and returns false.
  - `validateCurseRest`: valid message and owner passes; an extra field in the message, a non-string `actorId`, an unknown actor, an NPC actor, a sender with only OBSERVER permission, an actor with no wasting curse, and a duplicate within `RECENT_MS` each fail with a reason.
  - `handleCurseRest`: not the active GM → `ran: false`, no `onRest`; valid → waits `SETTLE_MS` (fake timers), re-reads the actor, calls `onRest` once and marks it handled; the race (Drained removed by a `deleteItem` that arrives during the delay) ends with the save rolled, not the curse ended; a second identical message does nothing; an actor deleted during the delay does nothing; `onRest` throwing is swallowed.
  - The GM's own hook path: after `registerCurseHooks`' rest hook ran `onRest` for an actor, a relayed message for it within `RECENT_MS` is skipped.
  - `registerCurseRestSocket` registers exactly one listener that dispatches only `type === "curse-rest"`; with no socket it logs and returns.
- [x] **Step 2: Run** `npx vitest run tests/curse-rest-relay.test.mjs tests/socket-registration-ready.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces. The player-side hook is a second `pf2e.restForTheNight` listener registered in `module.mjs` (the existing GM handler stays as is). The settle delay is an injected async `deps.settle` defaulting to a `setTimeout` promise of `SETTLE_MS`. Refresh `docs/architecture.md` prose and GROUPS with the `update-architecture-docs` skill.
- [x] **Step 4: Run** the two files, `tests/curse-hooks*.test.mjs` (find with `ls tests | grep -i curse`), the cycle and export-pin guards and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [x] **Step 5: Commit** `feat(#3229): relay a player's curse rest to the GM` (Refs #3229, stays open).

### Task 2: Measure the settle delay and tune it

**Files:**
- Modify: `scripts/curse-rest-relay.mjs` (`SETTLE_MS`)
- Test: `tests/curse-rest-relay.test.mjs` (a pin on the final value's comment-documented bounds only)

**Interfaces:**
- Consumes: the relay from Task 1.
- Produces: the measured `SETTLE_MS`.

- [ ] **Step 1: Measure live (ops-verifier, zz scratch scope, `noRewards` and `holdAi` set).** With a player client and the GM client both connected, give a zz character a wasting curse and Drained 1, press Rest for the Night on the player client, and log on the GM client the timestamps of (a) the socket message arriving and (b) the Drained `deleteItem` hook firing; repeat at least five times, including once with several other effects on the actor. Report the largest gap seen.
- [ ] **Step 2: Set `SETTLE_MS`** to the largest observed gap plus a margin (at least double, never below 500 ms and never above 5000 ms), with a comment recording the measurements and date. If the measurement shows `deleteItem` always lands before the message, keep a 500 ms floor anyway and say so in the PR.
- [ ] **Step 3: Run** `npx vitest run tests/curse-rest-relay.test.mjs` and the scan guards. Expected: PASS.
- [ ] **Step 4: Commit** `feat(#3229): settle delay measured live` (Refs #3229, stays open).

### Gate

World reload on every client (Deployment impact); the architecture-doc check passes. After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, confirms with a connected player client: Rest for the Night on a cursed zz character produces the GM whisper once (not zero, not twice), the curse is not ended while Drained remains, and a rest on a character with no curse sends nothing. The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3229, stays open".

## Self-review

- Spec coverage: player sender (Task 1), closed validated message and GM-only action (Task 1), settle delay measured live (Task 2), no double run through the recent-handled record (Task 1), whisper behaviour unchanged (Global Constraints), architecture refresh and ready-time registration (Task 1).
- Types: `RELAY_TYPE`, `SOCKET`, `SETTLE_MS` and the three functions are defined in Task 1; Task 2 only changes the constant.
- Review Focus coverage: race (Task 1 tests, Task 2 measurement), forged message and duplicates (Task 1), no-curse send (Task 1).
