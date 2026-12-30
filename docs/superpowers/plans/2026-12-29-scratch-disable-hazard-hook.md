# Scratch Disable-Hazard Hook Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A scratch-only, GM-only verification hook `module.api.testing.disableHazard(sceneId, { actorId, skill, hazardTokenId? })` that runs the production disable attempt (`attemptTrapDisableForScene`, `scripts/trap-combat.mjs` ~804) exactly as a player's click does, so #3450's last check (a disable attempt on Dance of Death) can be driven by the relay GM.

**Architecture:** A new leaf `scripts/scratch-disable-hazard.mjs` (guards, the hazard pick check, result shape) takes `attemptTrapDisableForScene` as an injected dependency; `module.mjs` hands the leaf's API to the scratch API through the existing `extraApi` spread (the #4188/#4191 pattern, merged with #4284/#4306's if they have landed), so `dungeon-combat.mjs` is untouched.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-scratch-disable-hazard-hook-design.md` (#4316, PR #4320).

## Global Constraints

- The hook calls `attemptTrapDisableForScene(sceneId, actorId, skill, {})` UNCHANGED, with NO `requestingUserId` (the trusted direct GM-client call, as `module.mjs` ~1281 already does); it sets no DC, invents no skill, adds no rule. `skill` is required and only passed through (`rollTrapDisableAttempt` reads the hazard's own disable skill and DC, `trap-combat.mjs` ~184, and returns null when the actor lacks the skill).
- Guards, ALL before anything runs (a refusal throws `holdAi: ... refusing ..., nothing run`): the active GM client only; the scene flagged `holdAi`, named `zz...` and not real play (`assertScratchHeldCombat` takes a combat; the leaf uses a small scene-form check built from the same `aiTurnsHeld`/`isRealPlayScene`/`isScratchHallScene` helpers `scratch-hazard-turn.mjs` uses (Task 2 names exactly which are exported; if the combat-form guard cannot take a scene, export a scene-form sibling there, a one-line change); the attempter's actor id is in the scene's recorded `scratch.actorIds` (`scene.getFlag("pf2e-dungeon-crawl", "scratch").actorIds`) and is not a character-party member (`game.actors.party.members`); the scene holds EXACTLY ONE live trap hazard token (flag `trapHazard`, no `trapSpent`, actor without `trapTriggered`, the filter `attemptTrapDisableForScene` itself applies) and, when `hazardTokenId` is given, it is that token; otherwise the error says "ambiguous" or "none" and lists the live ones, nothing run; no other call in flight (module flag cleared in `finally`).
- Result (plain JSON): `{ ok, ran, reason?, hazard: { id, name }, result: { outcome, total, dc, disabled, skill } | null, spent, triggered, messages, notes, round, turn }`. `result` is the function's own `{ disabled, outcome, dc, skill }` plus `total`, read from the roll chat message created during the call (`rolls[0].total`, null when absent); `spent`/`triggered` are read AFTER the call from the token's `trapSpent` flag and the actor's `trapTriggered` flag; `messages`: ids of chat messages created during the call (id snapshots of `game.messages` before and after); `notes`: the text lines of those messages, HTML stripped, capped at 12 (the roll card and GM whispers). A null return is `ran: false` with a `reason` (`no-skill`, `in-flight`, `no-actor`); `round`/`turn` come from the scene's module combat when one exists, else null.
- No model call, no settings read or write. The hook is reachable only through `module.api.testing`. `scripts/dungeon-combat.mjs` is not edited (#2388). New `module.mjs` lines read no `game` at load (module-load test). Foundry 14 only; agents never bump `module.json`.
- Left out: a player-permission test path (`requestingUserId`) and any new disable rule.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Hazard token | an unlinked token with flags `trapHazard`, `dungeonSlot`, optionally `trapSpent`; `token.actor` a hazard actor with the actor flag `trapTriggered` | `trap-combat.mjs` ~810, `dungeon-scene.mjs` ~1508 |
| Hazard actor | `system.details.disable` HTML with `@Check[skill|dc:N]` entries (`parseDisableChecks`) | `trap-combat.mjs` ~185 |
| Attempter | `game.actors.get(actorId)` with `actor.skills[skill]`; a Party member is in `game.actors.party.members` | `trap-combat.mjs` ~831 |
| Scratch record | `scene.getFlag("pf2e-dungeon-crawl", "scratch") = { runId, createdAt, actorIds }`; scene named `zz...` | `scratch-dungeon.mjs` |
| Roll message | the last chat message has `flags.pf2e.context.outcome` and `rolls[0].total` | `rollTrapDisableAttempt` |

Fixtures use these live shapes (an unlinked hazard token with the flags, a hazard actor's disable HTML, a scene flag, a message list).

## Review Focus

- Every guard refuses before `attemptTrapDisableForScene` is called, and no write happens (Task 2).
- Two live hazards refuse as ambiguous; a `hazardTokenId` naming a spent or other token refuses (Task 2).
- A critical failure triggers the trap (`triggered: true`, the roll returned); a success marks it spent and fires `onHazardDisabled`; a failure leaves it unspent (Task 2).
- An actor without the skill returns `ran: false` (Task 2).
- A throw inside the attempt clears the in-flight flag (Task 2).

## File Structure

- Create `scripts/scratch-disable-hazard.mjs`: `createDisableHazardApi(deps)`.
- Modify `scripts/module.mjs`: one import and one spread entry in `extraApi`.
- Modify `scripts/scratch-hazard-turn.mjs` only if a scene-form guard export is needed (Task 2).
- Modify `docs/architecture.md` and `GROUPS` (`update-architecture-docs`).
- Test: `tests/scratch-disable-hazard.test.mjs`.

### Task 1: Read: a scratch Dance of Death carries the `trapHazard` flag

- [ ] **Step 1:** Read how the scratch family gets a Dance of Death onto a scene: the generator route (`populateSlotTrap`, `dungeon-scene.mjs` ~1508, which writes `trapHazard: true` with `dungeonSlot`; `scratch-dungeon.mjs` `trapsOf` ~148 reports exactly the tokens carrying that flag) versus a hand-placed hazard (the verifier's zz clone or a plain token drop, which carries no `trapHazard`). Record on #4316 (a) which route the #3450 check uses and whether its token carries `trapHazard`, (b) whether `dungeonSlot` is needed by `attemptTrapDisableForScene` (it is not read there). If the hand-placed route lacks the flag, the setup (the ops-verifier's scratch recipe, or the existing scratch dungeon helper) sets `trapHazard: true` with one token flag write at verification (owner confirmation through the ops-verifier); no code in this plan sets it. A generator route that does not place Dance of Death is a File request through the dispatcher.

### Task 2: The leaf and the wiring

**Files:**
- Create: `scripts/scratch-disable-hazard.mjs`
- Modify: `scripts/module.mjs`, `docs/architecture.md` (and `scripts/scratch-hazard-turn.mjs` for a scene-form guard if needed)
- Test: `tests/scratch-disable-hazard.test.mjs`

**Interfaces:**
- Produces: `createDisableHazardApi(deps = {}): { disableHazard(sceneId, opts = {}): Promise<Result> }` with `deps = { isGm, getScene, attempt, messageIds, messageById, getParty, now }` (production defaults read `game`); `module.mjs` passes `attempt: attemptTrapDisableForScene` (already imported there, line ~383).

- [ ] **Step 1: Write the failing tests:** each guard refuses with zero calls to `attempt` (not GM, no scene, real-play scene, no `holdAi`, non-`zz` scene, actor not in `scratch.actorIds`, actor a Party member, no live hazard, two live hazards, `hazardTokenId` naming a different/spent token, call in flight); a success returns `disabled: true`, `spent: true` and fires the `onHazardDisabled` reaction hook (spy through the injected `attempt` stand-in that mimics the real flags); a critical failure returns `triggered: true` and the roll; a failure returns `spent: false`; the attempt is called as `attempt(sceneId, actorId, skill, {})` with no `requestingUserId` key at all; `null` from `attempt` gives `ran: false` with a reason; `total` is read from the new roll message and null when absent; `messages` are only ids created during the call and `notes` are stripped text capped at 12; a throw rethrows and clears the in-flight flag; no setting is read or written.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/scratch-disable-hazard.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the leaf and, in `module.mjs`, `extraApi: { ...createForcedDecisionApi(), ...createFixtureItemApi(), ...createDisableHazardApi({ attempt: attemptTrapDisableForScene }) }` (merge with the #4284 `createHeuristicTurnApi` and #4306 `createRunCandidateApi` spreads if they have landed).
- [ ] **Step 4: Docs.** Run `update-architecture-docs` for the new leaf (imports `scratch-hazard-turn.mjs`; imported by `module.mjs`): prose and `GROUPS`; do not edit the generated graph.
- [ ] **Step 5: Run** the new test, `tests/scratch-*.test.mjs`, `tests/trap-combat*.test.mjs`, `tests/module-load-safety.test.mjs`, `tests/combat-module-cycles.test.mjs`, the source-pin tests that read `module.mjs` (`grep -ln "readFileSync" tests/*.test.mjs` naming it) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4316): a scratch-only hook to drive a hazard disable attempt`.

## Gate

- The new test and the neighbouring scratch and trap tests pass; the source-pin tests, cycle test, module-load test and scan guards pass.
- **Architecture impact:** one new leaf (`scratch-disable-hazard.mjs`, imported by `module.mjs`); Task 2 Step 4 updates the prose and `GROUPS`.
- **Deployment impact:** `scripts/` changes, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4316, stays open").
- **Live check (ops-verifier, scratch scope; owner confirmation for the scratch setup and any flag write):** a scratch scene with one Dance of Death and a scratch attempter: `testing.disableHazard(sceneId, { actorId, skill })` returns the roll; a success marks it spent and releases the creatures it set dancing (#3450's last check); delete only the recorded message ids and the scratch dungeon afterwards.

## Self-review

- **Spec coverage:** the hook calls the production attempt unchanged with no `requestingUserId` (Constraints, Task 2); skill passed through, no DC invented (Constraints); every guard before anything runs including the exactly-one-live-hazard rule and `hazardTokenId` (Constraints, Task 2); the return shape with messages and capped notes (Constraints); no model call or settings write (Constraints, tests); the `trapHazard` flag check (Task 1); tests as listed.
- **Decisions beyond the spec:** `total` is read from the roll message because the production result has none; `spent`/`triggered` are read after the call from the flags; the hazard pick is a guard check, never an override of the function's own pick; a scene-form guard sibling is exported only if `assertScratchHeldCombat` cannot take a scene.
- **Type consistency:** `createDisableHazardApi`, `disableHazard`, the result keys and the guard messages are named the same throughout.
- **Proportion:** two tasks (a read, the leaf and wiring).
