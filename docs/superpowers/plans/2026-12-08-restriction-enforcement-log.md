# GM Log of Blocked and Overridden Rolls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Post one compact GM-only whisper per restriction-gate decision (blocked, override granted, override spent, kept blocked, and #1198's advisory-allowed), flagged so lines can be found and cleared, without ever affecting a roll.

**Architecture:** A `postRestrictionLog(kind, details)` closure inside `createRestrictionHandlers` (`scripts/action-restriction-install.mjs`) builds the line and flags and posts it through `ChatMessage.create` to `gmIds()`. It is fire-and-forget (`Promise.resolve().then(...).catch(log.error)`), called from `onPreCreate` (blocked, override spent, advisory-allowed) and from the two button handlers in `bindOverrideCard` (granted, kept).

**Tech Stack:** Foundry VTT v13 module (ESM), vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-restriction-enforcement-log-design.md` (#1199)

## Global Constraints

- Flag on every log message: `flags.pf2e-dungeon-crawl.restrictionLog = { kind, actorId, ability, label, userId }`.
- GM-only: `whisper: gmIds()`. One plain single-line message per event; all names/labels escaped with the file's existing `esc`.
- Texts: blocked "<name>'s <action> was blocked (<ability>)."; granted "GM <name> allowed one <kind> roll for <name>."; spent "<name>'s overridden <action> went through."; kept "GM <name> kept <name>'s <action> blocked."; advisory "<name>'s <action> was allowed (advisory) (<ability>)." (wording free where the builder prefers; the structure above is pinned by tests as substrings of actor name, action label and ability).
- Write-only and fail-open: a failed or throwing post is console-logged and never changes a roll's decision, delays it, or reaches players. The override card, player whisper and `decideRoll` are unchanged apart from two extra `data-*` attributes on the card (below).
- Every merge bumps `module.json` patch version (fetch first; never reuse a number).

## Deployment impact

None. Module code only; no `ops` ticket, no live playtest needed. The PR body says "Refs #1199" (no closing keyword); the worker closes #1199 by hand after merge.

## Architecture impact

None. No file's imports change.

## Planner decisions

- **Logger location:** inside `createRestrictionHandlers`, closing over `game`, `ChatMessage`, `log`, `gmIds` and `esc`; there is no nearer home, and it needs the injected deps for testing. Exposed on the returned object as `postRestrictionLog` for direct tests.
- **Button details:** the card is bound from the DOM, so Task 2 adds `data-ability` and `data-label` and `data-actor-name` attributes to the override card (invisible; text, buttons and classes unchanged). The click handlers read these, plus `game.user.name`/`game.user.id` for the GM.
- **Double click logs once:** each button handler guards with a local `handled` flag set synchronously before any `await`, and calls `done()` first, so a fast second click is a no-op.
- **#1198 ordering (whichever lands second adapts).** #1198's plan is already merged but may not be implemented. This plan is written so it works either way:
  - If `deps.enforcementMode` does not yet exist in the code, Task 3 is skipped (builder notes it on #1199) and #1198's builder adds the advisory call when it lands.
  - If #1198 has landed, Task 3 replaces its inline advisory GM `ChatMessage.create` with `postRestrictionLog("advisory", ...)`, keeping the advisory player whisper unchanged.
  The dispatcher can sequence either way; the two tickets share `onPreCreate` and its test file, so they must not be built concurrently.

## Review Focus

- Name or label containing HTML (`<b>x</b>`): escaped in the line and the flag-free text (Task 1 test).
- `ChatMessage.create` rejects or `gmIds()` throws: the roll's decision (`false`/`undefined`) is unchanged (Task 1 test).
- Button double-clicked: exactly one log (Task 2 test).
- Override spent: the roll after an Allow once logs "went through" once; the following disallowed roll logs "blocked", not "went through" (Task 1 test).
- Unrestricted / AI / non-combat roll: nothing posted (Task 1 test).

### Task 1: Logger, blocked and override-spent events

**Files:**
- Modify: `scripts/action-restriction-install.mjs`
- Test: `tests/action-restriction-install.test.mjs`

**Interfaces:**
- Produces (on the object returned by `createRestrictionHandlers`): `postRestrictionLog(kind: "blocked"|"granted"|"spent"|"kept"|"advisory", d: { actorId: string, actorName: string, ability: string, label: string, kindLabel?: string, gmName?: string }): void`. Internally builds the text per the Global Constraints and flags `{ kind, actorId, ability, label, userId: game.user?.id ?? null }`; posts to `gmIds()`; never throws.

- [ ] **Step 1: Write the failing tests** using the existing `world()` helper (`created` collects `ChatMessage.create` payloads; the player whisper goes to `["p1"]`, GM output to `["gm1"]`): `blocked: a block posts the player whisper, the GM card and exactly one GM log line` (3 creates; the log has `whisper ["gm1"]`, `flags["pf2e-dungeon-crawl"].restrictionLog` with `kind: "blocked"`, `actorId: "a1"`, `ability: "Drown"`, and content containing "Valeros" and "blocked"); `spent: an allowOnce roll goes through and logs one "went through" line` (`restriction: { allowOnce: { kind: "strike" } }`; return undefined; one create with kind `"spent"`); `after the override is spent the next disallowed roll logs blocked` (kind `"blocked"`); `names and labels are escaped` (actor named `<b>Val</b>`; content has `&lt;b&gt;` and no raw `<b>`); `a rejecting ChatMessage.create still returns the same decision` (block returns `false`, spent returns `undefined`; after `flush()` `log.error` was called); `no log for an unrestricted roll, an AI actor, or a non-disallowed roll` (damage, `ai: true`, `inCombat: false` → zero creates). Update the existing "blocks ... posts both whispers" test's length assertion from 2 to 3 (its `created[0]`/`created[1]` indices stay valid because the log is posted last).
- [ ] **Step 2: Run** `npx vitest run tests/action-restriction-install.test.mjs` → FAIL.
- [ ] **Step 3: Implement** `postRestrictionLog` and call it from `onPreCreate`: for `"blocked"` inside the existing block `.then(async () => {...})` after the two existing `ChatMessage.create` calls (so the existing posts and their order are untouched, and a log failure there is caught by the same `.catch`); for `"spent"` in the `decision.consumeAllowOnce` branch before its `return`. The logger itself catches everything (`try`/`Promise.resolve().then(...).catch(log.error?.(...))`).
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1199: restriction log helper; blocked and override-spent lines"`

