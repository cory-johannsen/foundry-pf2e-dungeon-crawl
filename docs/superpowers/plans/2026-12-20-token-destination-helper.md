# Token Destination Helper Rollout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hooks that judge positions at `updateToken` read where a token WILL be (the v14 payload destination), not the stale document position; Troop Defence and Wall of Fire first, every other suspected site only after the ops-verifier reproduces the stale position live.

**Architecture:** The shared module `scripts/token-destination.mjs` already exists in open PR #3177 (#2586, branch `worker-3/2586-movement-end`): `movementDestination(changes)`, `recordArrival(tokenId, dest)`, `forgetArrival(tokenId)`, `withArrivals(tokens, given)`, `clearArrivals()`, `finiteAxes`, `POSITION_AXES`; it imports nothing. This plan adds the two facade functions the spec names, then migrates sites one task per confirmed row.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-token-destination-helper-design.md` (#3178)

**Depends on:** PR #3177 merged. Re-read `scripts/token-destination.mjs` first: the spec's names (`noteArrival`, `positionOf`) differ from #3177's (`recordArrival`, `withArrivals`); this plan keeps #3177's names and adds the facade, it does not rename.

## Global Constraints

- Facade added to `scripts/token-destination.mjs` (still importing nothing): `noteArrival(tokenDoc, changes): void` = `recordArrival(tokenDoc.id, movementDestination(changes))`, idempotent (a second call with the same payload changes nothing; a payload with no readable destination leaves an existing entry alone); `positionOf(tokenDoc): { x, y, width, height }` = `withArrivals([tokenDoc])[0]` reduced to those four axes (a token with no pending entry returns its document values). The entry drops once the document has caught up, as `withArrivals` already does.
- No hook-ordering dependence: each migrated handler calls `noteArrival` itself as its first step, then reads through `positionOf`/`withArrivals`.
- **The gate (ticket and spec):** a site is migrated only after the ops-verifier reproduces the stale position live in the zz scratch scope (`noRewards`, `holdAi` set; workers never write to the live world). Troop Defence and Wall of Fire are confirmed by source reading and migrate first, each with a red test; every other row is a separate task that starts only when its row below says "confirmed" with the ops-verifier's evidence on #3178. A row that does not reproduce stays untouched and is recorded as such.
- Site table (status column is kept in the plan file's checkboxes and on #3178):
  - Troop Defence (`scripts/troop-defence.mjs` adjacency removal ~34, hooks in `scripts/troop-defence-hooks.mjs`, #2270): source-confirmed. Task 2.
  - Wall of Fire (`scripts/wall-of-fire-execute.mjs` `updateToken` ~303: `to` at ~261 and `lastSeen` at ~309 read `tokenDoc.x/y`): source-confirmed. Task 3.
  - Unconfirmed: `trap-combat` ~605-619, `hazard-reaction-runtime` ~337-350, `blindheim-light` ~375-392, `npc-aura-enter` ~276-330, `submerged-regions` ~150, `cover-indicator` (UI badge: migrate only if the live check shows a visibly wrong badge), `bond-lifecycle` ~337-352; unclear: `flanking-indicator`, `dungeon-follow` (two sites), `guardian-defenses`. Task 4 is the template for each.
- New logic stays out of `scripts/dungeon-combat.mjs` (#2388). Left out: changing v14 animation behaviour, a global lint for `tokenDoc.x` reads, any row that does not reproduce.
- Deployment impact: `scripts/` changes, a world reload after each merge. Run `update-architecture-docs` in each PR that adds an import of `token-destination.mjs`. No `module.json` edits; targeted tests only.

## Live data shape (per field)

| Field | Live shape | Plain shape | How checked |
|---|---|---|---|
| `updateToken` payload | v14: `{ x, _movementHistory: [..., { x, y, action, movementId }], _id }` and/or `_movement`; the document still holds the old position | `{ x, y }` | #3177's own live evidence (#2586); each row's live check |
| token document | `x`, `y`, `width`, `height` numbers, stale until the animation lands | same | ops-verifier per row |

Every test gives the stale-document shape (document at the old position, `changes` carrying the destination) next to the plain `{x, y}` payload.

## Review Focus

- A stale document with the destination only in `changes`/`_movementHistory` is judged at the destination. Tasks 1-3.
- A plain `{x, y}` update behaves as before. Tasks 1-3.
- A move that never lands, then a newer payload: the newer wins; a deleted token's entry is forgotten. Task 1.
- Wall of Fire stores the destination in `lastSeen`, so the next crossing starts from where the token really was. Task 3.
- No unconfirmed row changes. Task 4.

---

### Task 1: The facade

**Files:** Modify `scripts/token-destination.mjs`; Test `tests/token-destination.test.mjs` (extend #3177's).

**Interfaces:** Produces `noteArrival(tokenDoc, changes)`, `positionOf(tokenDoc)` as above.

- [x] **Step 1: Write the failing tests:** `noteArrival` then `positionOf` on a stale document returns the payload's `x/y` with the document's width/height; `_movementHistory`-only and `_movement`-only payloads; plain `{x, y}`; no entry returns document values; a caught-up document drops the entry; a payload with no destination keeps the earlier entry; calling twice is idempotent; `forgetArrival` clears.
- [x] **Step 2:** `npx vitest run tests/token-destination.test.mjs`, FAIL. **Step 3:** implement. **Step 4:** PASS. **Commit** `feat(#3178): noteArrival and positionOf over the shared destination map`.

### Task 2: Troop Defence

**Files:** Modify `scripts/troop-defence-hooks.mjs` (call `noteArrival` first in its `updateToken` handler, hand the removal check positions through `positionOf`/`withArrivals`), `scripts/troop-defence.mjs` only if its `isAdjacent` caller needs the position injected (read both files first; keep `troop-defence.mjs` pure by passing positions in, not importing); Test `tests/troop-defence-deafened.test.mjs` neighbours (`ls tests | grep -i troop`) plus a new `tests/troop-defence-destination.test.mjs`.

- [x] **Step 1: Write the red test:** two adjacent tokens with the effect; the mover's `updateToken` payload carries a destination three squares away while the document still holds the old position: the effect is removed (today it is not); the plain `{x, y}` move behaves as before; a move that stays adjacent keeps it.
- [x] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run, PASS. Commit** `fix(#3178): Troop Defence checks adjacency at the move's destination`.

### Task 3: Wall of Fire

**Files:** Modify `scripts/wall-of-fire-execute.mjs` (~261 `to` from `positionOf`; ~309 `lastSeen` stores the `positionOf` x/y; call `noteArrival` at the top of the `updateToken` handler); Test `tests/wall-of-fire-execute.test.mjs` (add cases).

- [x] **Step 1: Write the red tests:** a move whose payload destination crosses the wall while the document holds the pre-move position triggers the crossing (today `from == to`, nothing triggers); `lastSeen` holds the destination, so a second move starts from it; the plain `{x, y}` path is unchanged; `options.teleport` still skips as before.
- [x] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run, PASS. Commit** `fix(#3178): Wall of Fire judges the crossing at the move's destination`.

### Task 4 (template, one per confirmed row; do not start before the row is confirmed)

- [ ] **Step 1:** The ops-verifier reproduces the stale position for the row in the zz scope and comments the evidence on #3178 (the worker asks the dispatcher to route it; workers do no live writes). **Step 2:** red test with the stale shape, then `noteArrival` first and `positionOf` for every position read of that handler; **Step 3:** run the row's tests, PASS; **Commit** `fix(#3178): <site> reads the move's destination`. A row that does not reproduce gets a one-line comment on #3178 and no code.

### Task 5: Gate

- [ ] **Step 1:** Per PR: run `update-architecture-docs`; run every touched test file plus the ~31 whole-`scripts/` scan guards, `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs` through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`; green.
- [ ] **Step 2:** PR "Refs #3178, stays open" (no closing keyword), automerge with explicit `--subject/--body`. #3178 stays open (`verification` or back to `planned`) until every row is migrated or recorded as not reproducing; the ops-verifier confirms Troop Defence and Wall of Fire live after their reload.

## Self-review

Spec design 1 Task 1; 2 Global Constraints and Tasks 2-3; 3 gate and Task 4; 4 Task 3; 5 Task 4 (UI-only); testing paragraph Tasks 1-3; architecture Task 5.
