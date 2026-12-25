# Marvelous Mount (5th Rank): The Owner's AI Lands the Mount Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI that owns a rank-5 Marvelous Mount is offered a one-action `landMount` candidate while the mount is airborne, which lands it (elevation 0, no fall damage); the #3614 turn-end fall stays the fallback when the AI does not choose it.

**Architecture:** A new leaf `scripts/mount-land.mjs` (`landMountFor`, `executeLandMount`); the elevation-0 write of `executeHoverOrLand` is extracted into an exported `landToken` in `flyer-fall.mjs` so both paths share it; a `landMount` input is added beside `takeoff` in `agent-candidates.mjs`; `dungeon-combat.mjs` gets one call at the candidate site (~8219) and one execution branch (~16412).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-marvelous-mount-land-design.md` (Refs #3643, #3614, #3256, #983).

**Depends on:** nothing unmerged: #3614's `mount-fall.mjs` (`groundMountsAtEndOfTurn`, `FLY_ENDS_ON_SURFACE_FLAG`) and #3256's `flyer-fall.mjs` are on `main`.

## Global Constraints

- **Text (8.7.2; read from the pack, never memory):** Marvelous Mount 5th rank: "...It also has a fly Speed of 60 feet, but it must end its turn on a surface or fall." Fly action: "If you Fly to the ground, you don't take falling damage." Landing is one Fly action ending on the ground: 1 action, no damage.
- **The candidate:** `{ id: "fly:land-mount", type: "stride", posture: "landMount", targetId: null, cost: 1, summary: "Land the mount (no fall damage; otherwise it falls at your turn end)" }`, produced by `landMountFor(combat, ownerCombatant, { actionsRemaining }): candidate | null`. Offered only when the owner is an NPC with an AI turn, has `actionsRemaining >= 1`, and a live minion of the owner (`liveMinionsOf(combat, owner.id)`) carries the actor flag `flyEndsOnSurface` (`FLY_ENDS_ON_SURFACE_FLAG`) with token elevation above 0. PC and GM-driven owners get no offer (they move the token themselves; the turn-end fall still applies, #3614).
- **Execution re-reads everything:** `executeLandMount(combat, ownerCombatant, candidate, core)` finds the first airborne flagged live minion now; none (already landed, dead, flag gone, owner not an NPC) returns `{ performed: false, skipped }` and costs nothing (the caller already sets `cost: 0` on not-performed, as for hover/land). It writes elevation 0 with `{ teleport: true }` through `landToken`, records the Fly on the MOUNT (`markFlew(mount.actor, combat)`) and returns `{ performed: true, text: "<mount name> lands (Fly to the ground, no fall damage)" }`. Several airborne mounts: lands them all for the one action? No: one action lands one mount; the candidate names the first, others fall at turn end.
- **No `flewThisTurn` gate:** unlike an NPC flyer's own Land (`executeHoverOrLand` returns "already flew this turn"), a mount that flew earlier this turn may still land (another Fly action); `landMountFor` does not read the Fly record.
- **The AI chooses it like any candidate;** the module does not force it. The #3614 turn-end fall stays as is and is not changed (`dropFlyer`, damage, landing rules untouched).
- **Left out:** other flyers that must end a turn on a surface: the plan's scan lists them in the PR body (`grep -rn "end its turn on a surface\|must end its turn" ~/pf2e-data/packs/pf2e/...`), no rows.
- `dungeon-combat.mjs` is frozen (#2388): one input line at ~8219 and one execution branch at ~16412 only. Source-pin tests `readFileSync` it and `flyer-fall.mjs`: run them after the edits. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| mount | a combatant that is a live minion of the owner (`minionOf` flag = owner combatant id; `mountOf` = the rider's id while ridden); `.actor.getFlag(MODULE_ID, "flyEndsOnSurface")` boolean; `.token.elevation` a number (feet) | the stock steed with no flags | mount-fall.mjs, mount.mjs:98, npc-summon.mjs |
| elevation | `elevationOf(token)` (`flyer-fall.mjs:42`) on the token or its document | n/a | flyer-fall.mjs |
| Fly record | actor flag `FLEW_FLAG`, written by `markFlew(actor, combat)` | n/a | flyer-fall.mjs:58 |
| owner turn state | `actionsRemaining` a number from `turnState` at the candidate site | n/a | dungeon-combat.mjs:8219 |
| candidate slot | `buildMovementCandidates({ ..., takeoff })` pushes one precomputed candidate (`agent-candidates.mjs:170-194`); `candidate.posture` names the stride kind | n/a | agent-candidates.mjs |

## Review Focus

- Offered only when the mount is airborne, flagged, live and the owner has an action; none for a mount on the ground, a rank-6/4 mount (no flag), a dead mount, a PC or GM-driven owner.
- Executing sets elevation 0, spends 1 action, deals no damage and posts no fall card.
- A stale offer (mount landed, killed or unflagged between offer and execution) costs nothing.
- A mount that flew earlier this turn can still be landed.
- A mount left airborne still falls at the owner's turn end (#3614 unchanged).
- A ridden mount (`mountOf` set): the live read of Task 1 decides whether the elevation write reaches the rider's token too; the plan does not guess.
- `executeHoverOrLand`'s behaviour is unchanged after the `landToken` extraction (its tests pass unchanged); the public action label reads "Land the mount".

## File Structure

- Create `scripts/mount-land.mjs`, `tests/mount-land.test.mjs`.
- Modify `scripts/flyer-fall.mjs` (`landToken`), `scripts/agent-candidates.mjs` (a `landMount` input and the stride-kind exclusion at ~154), `scripts/agent-action-display.mjs` (label and result text), `scripts/dungeon-combat.mjs` (two one-line edits), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Read how a ridden mount's token moves

**Files:** none (read-only; the result is a ticket comment and a PR-body note).

- [ ] **Step 1: Read-only live check** (the ops-verifier or a read-only REST query; no writes): with a scratch owner riding its rank-5 Marvelous Mount (`mountOf` set on the mount's combatant, #983), read whether the mount's token follows the rider's (a single token pair moved together, or two independent tokens), where `elevation` lives for each, and whether writing elevation 0 on the MOUNT's token document leaves the rider's elevation unchanged. Record how `mount.mjs` (`mountOf`, `riderOf` at ~294) keeps the pair in step. If the rider's token would stay airborne after the mount's write, Task 2's `executeLandMount` also writes the rider token's elevation 0; record the finding before code.

### Task 2: The candidate and its execution

**Files:** Create `scripts/mount-land.mjs`, `tests/mount-land.test.mjs`; Modify `scripts/flyer-fall.mjs`, `scripts/agent-candidates.mjs`, `scripts/agent-action-display.mjs`, `scripts/dungeon-combat.mjs`.

**Interfaces:**
- Consumes: `liveMinionsOf(combat, ownerId)` (`npc-summon.mjs`); `FLY_ENDS_ON_SURFACE_FLAG` (`mount-fall.mjs`); `elevationOf`, `markFlew` (`flyer-fall.mjs`).
- Produces: `landToken(combatant): Promise<boolean>` (exported from `flyer-fall.mjs`; the `tokenDocOf(token).update({ elevation: 0 }, { teleport: true })` block of `executeHoverOrLand`, false when the write throws); `landMountFor(combat, owner, { actionsRemaining })`; `executeLandMount(combat, owner, candidate)`; `landMount` as a new optional input of `buildMovementCandidates` (pushed like `takeoff`) and `buildCandidateList`.

- [ ] **Step 1: Write the failing tests** (an unlinked owner NPC and a live-shaped rank-5 mount: minion flags, `flyEndsOnSurface`, a token at `elevation: 10`; `core` spies): offered only when airborne, flagged, live and `actionsRemaining >= 1`; no offer for a mount at elevation 0, an unflagged (rank 4 or 6) mount, a defeated mount, a character owner, `actionsRemaining: 0`; executing sets elevation 0 through a `teleport: true` update, spends the action (`performed: true`), deals no damage and calls no `applyFallToCombatant`; a stale offer returns `performed: false`; a mount with a `FLEW_FLAG` record this turn is still offered and landed; a mount left airborne still falls through `groundMountsAtEndOfTurn` (the existing #3614 test, re-run); `executeHoverOrLand` for an NPC flyer is unchanged; `buildMovementCandidates` with a `landMount` input includes it and omits it when null; `publicActionLabel` returns "Land the mount" for the posture; `agent-candidates.mjs`'s stride filter (line ~154) treats `landMount` like `land`.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/mount-land.test.mjs tests/flyer-fall.test.mjs tests/mount-fall.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** per the Interfaces (extract `landToken` and call it from `executeHoverOrLand`; the leaf imports `npc-summon.mjs`, `flyer-fall.mjs` and `mount-fall.mjs`, never `dungeon-combat.mjs`; if Task 1 found the rider token separate, write its elevation 0 in `executeLandMount` too); in `dungeon-combat.mjs`: one line at ~8219 `const landMount = landMountFor(combat, combatant, { actionsRemaining: turnState.actionsRemaining });` and `landMount,` beside `takeoff,` at ~8257, plus one execution branch beside the hover/land branch (~16412): `else if (candidate.type === "stride" && candidate.posture === "landMount") { executionResult = await executeLandMount(combat, combatant, candidate); if (!executionResult.performed) applied = { ...candidate, cost: 0 }; }`.
- [ ] **Step 4: Run to verify pass:** the new file, `tests/flyer-fall.test.mjs`, `tests/mount-fall.test.mjs`, `tests/agent-candidates*.test.mjs`, `tests/agent-action-display*.test.mjs`, the `dungeon-combat.mjs` and `flyer-fall.mjs` source-pin tests (`grep -ln "dungeon-combat.mjs\|flyer-fall.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `mount-land.mjs` imported by `dungeon-combat.mjs`, importing `npc-summon.mjs`, `flyer-fall.mjs`, `mount-fall.mjs`; GROUPS and prose beside the #3614 paragraph; no Mermaid edit.
- [ ] **Step 6: Commit** `git commit -m "feat(#3643): the owner's AI lands a rank-5 Marvelous Mount"`.

