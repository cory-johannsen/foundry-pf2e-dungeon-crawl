# Hypnosis: Track the Naga's Movement by Event Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hypnosis compels its targets exactly when the naga actually moved, remembered as an event on the sustaining record, so "move then Sustain" and "step away and back" both compel.

**Architecture:** The compulsion record gains `sourceMoved: boolean` (false at use). A new pure `markSourceMoved(entry)`-style decision plus an active-GM `updateToken` handler sets it through `recordSustaining` the first time the source token's cell changes. `compulsionOf` binds on `entry.sourceMoved === true`; the position snapshot (`sourcePos`, `sustainSourceMoved`, the `sourcePos` dep in `sustainRefresh`) is deleted. The handler is a new function registered on the module's existing `updateToken` hook list in `scripts/module.mjs` (~line 1238-1247), so no new hook family.

**Tech Stack:** Node ESM, vitest, Foundry v14.

**Spec:** `docs/superpowers/specs/2026-12-04-hypnosis-source-move-design.md`

## Global Constraints

- Record field: `sourceMoved: boolean` on the sustaining entry, `false` when Hypnosis is used (`dungeon-combat.mjs` entry builder ~21643, replacing `sourcePos`). A record without the field (in-flight combat across an upgrade) is treated as `false`; no migration (records are cleared at combat end).
- `compulsionOf(combat, combatantId)` drops its `{ sourceMoved }` option: it binds a target when `entry.compulsion.onlyIfSourceMoved` is falsy or `entry.sourceMoved === true`. Call sites at `dungeon-combat.mjs` ~21786 and ~21848 stop passing it. `sustainSourceMoved` is deleted; `sustainRefresh` no longer reads or writes `sourcePos`; `sustainDepsFor` drops `sourcePos`.
- Handler: active GM client only (`game.users?.activeGM?.isSelf`); acts only when the updated token is the source token of some live combatant's record whose `compulsion.onlyIfSourceMoved` is true and `sourceMoved !== true`; writes once (`sourceMoved: true`) via `recordSustaining(actor, slug, { ...entry, sourceMoved: true })`; later moves write nothing; a token with no such record writes nothing (cheap early exit before any combat lookup work beyond `game.combat`).
- "A real move" = the token's grid cell changed (position change whose rounded cell differs from its previous cell). The module's own resnap / drift-correction writes (#87, `scripts/dungeon-follow.mjs` `resnapDriftedTokens`, which only snap sub-cell drift to the nearest cell) therefore never count; forced movement and the module's own AI Strides (full-cell moves) do count. Do NOT use `wasRecentlyWrittenByUs` for this (the module's real combat moves also mark it). Take the old cell from `preUpdateToken` (the document still holds the old `x`/`y`) or from a per-token last-known cell kept by the handler; the new cell from `changes.x/y` falling back to the document. Choose whichever is simplest; the contract above is what the tests pin.
- Never throws into the hook (log with the `${MODULE_ID} |` prefix). No change to fascination, the Sustain cap, `compelledCandidates`, `compulsionRangeEnds` or attack-end rules.
- Existing #1102 tests pass, with the snapshot-based ones (`tests/sustained-compulsion.test.mjs` lines using `sourceMoved: () => ...`) rewritten to the flag.
- Patch bump `module.json` above `origin/main`'s at merge time. Architecture impact: none expected (no new file; if the handler needs a new import edge between scripts files, run `update-architecture-docs` in the same PR). Deployment impact: none (`scripts/` only).

## Review Focus

- Move then Sustain: the Sustain no longer erases the move; targets compel at their next turn (Task 2 test).
- Step off and back before targets act: marked once by the first cell change, still compelled (Task 1 test).
- A sub-cell resnap/drift write, and a token update that changes only non-position data (e.g. elevation, name), never mark the record (Task 1 tests).
- A token move for a source with no Hypnosis record (or with a record whose compulsion is not `onlyIfSourceMoved`) writes nothing (Task 1 test).
- A non-active-GM client never writes (Task 1 test).

---

### Task 1: The move event handler

**Files:**
- Modify: `scripts/sustained-effects.mjs` (pure decision), `scripts/dungeon-combat.mjs` (handler `markSustainedSourceMoved`), `scripts/module.mjs` (register on `updateToken`, plus `preUpdateToken` if that approach is chosen)
- Test: `tests/sustained-source-moved.test.mjs` (new)

**Interfaces:**
- Produces in `sustained-effects.mjs`: `pendingMoveMarks(actor) -> string[]` — slugs of `readSustaining(actor)` entries whose `compulsion?.onlyIfSourceMoved === true` and `sourceMoved !== true`; and `cellChanged(from, to, gridSize) -> boolean` — true iff `Math.round(x/gridSize)` or `Math.round(y/gridSize)` differs between the two points (non-finite input -> false).
- Produces in `dungeon-combat.mjs`: `export async function markSustainedSourceMoved(tokenDoc, changes, deps = {}) -> Promise<number>` (count of records marked; never throws); `deps` seams: `isActiveGm`, `combat`, `previousPosition`.

- [x] **Step 1: Write failing tests**: a one-cell move of a source with a pending Hypnosis record writes `sourceMoved: true` exactly once and a second move writes nothing; step away then back (two updates) marks on the first; a sub-cell nudge that rounds to the same cell writes nothing; a non-position change (`changes` without `x`/`y`) writes nothing; a source with no record or with a non-`onlyIfSourceMoved` compulsion writes nothing; a non-active-GM writes nothing; a token that is not any combatant's source (a target token moving) writes nothing; a thrown `recordSustaining`/combat lookup is swallowed and returns 0; `pendingMoveMarks` and `cellChanged` unit cases (including non-finite).
- [x] **Step 2: Run** `npx vitest run tests/sustained-source-moved.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** the helpers, handler and hook registration per Global Constraints (look up the source combatant by `tokenId` on `game.combat`, read its actor's record, write through `recordSustaining`).
- [x] **Step 4: Run** the same command — Expected: PASS.
- [x] **Step 5: Commit** `git add scripts tests && git commit -m "#1626: mark a Hypnosis record when its source moves"`

### Task 2: Bind on the flag; remove the snapshot

**Files:**
- Modify: `scripts/sustained-effects.mjs` (`compulsionOf`, `sustainRefresh`, header comment at ~line 18), `scripts/dungeon-combat.mjs` (entry builder, `sustainDepsFor`, two `compulsionOf` call sites, delete `sustainSourceMoved`)
- Test: `tests/sustained-compulsion.test.mjs`, `tests/sustained-sustain.test.mjs`, `tests/dungeon-combat-sustained-save.test.mjs` (update), `tests/sustained-source-moved.test.mjs` (add the integration cases)

**Interfaces:**
- Consumes: the `sourceMoved` field (Task 1).
- Produces: `compulsionOf(combat, combatantId) -> {...} | null` (signature without the options argument).

- [x] **Step 1: Write/update failing tests**: `compulsionOf` returns null for an `onlyIfSourceMoved` record with `sourceMoved` false/absent and binds when true (replacing the `sourceMoved: () => ...` option tests); an entry built by the executor for Hypnosis has `sourceMoved: false` and no `sourcePos`; `sustainRefresh` output keeps `sourceMoved` unchanged and has no `sourcePos` (move then Sustain stays `true`); a non-`onlyIfSourceMoved` compulsion (Haunting Melody) still binds regardless of the flag; `withCompulsion` narrows a target's candidates once `sourceMoved` is true and does not before.
- [x] **Step 2: Run** `npx vitest run tests/sustained-compulsion.test.mjs tests/sustained-sustain.test.mjs tests/sustained-source-moved.test.mjs tests/dungeon-combat-sustained-save.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** the changes; update the header comment shape (`sourceMoved?: boolean` replaces `sourcePos?`).
- [x] **Step 4: Run** the same command, then `npx vitest run` — Expected: PASS.
- [x] **Step 5: Commit** `git add scripts tests module.json && git commit -m "#1626: compulsion binds on the sourceMoved flag"` (bump `module.json` in this commit after re-reading `origin/main`'s version).

### Planner decisions (spec was silent)

- "Real move" is defined as a grid-cell change, which separates the module's sub-cell resnap corrections from movement without depending on write provenance.
- The handler is a function on the existing `updateToken` hook list (no second hook family); `preUpdateToken` is allowed only to read the old cell.
- A record missing `sourceMoved` reads as not moved; no migration.
- The worker sends the ticket to `verification` after merge: a live check needs a Lunar Naga using Hypnosis, then moving (and a move followed by Sustain).