### Task 2: Override-card button events

**Files:**
- Modify: `scripts/action-restriction-install.mjs` (the card HTML in `onPreCreate`; `bindOverrideCard`)
- Test: `tests/action-restriction-install.test.mjs`

**Interfaces:**
- Consumes: `postRestrictionLog` (Task 1).

- [ ] **Step 1: Write the failing tests** with a minimal DOM stub for `bindOverrideCard` (an object with `querySelector`/`querySelectorAll` returning button stubs that record `addEventListener` callbacks, and a `dataset` of `{ actorId: "a1", effectId: "e1", kind: "strike", ability: "Drown", label: "Strike", actorName: "Valeros" }`; `game.user = { id: "gm1", name: "Gamma", isGM: true }`): `allow once click logs one granted line` (content has "Gamma", "strike", "Valeros"; `kind: "granted"`; the effect update still happens); `keep blocked click logs one kept line`; `a second click on the same button logs nothing more` (invoke the stored callback twice); `a failing post leaves the buttons disabled and the update done` ; `the override card carries data-ability, data-label and data-actor-name, escaped` (inspect the GM card `content` from a block).
- [ ] **Step 2: Run** the test file → FAIL.
- [ ] **Step 3: Implement:** add `data-ability`, `data-label`, `data-actor-name` (escaped) to the override card; in `bindOverrideCard`, a per-card `let handled = false`; each click handler returns immediately if `handled`, sets `handled = true` and calls `done()` first, then (allow) performs the effect update then `postRestrictionLog("granted", ...)`, or (keep) `postRestrictionLog("kept", ...)`; the GM name is `game.user?.name`.
- [ ] **Step 4: Run** → PASS, then the whole file and `tests/action-restriction.test.mjs`.
- [ ] **Step 5: Commit** `git commit -am "#1199: log Allow once and Keep blocked clicks"` (after `git add -A`).

### Task 3: Advisory kind (only if #1198 has landed)

**Files:**
- Modify: `scripts/action-restriction-install.mjs` (the `warn` branch of `onPreCreate`)
- Test: `tests/action-restriction-install.test.mjs`

- [ ] **Step 1: Check** `git fetch origin && grep -n "enforcementMode" scripts/action-restriction-install.mjs`. If absent, skip this task, comment on #1199 and #1198 that #1198's builder must route its advisory GM whisper through `postRestrictionLog("advisory", ...)`, and go to Task 4.
- [ ] **Step 2: Write the failing test** `advisory: the GM whisper is a restrictionLog line of kind "advisory" with the actor, action and ability, and still carries no buttons`; update #1198's advisory test that counted raw whispers to expect the player whisper plus the one flagged log line.
- [ ] **Step 3: Run** → FAIL. **Step 4: Implement** by replacing #1198's inline GM `ChatMessage.create` in the `warn` branch with `postRestrictionLog("advisory", ...)`; leave the player whisper as is. **Step 5: Run** the test file → PASS.
- [ ] **Step 6: Commit** `git commit -am "#1199: advisory GM whisper through the restriction log"`.

### Task 4: Gate and version

- [ ] **Step 1:** `git fetch origin`; bump the `module.json` patch version past `origin/main`'s.
- [ ] **Step 2: Gate:** `npx vitest run tests/action-restriction.test.mjs tests/action-restriction-install.test.mjs` → PASS, then the full `npx vitest run` → PASS.
- [ ] **Step 3: Commit** `git commit -am "#1199: version bump"`; open the PR with "Refs #1199" and merge it; close #1199 by hand afterwards.
