# Burst Cover on an AI Target's Save Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Depends on:** #4268's code for Task 3 only (`applyAiSpellDamage` and the `aiSaveOutcomes` record in `scripts/reaction-intercept.mjs`; plan `docs/superpowers/plans/2026-12-29-ai-target-spell-damage-apply.md`). #4259's code (`rollAiSpellSaves`, `areaFor`, `aiSaveCards`) is on `main`. The ticket carries `blocked` until #4268's code is merged; Tasks 1-2 touch nothing of it.

**Goal:** A player's burst spell gives an AI-controlled target's save the cover an AI caster's burst gives: the save waits for the cast card's placed Region (up to 30 s), then rolls with cover from the burst's centre; with no Region it rolls without cover and whispers the GM.

**Architecture:** Pure helpers in `scripts/spell-save-auto.mjs` (find the card's Region, read the burst centre cell, a waiter with injected collaborators); `rollAiSpellSaves` (`reaction-intercept.mjs`) awaits the waiter before building the `area` for a burst and registers each card's save run in a per-card map so #4268's damage handler can await it. Cones, lines and emanations are unchanged.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-burst-cover-ai-target-save-design.md` (#4297, PR #4300).

## Global Constraints

- Rule (Effect: Cover, pf2e pack): standard cover gives +2 circumstance to Reflex saves against area effects, greater +4, lesser cover only +1 to AC. `withSaveCover` (`combat-base-reactions.mjs` ~1291) already computes and applies it from `{ origin: {gx, gy}, shape }`; this plan only supplies the burst's origin cell. Whether lesser cover gives a Reflex bonus stays whatever `withSaveCover`/`coverBetween({ forRoll: "save" })` does today (Task 1 reads and records it; no change here).
- Timeout `AI_SAVE_REGION_WAIT_MS = 30000` (the specifier's call). On timeout: roll without cover (`area` undefined, as today) and ONE GM-only whisper "no area was placed; the save was rolled without cover" (names the spell), never a player-visible message. A GM-less run must not hang: the wait is a timer plus a hook listener, both cleaned up on resolve.
- Only `areaShape === "burst"` waits. Cone, line and emanation keep `areaFor` from the caster's cell; a spell with no area shape does not wait. A stamp without `areaShape` is unchanged.
- The Region is tied to the card by `flags.pf2e.messageId` = the cast card's id (to be confirmed live in Task 1); a Region with another card id is ignored. An existing Region is found without waiting (Regions on `message.... scene`; `game.scenes.get(combat.scene.id).regions`).
- One roll per card is unchanged: the in-memory `aiSaveCards` set and the persisted `aiSavesRolled` flag are still written/checked exactly where #4259 puts them; the wait happens AFTER the flag is written (so a second client or a reload never starts a second wait-and-roll) and BEFORE the rolls.
- The wait is per card and non-blocking for other cards: each card's run is its own promise, kept in a module map `aiSaveRuns: Map<messageId, Promise>` (deleted when it settles). #4268's damage handler awaits `aiSaveRuns.get(castCardId)` (up to the same timeout plus a margin) when the player's damage card arrives before the saves finish.
- Never throws out of the hook: failures log `#4297`. `scripts/dungeon-combat.mjs` is not edited (#2388); source-pin tests that read `reaction-intercept.mjs` run after edits. Foundry 14 only; agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Burst Region | `RegionDocument`: `flags.pf2e.messageId` (the cast card id), `flags.pf2e.areaShape` ("burst"), `shapes: [{ type: "circle", x, y, radius }]` in scene pixels (pf2e `shapeDataFromEffectArea`) | Task 1 (live read) and the #4268 plan's Region row |
| Creation | created on the placing player's client after placement; `createRegion(region, options, userId)` fires on every client, the handler runs only on the active GM client | `guardian-defenses.mjs` `onRegionCreated` precedent |
| Scene regions | `scene.regions` a Collection (`.contents`/`.find`); `combat.scene` is the live scene | read |
| Stamp | `{ combatId, casterId, round, targetIds, dc, save, basic, areaShape }` (`buildSpellSaveStamp`) | `spell-save-auto.mjs` |
| Cell | `{ gx: Math.round(x / grid.size - 0), gy }` from the circle centre; a burst centre sits on a grid intersection, so Task 1 confirms rounding vs flooring against the AI-caster path (`areaFor`/`tokenCell` use `Math.round(x / size)`) | Task 1 |

Fixtures use the live Region shape alongside a minimal compendium-shaped one (no `flags.pf2e`, which must be ignored).

## Review Focus

- The Region arrives after 10 s: the save rolls once, with cover (Task 2).
- The Region already exists when the card arrives: the roll is immediate, no listener left behind (Task 2).
- No Region for 30 s: one roll without cover, one GM whisper, listener and timer removed (Task 2).
- A Region for a different card, or a non-burst shape, is ignored (Task 2).
- Two cards in flight at once: each waits for its own Region, no cross-talk (Task 2).
- The damage card arrives first: #4268's handler waits for that card's run, then applies (Task 3).

## File Structure

- Modify `scripts/spell-save-auto.mjs`: `AI_SAVE_REGION_WAIT_MS`, `regionForCard`, `burstOriginCell`, `waitForRegion`.
- Modify `scripts/reaction-intercept.mjs`: `rollAiSpellSaves` waits for a burst's Region; the `aiSaveRuns` map and an export `pendingAiSaves(messageId)`; one `createRegion` listener feeding the waiter.
- Modify `scripts/reaction-intercept.mjs` (Task 3, `applyAiSpellDamage`).
- Tests: `tests/spell-save-auto.test.mjs` (extend), `tests/ai-spell-save-burst-cover.test.mjs`.

### Task 1: Live read (ops-verifier, scratch scope; read-only)

- [ ] **Step 1:** In a scratch combat with a player-driven caster and an AI target, cast a burst spell with a Reflex save (Fireball class) through the placement flow; read (no write beyond the cast the verifier is already running): the Region's `flags.pf2e.messageId` equals the cast card's id; `shapes[0]` is `{ type: "circle", x, y, radius }`; whether `x, y` fall on a grid intersection (record rounding vs flooring for the cell, comparing with the cell the AI-caster path uses); how long after the card the Region appears; and whether the `createRegion` hook runs on the GM client. Record the result as a comment on #4297.
- [ ] **Step 2:** Read `coverBetween({ forRoll: "save" })` and record whether lesser cover gives a Reflex bonus (no change; the answer is for the ticket).

### Task 2: The wait, the cover and the timeout

**Files:**
- Modify: `scripts/spell-save-auto.mjs`, `scripts/reaction-intercept.mjs`
- Test: `tests/spell-save-auto.test.mjs`, `tests/ai-spell-save-burst-cover.test.mjs`

**Interfaces:**
- Produces (`spell-save-auto.mjs`, imports nothing): `AI_SAVE_REGION_WAIT_MS = 30000`; `regionForCard(regions, messageId): Region | null` (first with `flags.pf2e.messageId === messageId`); `burstOriginCell(region, gridSize): { gx, gy } | null` (circle shape only; null otherwise; rounding per Task 1); `waitForRegion({ find: () => Region|null, subscribe: (cb) => unsubscribe, timeoutMs, setTimer, clearTimer }): Promise<Region | null>` (resolves at once when `find` has one; else on the first subscribed Region `find` then returns; else null at the timeout; always unsubscribes and clears the timer).
- Produces (`reaction-intercept.mjs`): `pendingAiSaves(messageId): Promise | null` and the `aiSaveRuns` map.

- [ ] **Step 1: Write the failing tests:** in `spell-save-auto.test.mjs`: `regionForCard` picks the matching card id and ignores others and Regions with no `flags.pf2e`; `burstOriginCell` returns the cell for a live circle, null for a non-circle or a missing shape; `waitForRegion` with a fake timer: existing Region resolves at once with no subscribe left; a Region arriving through `subscribe` resolves it and unsubscribes; the timeout resolves null and unsubscribes; a subscribed Region for another card does not resolve it. In `ai-spell-save-burst-cover.test.mjs` (the #4259 test's fixtures plus a fake Region collection and hook): a burst card: the save is not rolled before the Region exists; after `createRegion` the roll's `area` is `{ origin: <cell>, shape: "burst" }` and `withSaveCover` is reached (spy); an existing Region: immediate; timeout (fake timers 30 s): one roll with `area` undefined and one GM whisper with the exact text; a cone card is unchanged (no wait, `areaFor`'s caster cell); `aiSavesRolled` is written before the wait; the same card twice rolls once; two cards wait for their own Regions; `pendingAiSaves(id)` is a promise while waiting and null after it settles; a throw in the roll logs `#4297` and does not reject.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/spell-save-auto.test.mjs tests/ai-spell-save-burst-cover.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers; in `rollAiSpellSaves` replace `const area = areaFor(...)` by: for `stamp.areaShape === "burst"`, `await waitForRegion({ find: () => regionForCard(scene regions, message.id), subscribe: (cb) => { Hooks.on("createRegion", h); return () => Hooks.off("createRegion", h); }, timeoutMs: AI_SAVE_REGION_WAIT_MS })`, then `area = origin ? { origin, shape: "burst" } : undefined`, whispering the GM (escaped spell name) on null; register the whole run in `aiSaveRuns` and delete it in `finally`. The hook handler runs only because `rollAiSpellSaves` already returned unless `isActiveGmClient()`.
- [ ] **Step 4: Run** the two test files, `tests/ai-spell-save*.test.mjs` (from #4259), `tests/reaction-intercept*.test.mjs`, `tests/module-load-safety.test.mjs`, the source-pin tests that read `reaction-intercept.mjs` (`grep -ln "readFileSync" tests/*.test.mjs` naming it) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4297): a burst save waits for the placed Region and rolls with cover`.

### Task 3: The damage handler waits for the saves (after #4268's code is on main)

**Files:**
- Modify: `scripts/reaction-intercept.mjs` (`applyAiSpellDamage`)
- Test: `tests/ai-spell-damage-apply.test.mjs` (extend #4268's)

- [ ] **Step 1: Write the failing tests:** when the linked cast card has a pending run (`pendingAiSaves(castId)` non-null) the handler awaits it (bounded by `AI_SAVE_REGION_WAIT_MS + 5000`) and then applies the damage using the recorded outcomes; with no pending run it behaves as #4268 built it; a pending run that never settles releases the handler at the bound with no damage applied and the existing GM note for an unrecorded outcome; the damage is applied once.
- [ ] **Step 2: Run to verify failure,** same `flock` command on the test file. Expected: FAIL.
- [ ] **Step 3: Implement** the await at the top of `applyAiSpellDamage`, after the link is found and before the outcomes are read, with `Promise.race` against a bounded timer that is cleared on settle.
- [ ] **Step 4: Run** the damage test, Task 2's tests, the source-pin tests and the scan guards, same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4297): the AI spell damage handler waits for a card's pending saves`.

## Gate

- All the test files above pass; the module-load test, source-pin tests and scan guards pass.
- **Architecture impact:** none expected (one leaf gains pure helpers; no new import edge). If a new edge appears, run `update-architecture-docs`.
- **Deployment impact:** `scripts/` changes, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4297, stays open").
- **Live check (ops-verifier, scratch scope; the cast and damage clicks are the verifier's own, with owner confirmation):** a player's Fireball-class burst at an AI creature standing in cover from the burst's centre: the save does not roll until the burst is placed, then rolls with the cover bonus (the roll's breakdown shows it); with no placement the save rolls after 30 s without cover and the GM whisper appears; the player's Damage click before placement waits and applies once afterwards.

## Self-review

- **Spec coverage:** wait for the card's Region, existing first then `createRegion` (Task 2); roll with cover from the centre (Task 2); 30 s timeout, no-cover roll and GM whisper (Task 2); per-card non-blocking wait with the once-per-card mark kept (Constraints, Task 2); the damage handler waits for pending saves (Task 3); cones, lines and emanations unchanged (Task 2 test); live Region shape (Task 1, fixtures); RAW read and lesser-cover question recorded (Task 1 Step 2).
- **Decisions beyond the spec:** only `burst` waits (cylinder/others unchanged); the Region is matched by `flags.pf2e.messageId` as the spec says (Task 1 confirms live; if it differs the worker stops and tells the dispatcher); the bound on the damage handler is the wait plus 5 s; Task 3 sits behind #4268's code.
- **Type consistency:** `AI_SAVE_REGION_WAIT_MS`, `regionForCard`, `burstOriginCell`, `waitForRegion`, `aiSaveRuns`, `pendingAiSaves` named the same throughout.
- **Proportion:** three tasks (live read, wait and cover, damage handler wait).
