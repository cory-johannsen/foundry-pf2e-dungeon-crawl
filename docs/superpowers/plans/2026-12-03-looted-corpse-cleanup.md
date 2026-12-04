# Looted Corpse Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove an emptied loot-corpse token and its loot actor automatically, unless a living scene creature could still use that corpse through a corpse ability.

**Architecture:** A new pure module `scripts/corpse-cleanup.mjs` holds the emptiness, eligibility and usability checks over token/actor snapshots (like `scripts/corpses.mjs`). A thin runtime half in the same file schedules a delayed re-check (keyed by token id), deletes the token then the loot actor, and exposes a scene sweep. `scripts/module.mjs` registers the item/actor hooks; `advanceToRoom` callers in `scripts/dungeon-scene.mjs` and the run-end paths call the sweep ahead of `sweepLooseNpcActors`, which stays as the safety net.

**Tech Stack:** Node ESM, vitest, Foundry v14 hooks.

**Spec:** `docs/superpowers/specs/2026-12-03-looted-corpse-cleanup-design.md`

## Global Constraints

- Delay constant: `CORPSE_CLEANUP_DELAY_MS = 5000` (one constant).
- Emptiness: no item whose `type` is in `LOOTABLE_ITEM_TYPES` (`scripts/treasure.mjs`) and every value of `actor.inventory.coins` zero, the same reads `scripts/dungeon-combat.mjs` uses in the loot conversion (~line 1447-1450).
- Never removed: a token holding any item or coin; any token without a defeated-hostile corpse record (`readCorpseRecord(token)`, so chest/treasure props such as #611's `room-feature-tokens` are untouched); records with `record.pc` true (#1065 party corpses).
- Usable (kept): some living, non-party, non-defeated token on the scene has a corpse ability whose age window covers the corpse's age (`now - record.diedAtWorldTime <= maxAgeSeconds`, `now = game.time.worldTime`, read fresh) and has not already consumed that corpse (`isConsumedBy(record, eaterUuid, slug)`, eater uuid `token.uuid ?? actor.uuid`, as `eligibleCorpsesFor` / `eligibleBrainCorpses` at `dungeon-combat.mjs` ~7290-7330 do). A consumed corpse is not usable by that ability. With no such creature, removable.
- Age windows come from the real parsers: `parseSelfAbility(item)` -> `descriptor.corpse?.maxAgeSeconds` (+ `oncePerCorpse`) or `descriptor.family === "corpseCollect"` -> `descriptor.params.maxAgeSeconds`; corpse-targeting abilities (`recognizeCorpseTargeting` in `scripts/npc-corpse-targeting-parse.mjs`, `windowSeconds`) via the same helper call the vocabulary builder uses (find it where `eligibleCorpsesFor`'s siblings at ~7556 and ~7629 build their descriptors). Do not hardcode 60 / 3600 / 86400. Distance is ignored: any living creature on the scene counts (spec: "a living creature on the scene").
- Only the active GM acts (`game.users?.activeGM?.isSelf`); hooks fire on every client, so the GM-less relay needs no extra socket.
- A failed deletion logs (`console.error`) and never throws into a hook; a token whose actor is gone is skipped. Pending timers cancel on combat or scene change.
- Patch bump `module.json` above the highest on `origin/main`. Architecture impact: this adds `scripts/corpse-cleanup.mjs` and import edges, so run the `update-architecture-docs` skill in the same PR. Deployment impact: none.

## Review Focus

- Loot added back during the 5 s delay cancels removal (Task 2 test).
- Several rapid item deletions schedule one removal (Task 2 test).
- A corpse older than every living creature's window is removed; a younger one with a capable creature present is kept; when that creature dies or leaves it becomes removable at the next sweep (Task 1 + 3 tests).
- A party corpse and a prop without a corpse record are never removed even when empty (Task 1 test).
- Deleting while a non-GM client fires the hook does nothing (Task 2 test).

---

### Task 1: Pure checks

**Files:**
- Create: `scripts/corpse-cleanup.mjs`
- Test: `tests/corpse-cleanup.test.mjs`

**Interfaces:**
- Consumes: `readCorpseRecord`, `isConsumedBy` (`scripts/corpses.mjs`); `LOOTABLE_ITEM_TYPES` (`scripts/treasure.mjs`); `parseSelfAbility` (`scripts/npc-self-parse.mjs`); the corpse-targeting recognizer.
- Produces:
  - `isLootEmpty(actor): boolean`
  - `corpseAbilitiesOf(actor): { slug: string, maxAgeSeconds: number, oncePerCorpse: boolean }[]` (`oncePerCorpse` true for abilities that record consumption; corpse-collect and targeting abilities per their descriptors)
  - `isCorpseUsable(token, livingTokens, now): boolean`
  - `isRemovableCorpse(token, livingTokens, now): boolean` = has a non-PC corpse record, `token.actor` exists, `isLootEmpty(token.actor)`, and not `isCorpseUsable`.

- [x] **Step 1: Write failing tests** (snapshots as plain objects with `getFlag`, as `tests/corpses.test.mjs` builds them): empty vs one item vs coins-only vs only a non-lootable `effect`/`melee` item; `corpseAbilitiesOf` returns the 60 s window for a Collect Brain item and the 3600 s window for a Consume Flesh item (use the real slice items from `tests/fixtures/npc-self-ability-slice.json`, as `tests/npc-self-parse-corpse.test.mjs` does); usable when a living creature's window covers the age, not usable at age window + 1, not usable when `isConsumedBy` for an `oncePerCorpse` ability, not usable with no capable creature; `isRemovableCorpse` false for a PC record, for a token with no record, for a non-empty actor, and for a missing actor.
- [x] **Step 2: Run** `npx vitest run tests/corpse-cleanup.test.mjs` — Expected: FAIL (module missing).
- [x] **Step 3: Implement** the four functions per the signatures above.
- [x] **Step 4: Run** the test file — Expected: PASS.
- [x] **Step 5: Commit** `git add scripts/corpse-cleanup.mjs tests/corpse-cleanup.test.mjs && git commit -m "#902: pure corpse cleanup checks"`

### Task 2: Delayed re-check and removal

**Files:**
- Modify: `scripts/corpse-cleanup.mjs`
- Test: `tests/corpse-cleanup.test.mjs`

**Interfaces:**
- Consumes: Task 1 exports.
- Produces:
  - `CORPSE_CLEANUP_DELAY_MS`
  - `scheduleCorpseRecheck(token, { delayMs = CORPSE_CLEANUP_DELAY_MS, now = () => game.time.worldTime, living = () => livingSceneTokens(token.parent) } = {}): void` — no-op unless active GM; one timer per `token.id` (a new call replaces the old one); on fire, re-evaluates `isRemovableCorpse` and calls `removeCorpse`.
  - `removeCorpse(token): Promise<boolean>` — deletes the token (`token.delete()`), then the loot actor (`Actor.deleteDocuments([actorId])`), logs and returns false on failure.
  - `cancelPendingCorpseRechecks(): void`
  - `livingSceneTokens(scene): token[]` — tokens with an actor, not in the party (`partyActorIds()`), whose combatant (if any) is not defeated.

- [x] **Step 1: Write failing tests** with vitest fake timers: an emptied corpse is removed after the delay (token deleted before actor); a partly emptied one is kept; loot re-added during the delay cancels it; three rapid `scheduleCorpseRecheck` calls delete once; a non-active-GM client schedules nothing; a throwing `token.delete` logs and does not throw; `cancelPendingCorpseRechecks` stops a pending removal.
- [x] **Step 2: Run** — Expected: FAIL.
- [x] **Step 3: Implement** with a module-level `Map<tokenId, timeoutId>`.
- [x] **Step 4: Run** — Expected: PASS.
- [x] **Step 5: Commit** `git commit -am "#902: delayed corpse re-check and removal"`

### Task 3: Hooks and sweeps

**Files:**
- Modify: `scripts/corpse-cleanup.mjs` (add `sweepEmptiedCorpses`), `scripts/module.mjs` (hooks near the existing `deleteItem`/`updateActor` hooks, ~line 1027 and 1335), `scripts/dungeon-scene.mjs` (calls)
- Test: `tests/corpse-cleanup.test.mjs`, existing `tests/dungeon-*` sweep tests must still pass

**Interfaces:**
- Produces: `sweepEmptiedCorpses(scene): Promise<number>` — removes every `isRemovableCorpse` token on `scene` (active GM only), returns the count; `handleCorpseLootChange(parentActor): void` — finds the scene token(s) whose `actor.id === parentActor.id` on the viewed scene and calls `scheduleCorpseRecheck`; ignores actors that are not `type === "loot"`.

- [x] **Step 1: Write failing tests**: `sweepEmptiedCorpses` removes an empty unusable corpse, keeps a usable one, keeps a non-empty one, never touches a PC corpse or a prop; `handleCorpseLootChange` schedules for a loot actor and ignores a character actor.
- [x] **Step 2: Run** — Expected: FAIL.
- [x] **Step 3: Implement** both functions; register `Hooks.on("deleteItem", (item) => handleCorpseLootChange(item.parent))`, `Hooks.on("updateItem", (item) => handleCorpseLootChange(item.parent))` (quantity decrement from a transfer) and `Hooks.on("updateActor", (actor, changes) => handleCorpseLootChange(actor))` only when `changes.system?.currency` or `changes.system?.details`-style coin change is present (check what a pf2e loot actor writes when coins are removed; gate on that path so unrelated actor updates schedule nothing); also `Hooks.on("combatEnd"/"canvasReady", cancelPendingCorpseRechecks)` per the existing hook names the module uses for combat or scene change. Call `sweepEmptiedCorpses(scene)` after a successful `advanceToRoom` in `dungeon-scene.mjs` (~lines 2566 and 2588) and at the head of `sweepCompletedDungeonScene` and `teardownDungeonRun`'s sweep, ahead of `sweepLooseNpcActors`; wrap each call in try/catch so it never blocks room advance or run end.
- [x] **Step 4: Run** `npx vitest run tests/corpse-cleanup.test.mjs` then `npm test` — Expected: PASS, including the existing run-end sweep tests.
- [x] **Step 5: Update docs and version.** Run the `update-architecture-docs` skill; bump `module.json` (patch).
- [ ] **Step 6: Commit** `git add -A scripts tests docs module.json && git commit -m "#902: clean up emptied loot corpses"`, open the PR, automerge with explicit `--subject/--body` (no closing keyword) and move #902 to `verification` because it needs a live loot-and-wait playtest.

## Self-review notes

Spec coverage: emptiness (T1), delayed re-check with cancel (T2), hooks + room-advance and run-end sweeps (T3), usability with per-ability windows and consumed corpses (T1), GM-only/GM-less (constraint + T2 test), error handling and timer keyed by token (T2), never-removed set (T1). Distance is deliberately ignored for usability, matching the spec's "living creature on the same scene".