### Task 3: Live check

**Files:** none.

- [ ] **Step 1: Ops-verifier (zz scratch scope, `noRewards`, `holdAi`):** an AI-owned scratch rank-5 mount at elevation 10: the AI turn lists "Land the mount"; choosing it drops the mount to elevation 0 for 1 action with no damage; the mount still airborne at turn end falls as in #3614; a rank-6 mount lists no such candidate.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3); the ticket goes to `verification`.

## Self-review

- Spec coverage: the `landMount` candidate, cost 1 and no damage (Task 2); owner-AI-only offer and no offer for PC/GM owners (constraint, tests); execution re-reads and stale offers cost nothing (Task 2); the #3614 fallback unchanged (tests); the live read of how a ridden mount's token moves first (Task 1); the five spec tests plus the stale and flew-earlier cases.
- Found beyond the spec: `executeHoverOrLand` refuses a flyer that already flew this turn and gates on its own fly Speed read, which would wrongly refuse a mount that flew earlier, so the plan extracts `landToken` and gives the mount its own executor instead of calling `executeHoverOrLand`; the single `takeoff` slot of `buildMovementCandidates` cannot carry a second stride candidate, so `landMount` is a sibling input; `agent-candidates.mjs:154` and the display label table list the stride postures by name and need the new one.
- Left to code reads at implementation: the Task 1 result for the rider's token, the exact edit lines, and the ordering of several airborne mounts.
- Types: `landMountFor`, `executeLandMount`, `landToken`, `landMount`, `FLY_ENDS_ON_SURFACE_FLAG` are named the same in every task.
