# Scratch test hooks: turn-start/turn-end handlers and the aura-entry check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two GM-only hooks on `module.api.testing` let the ops-verifier run the production turn-start / turn-end handlers for one combatant, and the production aura-entry check as if a token moved to a cell, on a held `zz` scratch combat, without advancing the turn or writing a token position.

**Architecture:** A new leaf `scripts/scratch-turn-handlers.mjs` holds the guards, two read-only views (a combat view naming the combatant as current or previous; a token view at `toCell`), the curated per-phase handler lists with an explicit excluded list, and `createScratchTurnApi(deps)`. Every production function arrives through `deps` from `module.mjs` (so the leaf imports only `scratch-hazard-turn.mjs` and `scratch-run-candidate.mjs`, never a combat core, #2388). `npc-aura-enter-hooks.mjs` gets three behaviour-preserving splits so production and the hooks run the same code.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-scratch-turn-handlers-design.md` (issue #4417; refs #4417, #4393, #4306, #4284, #3458, #2530, #4380, stays open as the tracker)

## Global Constraints

- Scratch only and GM only; refusals throw `holdAi: <why>; refusing to <verb>, nothing run` BEFORE anything runs (the `runCandidate` convention). Guards in order: active GM; combat exists; `assertScratchHeldCombat(combat, verb, { requireZz: true })`; no real player character, Party member or player-owned actor anywhere in the combat (a `zz` clone passing `isScratchPlayerActor` is allowed); the combatant or token exists on this combat; `phase` is `"start"` or `"end"`; `toCell` is `{ col, row }` of finite integers inside the scene; one call at a time (a lock shared by both hooks).
- Neither hook advances the combat's turn or round, plays an AI turn, writes a token position, or resolves or ends the combat. Never called by `runTurnHandlers`: `maybeResolveCombat`, `startTurnDancing`, `emitTurnStart`, `autoPlayCombatantTurnIfDue`, `runImprisonedTurnStart`, `runProximityTurnReactions`, `runCreatureEventsTurnChange`, every `sweep*`, `applyDuePendingReawakens`, `runSaveOutcomeTurnStart`, `expireImpalingGrabs`.
- Phase lists (spec): start = `detonateDuePendingBlasts`, `applyErosionAuraTurnStart`, the aura-enter start half (`runAuraTurnStart`: the hold's pull; then `runAuraHealTurnStart`), `applyOverwhelmTurnStart`, `runSustainedTurnStart`; end = `runAuraOwnSaves`, the aura-enter end half (`runAuraTurnEnd`: re-save and hold), `clearMandibleFrenzyOnTurnEnd`.
- Production behaviour is unchanged: the three splits in `npc-aura-enter-hooks.mjs` keep every existing test green with no edit; the production `runAuraEntry` export is not renamed (the new hook exists only on `module.api.testing`).
- `toCell` is `{ col, row }` in grid squares, the token's top-left footprint cell, converted with the scene grid size. `module.mjs` rules: one call-through line, no `game` or socket read at load. `scripts/dungeon-combat.mjs` is frozen (#2388). A flag clear on an unlinked token's synthetic actor must use the empty-form write, never `actor.unsetFlag` (none is added here). Foundry 14 only. Agents never bump `module.json`.
- Deployment impact: code only; the release job versions it; a Foundry reload picks it up. Architecture impact: new leaf `scripts/scratch-turn-handlers.mjs`; Task 5 refreshes `docs/architecture.md` prose and `GROUPS` (the Mermaid block and `docs/dungeon-combat-clusters.md` are generated, a PR never edits them).

## Live data shape

| Field read | Live shape | How checked | Fixture |
|---|---|---|---|
| `combat.previous` | v14 plain object `{ round, turn, combatantId, tokenId }` or null/undefined on the first turn | `runAuraOwnSaves` ~145, `clearMandibleFrenzyOnTurnEnd` ~208 read `combat.previous.combatantId` | an object, and `null` |
| `combat.combatant` | a getter returning the current Combatant; `combat.combatants` a Collection with `.get(id)` and iteration | `runSustainedTurnStart`, `applyErosionAuraTurnStart` read `combat.combatant` | a `Map`-backed fake with `get` and `contents` |
| combat methods | `getFlag`, `setFlag`, `update` are prototype methods that need the real `this` | `applyErosionAuraTurnStart` calls `combat.setFlag` | a spy asserting `this === realCombat` |
| token document | `x`, `y` are pixel numbers (top-left), `width`/`height` in squares, `parent` the scene; `scene.tokens` a Collection | `token-destination.mjs` `positionOf` | plain objects, plus a troop segment token |
| pending arrivals | `positionOf(token)` prefers a `noteArrival` entry whose axes differ from the document, so a stale entry would override the view's `x`/`y` | `token-destination.mjs` ~54 | a token with and without an entry |
| chat messages | `game.messages` Collection of `{ id, content, whisper }`; `whisper` an Array of user ids | `runCandidate` (`scratch-run-candidate.mjs`) | the same `messages()` dep |

## Review Focus

1. A start-phase call must never run a turn-end handler through a stale `lastCurrent`/`lastTurnCombatantId` fallback: the start half and end half are called directly, not through `runAuraEnterTurnEvents` (Task 1 test).
2. A handler that throws is reported in `ran` with its message and the next handler still runs; the call returns `ok: true` with the error visible (Task 2).
3. A combat holding one real player character refuses even when the named combatant is a scratch NPC (Task 2).
4. A token with a pending arrival record refuses instead of judging entry against the wrong cell (Task 3).
5. A troop segment's token id resolves to the troop's combatant and is judged for that segment only (Task 3).
6. A second call while one runs refuses, and the lock is released after a throw (Task 2).
7. A new turn-start handler added to `module.mjs`'s `updateCombat` handler without being listed or excluded fails the drift pin (Task 4).

---

## File Structure

- Create `scripts/scratch-turn-handlers.mjs`: guards, views, phase lists, `createScratchTurnApi`.
- Modify `scripts/npc-aura-enter-hooks.mjs`: export `runAuraEntryChecks`, `runAuraEnterStartHalf`, `runAuraEnterEndHalf`; production callers use them.
- Modify `scripts/scratch-run-candidate.mjs`: export `textLines`, `isWhisper`, `listOf`, `MAX_NOTES` use (no behaviour change).
- Modify `scripts/module.mjs`: spread `createScratchTurnApi({...})` into `extraApi` (~881).
- Tests: `tests/npc-aura-enter-hooks.test.mjs` (additions), `tests/scratch-turn-handlers.test.mjs`, `tests/scratch-turn-handlers-wiring.test.mjs`.
- Modify `docs/architecture.md` and `GROUPS` (Task 5).

---

### Task 1: Split the production tails (behaviour-preserving)

**Files:** Modify `scripts/npc-aura-enter-hooks.mjs`; Test `tests/npc-aura-enter-hooks.test.mjs`.

**Interfaces:**
- Produces: `export async function runAuraEntryChecks(combat, tokenDoc, before, core)` = the body of `checkAuraEntry` from `loadAuraEnterTable()` through `runAuraHealEnter(...)` (`makeAuraEnterDeps(combat, core)` built inside); `export async function runAuraEnterEndHalf(combat, previous, core, meta)` (`loadAuraEnterTable`, deps, `runAuraTurnEnd(combat, previous, deps, meta)`); `export async function runAuraEnterStartHalf(combat, current, core)` (`loadAuraEnterTable`, deps, `runAuraTurnStart`, `loadAuraHealTable`, `runAuraHealTurnStart`). Production `checkAuraEntry` calls `runAuraEntryChecks` right after `noteArrival(...)`; `runAuraEnterTurnEvents` calls the end half, then the start half, in the same order as today, keeping its `lastCurrent` bookkeeping, `isActiveGmClient` guard and try/catch.

- [ ] **Step 1: Write the failing tests** in `tests/npc-aura-enter-hooks.test.mjs`: (a) `runAuraEntryChecks` calls `runAuraEntry` then `runAuraHealEnter` once each with `(combat, tokenDoc, before, deps)`; (b) `checkAuraEntry` still calls them with the same arguments as before (the existing assertions stay as written); (c) `runAuraEnterStartHalf` calls `runAuraTurnStart` then `runAuraHealTurnStart` for `current` and never `runAuraTurnEnd`; (d) `runAuraEnterEndHalf` calls only `runAuraTurnEnd` with the `{ round, turn }` meta; (e) `runAuraEnterTurnEvents` still runs end, start, heal-start in that order (spy order).
- [ ] **Step 2: Run** `npx vitest run tests/npc-aura-enter-hooks.test.mjs`. Expected: FAIL (exports missing).
- [ ] **Step 3: Implement** the three exports by moving the code; no logic change.
- [ ] **Step 4: Run** `tests/npc-aura-enter-hooks.test.mjs tests/npc-aura-enter-entry.test.mjs tests/npc-aura-enter-held.test.mjs tests/npc-aura-enter-arrival.test.mjs tests/npc-aura-enter-wiring.test.mjs tests/troop-aura-enter-per-segment.test.mjs`. Expected: PASS with no existing test edited.
- [ ] **Step 5: Commit** `refactor(#4417): split the aura-enter entry and turn halves`.

### Task 2: The leaf: guards, views, phase lists and `runTurnHandlers`

**Files:** Create `scripts/scratch-turn-handlers.mjs`; Modify `scripts/scratch-run-candidate.mjs` (export `textLines`, `isWhisper`, `listOf`); Test `tests/scratch-turn-handlers.test.mjs`.

**Interfaces:**
- Consumes: `assertScratchHeldCombat`, `isScratchPlayerActor` (`scratch-hazard-turn.mjs`); the helpers above; Task 1's halves through `deps`.
- Produces: `export const START_HANDLERS = ["detonateDuePendingBlasts", "applyErosionAuraTurnStart", "runAuraEnterStartHalf", "applyOverwhelmTurnStart", "runSustainedTurnStart"]`, `export const END_HANDLERS = ["runAuraOwnSaves", "runAuraEnterEndHalf", "clearMandibleFrenzyOnTurnEnd"]`, `export const EXCLUDED_HANDLERS` (every other turn-change call of `module.mjs`'s handler, listed in the Global Constraints); `export function combatView(combat, { current, previous, round, turn })` (a Proxy over the real combat: methods and getters bound to the real combat, only `combatant`, `previous`, `round`, `turn` overridden); `export function createScratchTurnApi(deps = {})` returning `{ runTurnHandlers(combatId, { combatantId, phase }), runAuraEntry(combatId, { tokenId, toCell }) }`. `deps`: `isGm`, `getCombat`, `messages`, `partyMemberIds`, `handlers` (an object keyed by the names above, each `(view, ctx) => Promise`), `entry` (`{ run: runAuraEntryChecks, core, positionOf, combatantForTokenId }`). `runTurnHandlers` returns `{ ok, phase, combatant: { id, name }, ran: [{ name, error: string|null }], messages, notes, round, turn }`; `start` passes a view with `current = combatant`, `previous = null`; `end` passes `previous = { combatantId, round, turn, tokenId }` and `current` unchanged, and `changes = { turn: <combat.turn> }` as the second argument of the `(combat, changes)` handlers.

- [ ] **Step 1: Write the failing tests** (live-shaped fakes: a `Map`-backed combatants collection, a `combat.previous` object and a `null` one, `messages()` with `whisper` arrays): (a) one test per refusal, each asserting no handler was called: not GM, unknown combat, non-`zz` scene, no `holdAi`, unknown combatant, bad phase, a real player character present (also when the named combatant is a scratch NPC), a Party member, a player-owned actor; a `zz` clone passing `isScratchPlayerActor` is allowed; (b) `start` calls exactly START_HANDLERS in order with a view whose `combatant.id` is the named one, never an END handler; `end` calls exactly END_HANDLERS with `view.previous.combatantId` the named one; (c) the combat's `turn` and `round` and `update` calls are untouched (spy on `combat.update`); (d) a view method call (`setFlag`) runs with `this === realCombat`; (e) a handler that throws is reported `{ name, error }` and the next still runs, `ok: true`; (f) the lock: a second call during an unresolved handler refuses, and a call after a throw succeeds; (g) `messages` lists only ids created during the call and `notes` the whisper lines capped at `MAX_NOTES`; (h) the start of a first turn (`combat.previous` null) works.
- [ ] **Step 2: Run** `npx vitest run tests/scratch-turn-handlers.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the leaf, copying the refusal and message-capture conventions of `createRunCandidateApi`.
- [ ] **Step 4: Run** the new test and `tests/scratch-run-candidate.test.mjs tests/scratch-hazard-turn.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4417): scratch runTurnHandlers`.

### Task 3: `runAuraEntry(combatId, { tokenId, toCell })`

**Files:** Modify `scripts/scratch-turn-handlers.mjs`; Test `tests/scratch-turn-handlers.test.mjs`.

**Interfaces:**
- Produces: `export function tokenView(tokenDoc, { x, y })` (a Proxy: `x`, `y` overridden, everything else read through and bound to the real document); `runAuraEntry` runs the same guards, resolves the token on `combat.scene.tokens`, resolves the combatant with `deps.entry.combatantForTokenId(combat, tokenId)` (a troop segment's token id reaches the troop's combatant), reads `before` as `{ x: tokenDoc.x, y: tokenDoc.y }`, refuses when `positionOf(tokenDoc)` differs from that (a pending arrival record), then calls `deps.entry.run(combat, tokenView(tokenDoc, cellToPixels(toCell, scene.grid.size)), before, deps.entry.core)`. It returns `{ ok, tokenId, toCell, messages, notes, round, turn }`. The token document is never written and `noteArrival` is never called.

- [ ] **Step 1: Write the failing tests**: (a) each refusal (not GM, unknown token, token not on this combat, `toCell` not finite, outside the scene, a pending arrival record) calls nothing; (b) `entry.run` receives the view with `x = col * size`, `y = row * size`, `before` the token's own position, and the token document's `update` is never called; (c) a troop segment id resolves to the troop's combatant and `run` is called once for that segment's token; (d) the result carries `messages`/`notes` as in `runTurnHandlers`; (e) the shared lock refuses a second concurrent call of either hook.
- [ ] **Step 2: Run** `npx vitest run tests/scratch-turn-handlers.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `tokenView`, `cellToPixels` and the hook body.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4417): scratch runAuraEntry`.

### Task 4: Wire `module.mjs` and pin drift

**Files:** Modify `scripts/module.mjs` (~881); Test `tests/scratch-turn-handlers-wiring.test.mjs`.

**Interfaces:** Consumes the handler functions already imported in `module.mjs` and `AURA_ENTER_CORE`; produces one added spread `...createScratchTurnApi({ handlers: {...}, entry: {...}, partyMemberIds: ... })` in `extraApi`, with the handler table written beside the existing deps (a short block, not inside the `extraApi` line). No `game` or socket read at load; registration through the existing `createScratchDungeonApi` call.

- [ ] **Step 1: Write the failing tests**: (a) a source scan: `module.mjs` contains `createScratchTurnApi(` once, inside the `extraApi` spread; (b) drift pin: parse `module.mjs`'s first `Hooks.on("updateCombat"` handler body, collect every `await <name>(combat` / `<name>(combat` call, and fail for any name in none of `START_HANDLERS`, `END_HANDLERS`, `EXCLUDED_HANDLERS` (the message names the handler and #4417); the reverse check fails when a listed name is not called in that handler (`runAuraEnterStartHalf`/`runAuraEnterEndHalf` map to `runAuraEnterTurnEvents`); (c) every START/END name has an entry in the handler table `module.mjs` passes (scan the table's keys); (d) the module-load test still passes.
- [ ] **Step 2: Run** `npx vitest run tests/scratch-turn-handlers-wiring.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the wiring.
- [ ] **Step 4: Run** the wiring test, `tests/scratch-turn-handlers.test.mjs`, the module-load test and the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4417): wire the scratch turn hooks`.

### Task 5: Architecture docs

**Files:** Modify `docs/architecture.md`, the `GROUPS` list.

- [ ] **Step 1: Run** the `update-architecture-docs` skill: add `scratch-turn-handlers.mjs` beside `scratch-run-candidate.mjs` (imports only `scratch-hazard-turn.mjs` and `scratch-run-candidate.mjs`; every production function injected from `module.mjs`), and note the three new exports of `npc-aura-enter-hooks.mjs`. Do not edit the Mermaid block or `docs/dungeon-combat-clusters.md`.
- [ ] **Step 2: Run** the architecture-doc tests the skill names. Expected: PASS.
- [ ] **Step 3: Commit** `docs(#4417): scratch turn handlers in the architecture`.

## Gate

- Targeted tests: the files above, the aura-enter tests of Task 1, the module-load test and the ~31 whole-`scripts/` scan guards.
- Live check by the ops-verifier on a held `zz` scratch combat (`noRewards`, `holdAi`): `runAuraEntry` for the Maelstrom entry, `runTurnHandlers` start and end for the #4393 steps (cone blast round, aura start and end saves, hold, Erosion aura on a troop); the turn and round and token positions are unchanged afterwards. Live world writes only under the zz scratch scope.
- Deployment impact: code only. Architecture impact: Task 5.

## Self-review

- Spec coverage: guards (Tasks 2-3), `runTurnHandlers` lists and result (Task 2), `runAuraEntry` and the shared tail (Tasks 1, 3), the drift pin and wiring (Task 4), refusals and no-write tests (Tasks 2-3), docs (Task 5).
- Departures from the spec, for the specifier: (1) the spec splits only `checkAuraEntry`'s tail; the plan also splits `runAuraEnterTurnEvents` into a start half and an end half, because it falls back to `lastCurrent` when `combat.previous` is null, so a start-phase call through it could run a stale combatant's turn end. (2) Production functions are injected through `deps` instead of imported, so the leaf stays out of the combat cores. (3) `runAuraEntry` refuses a token with a pending arrival record (`positionOf` would override the view's cell). (4) `detonateDuePendingBlasts` runs against the real combat and can kill creatures; it still does not call `maybeResolveCombat`, so the combat is not deleted, but the verifier should expect the damage.
- Types: `ran` is `[{ name, error }]` everywhere; the handler table keys equal START_HANDLERS and END_HANDLERS names.
- Proportion: signatures, assertions and the three splits; no handler bodies.
