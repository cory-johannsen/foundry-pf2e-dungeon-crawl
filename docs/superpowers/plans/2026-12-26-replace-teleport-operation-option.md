# Replace the Deprecated `teleport` Operation Option Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No module code passes or reads Foundry's deprecated `teleport` operation option (removed in v15). Scripted placements go through one helper that moves with a `displace` action and marks the operation with the module's own option `pf2edcScripted: true`; detection reads that marker; a whole-`scripts/` scan guard keeps the old option out.

**Architecture:** New leaf `scripts/scripted-move.mjs` exports `placeToken(token, changes, options)`. `tracker-scripted-moves.mjs` `isScriptedMove` and `wall-of-fire-execute.mjs` `runWallCrossing` read `options.pf2edcScripted`. About 25 write sites migrate in batches. Task 1 is a live probe; if custom operation options do not reach `updateToken`, the fallback is a `moveToken` registry (built only then).

**Tech Stack:** Foundry VTT 14.371, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-replace-teleport-operation-option-design.md` (Refs #3820, #141, #87, #3581, #631, #3492).

**Depends on:** nothing unmerged. Shares files with many open plans (the combat-leaves family, `dungeon-combat.mjs`): rebase on `main` per batch.

## Global Constraints

- **Marker:** operation option `pf2edcScripted: true`. `isScriptedMove(changes, options)` checks it first, keeps the `_movementHistory` / `_movement` displace-or-blink fallback, and stops reading `options.teleport`. `runWallCrossing` uses the same predicate (no second copy).
- **Helper:** `placeToken(token, changes, options = {})`: `token.move({ ...changes, action: "displace" }, { pf2edcScripted: true, ...options })` (the #631 form). A `movementAction` is never written through `update()` (`dungeon-follow.mjs:142-150`). A change with no x/y (elevation only) is not a move: `token.document.update(changes, { pf2edcScripted: true })`. Accepts a token or a TokenDocument (`tokenDocOf`). Never throws on a token without `move` (falls back to the elevation-style update, since the module is Foundry 14 only).
- **Migration:** every live write of `{ teleport: true }` in `scripts/` moves onto the helper (re-run `grep -n "teleport: true\|teleport:true" scripts/*.mjs` at implementation: at planning time the sites are `attach-rider`, `bond-lifecycle`, `combat-glide` (2), `combat-leaves` (5), `combat-leaves-2` (2), `combat-leaves-3` (4), `combat-leaves-4` (3), `corpselight-hooks` (2), `dungeon-combat` (3), `dungeon-follow` (2), `dungeon-scene` (2), `exit-stage-core`, `flyer-fall` (2), `forced-move-single` (2), `hazard-part-state`, `hazard-routine-move` (2), `hazard-turn-runtime`, `infested-shadow` (2), `mount`, `pleroma-spheres`, `shadow-chain-runtime`, `token-walk` (3), `troop-movement` (3), `tumble-through` (2); several counts are comments or doc lines). The `else` fallbacks after `if (typeof token.move === "function")` (`bond-lifecycle`, `mount`, `pleroma-spheres`, `forced-move-single`, `dungeon-combat.mjs` ~10283 and ~12636) are deleted. `troop-movement.mjs:339` passes `fromTroopFollow` as an extra option. **`dungeon-combat.mjs` is frozen (#2388): its three sites become one-line call-throughs to the helper; run the source-pin tests (`grep -ln readFileSync tests/*.test.mjs` filtered to `dungeon-combat`) after the edit.**
- **Scan guard** (new test, the style of `tests/strike-damage-guard.test.mjs`): fails on a `teleport: true` write or an `options.teleport` / `.teleport ===` read in `scripts/`, with an allow-list (each with a reason) for the NPC-ability "teleport" entries (`npc-move-parse.mjs`, `npc-timed-self-state.mjs`, `exit-stage*.mjs` text, `agent-candidates.mjs`, the `teleport` plan kind): they are the game ability, not the update option. A vacuity test plants a bad line in a string.
- **Left out:** operation options read by other modules or by pf2e. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| displace move payload | `updateToken` changes `{ x, y, _id }` with NO movement history; options `{ teleport: true, diff: false }` today | tracker-scripted-moves.mjs:27-30 (#3492 live) |
| custom option | `options.pf2edcScripted` reaching `updateToken` on every client | Task 1 probe |
| token | a TokenDocument or Token; `token.move(changes, options)` on v14 | #631 |

## Review Focus

- A scripted placement is still ignored by the movement tracker and by wall-of-fire crossing; a player's drag or key move is not.
- A displace move still skips walls and animates as before.
- Elevation-only changes still apply and are marked.
- No `teleport` option remains in `scripts/` outside the allow-list.

## File Structure

- Create `scripts/scripted-move.mjs`, `tests/scripted-move.test.mjs`, `tests/teleport-option-guard.test.mjs`.
- Modify `scripts/tracker-scripted-moves.mjs`, `scripts/wall-of-fire-execute.mjs`, the write-site files above, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: The live probe (read-only on 14.371)

**Files:** none (results in the PR body).

- [ ] **Step 1 (ops-verifier, zz scratch scope, one scratch token move):** with a one-shot `updateToken` listener on the GM client and a second client, call `token.move({ x, y, action: "displace" }, { pf2edcScripted: true })` on a scratch token. Record: does `options.pf2edcScripted` arrive in `updateToken` on every client; does the displace move still skip walls; does the `teleport` deprecation warning go away. If the option does not arrive, STOP and send the dispatcher the fallback (a `moveToken` hook plus a module-side registry of token id and destination set just before the move, read by `isScriptedMove`): it is built only then.

### Task 2: The helper and the readers

**Files:** Create `scripts/scripted-move.mjs`; Modify `scripts/tracker-scripted-moves.mjs`, `scripts/wall-of-fire-execute.mjs`; Test `tests/scripted-move.test.mjs`, the tracker-scripted-moves and wall-of-fire tests.

**Interfaces:**
- Produces: `placeToken(token, changes, options?): Promise<unknown>`.

- [ ] **Step 1: Write the failing tests:** `isScriptedMove` true with the marker, true with the history displace action, false for a plain drag, and no longer true for `options.teleport`; `runWallCrossing` ignores a marked move; `placeToken` calls `move` with the displace action and the marker for an x/y change, forwards extra options, uses `update` with the marker for an elevation-only change, and copes with a token that has no `move`.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/scripted-move.test.mjs tests/tracker-scripted-moves*.test.mjs tests/wall-of-fire*.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the helper and switch the two readers.
- [ ] **Step 4: Run to verify pass:** the same files. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3820): placeToken and the pf2edcScripted marker"`.

### Task 3: Migrate the write sites, in three batches

**Files:** Modify the write-site files; Test each file's own tests plus one migrated-site assertion per batch.

- [ ] **Step 1: Batch A (combat-leaves family):** `combat-leaves*.mjs`, `combat-glide`, `flyer-fall`, `forced-move-single`, `attach-rider`, `tumble-through`, `infested-shadow`: each site becomes `placeToken`; delete the `token.move` `else` fallbacks here; update the tests that assert `{ teleport: true }` (`grep -ln "teleport: true" tests/*.test.mjs`) to assert the marker and the displace action. Run those test files and commit.
- [ ] **Step 2: Batch B (hazards, bonds, mounts):** `bond-lifecycle`, `mount`, `pleroma-spheres`, `hazard-*`, `corpselight-hooks`, `exit-stage-core`, `shadow-chain-runtime`, `dungeon-follow`, `dungeon-scene`, `token-walk`, `troop-movement` (extra `fromTroopFollow` option). Same steps; commit.
- [ ] **Step 3: Batch C (`dungeon-combat.mjs`, frozen):** its three sites become one-line call-throughs (and the two `else` fallbacks go); run the source-pin tests that `readFileSync` it; commit.
- [ ] **Step 4: Scan guard:** write `tests/teleport-option-guard.test.mjs` (writes and reads, allow-list with reasons, vacuity test), run it with the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) and `tests/combat-module-cycles.test.mjs`. Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: the new leaf `scripted-move.mjs` imported by about 20 modules, the `GROUPS` list; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch creature's scripted placement (a teleport and a Leap): no `teleport` deprecation warning, the token lands, the movement tracker does not count it, walls are skipped; a player-style drag is still counted.
- [ ] **Step 7: Commit** `git commit -m "feat(#3820): no more teleport operation option"`.

## Gate

- Targeted tests per batch, the scan guard, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the marker and readers (Task 2); the helper (Task 2); the migration with fallbacks deleted and the frozen file as call-throughs (Task 3); the scan guard (Task 3); the probe and its fallback (Task 1); the spec tests (Tasks 2-3).
- Found beyond the spec: several grep hits are comments, so the site list is re-run at implementation; existing tests assert `{ teleport: true }` and move with the sites.
- Left to code reads at implementation: Task 1's probe result and the final site list.
- Types: `placeToken`, `pf2edcScripted`, `isScriptedMove` are named the same in every task.
