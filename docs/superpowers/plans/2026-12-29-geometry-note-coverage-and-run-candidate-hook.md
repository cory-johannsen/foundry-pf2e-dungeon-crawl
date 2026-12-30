# Troop Geometry Note on Every Area Executor, and a Scratch Run-Candidate Hook Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (1) A scratch-only, GM-only verification hook `module.api.testing.runCandidate(combatId, { combatantId?, candidateId | name })` that runs one pending candidate of a held scratch combatant through the production decision path and returns the chat messages and GM-whisper notes it produced; (2) #4190's troop geometry note printed by every area executor (Frightful Chorus first) or listed with a reason, guarded by a scan test.

**Architecture:** Part 1: a new leaf `scripts/scratch-run-candidate.mjs` (guards, candidate pick, result shape) with `applyAgentDecision`/`getPendingAgentTurn` injected by `module.mjs` through the `extraApi` spread (the #4188/#4191 pattern; `dungeon-combat.mjs` untouched). Part 2: an inventory table in the plan's executed output (`docs/area-geometry-note-inventory.md`) plus a scan test in the #4236 style, and `areaGeometryNote` wired into `executeNpcAbilityCandidate` (`combat-npc-abilities.mjs` ~1511).

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-geometry-note-coverage-and-run-candidate-hook-design.md` (#4306, PR #4307).

## Global Constraints

- Hook guards, ALL before anything runs (a refusal throws `holdAi: ... refusing ..., nothing run`): the active GM client only; `assertScratchHeldCombat(combat, "run a candidate", { requireZz: true })` (`scratch-hazard-turn.mjs`); the combatant is the combat's CURRENT combatant (a given `combatantId` must equal it); its actor id is in the scene's recorded `scratch.actorIds` and it is not a character or a Party member; no other call in flight (module flag cleared in `finally`).
- Candidate pick: from the held pending turn's `candidates` (production `getPendingAgentTurn`); by `candidateId`, or by `name`: the single candidate whose ability name (`name`/`summary` base, exact, case-sensitive) matches. Unknown or ambiguous name, or an unknown id: refuse before running anything and list the candidates' ids and names in the error. No model call, no settings read or write.
- Result (plain JSON): `{ ok, ran, candidate: { id, type, name }, messages, notes, round, turn }`. `messages`: ids of chat messages created during the call (id snapshots of `game.messages` before and after). `notes`: the GM-whisper text lines of those messages (HTML stripped to text, whispered messages only), capped at 12, so the verifier reads the geometry note without scraping chat. `ran` is false when `applyAgentDecision` resolved null.
- Part 2: the note stays GM-only and prints only when a troop is on either side (`areaGeometryNote` already returns [] otherwise, `combat-leaves-2.mjs` ~2704); its wording and measuring are unchanged (#4190). The Hurl Javelins! burst (`npc-basic-burst-execute.mjs`) belongs to fast-track bug #4305 and is listed in the inventory as "owned by #4305", not wired here.
- `scripts/dungeon-combat.mjs` is not edited (#2388). Source-pin tests that read `combat-npc-abilities.mjs` and `module.mjs` run after edits. New `module.mjs` lines read no `game` at load (module-load test). Foundry 14 only; agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Pending turn | `getPendingAgentTurn(combat) -> { combatantId, candidates: [{ id, type, summary, name?, itemId?, targetId?, affectedIds?, ... }] }`; on a held combat it stores the turn's vocabulary picks (not read-only) | `combat-agent-loop.mjs`, #4192 header |
| `applyAgentDecision` | `(combat, combatantId, candidateId, rationale, decisionInfo) -> next pending | null`; returns null when `pending.combatantId !== combatantId` or the candidate is gone; `module.api.applyAgentDecision` only checks `game.user.isGM` | `combat-agent-loop.mjs` ~675, `module.mjs` ~869 |
| Scratch record | `scene.getFlag("pf2e-dungeon-crawl", "scratch") = { runId, createdAt, actorIds }`; scene named `zz...` | `scratch-dungeon.mjs` |
| Troop | `actor.system.details`/`flags.pf2e.troop` per `isTroop`; segments from `segmentViews(combatant)`; unlinked tokens | `troop-segments.mjs` |
| Area note input | `areaGeometryNote(combat, { kind, feet, name, user, centre?, exclude? }, caught)`; `caught.measures` is a Map from `withMeasures` (`creaturesInEmanation`/`creaturesInShapeAt` results) | `combat-leaves-2.mjs`, `combat-strike-executors.mjs` ~883 |

Fixtures use these live shapes (a pending-turn candidate list, a troop actor, unlinked tokens, a message list with whispers).

## Review Focus

- Every guard refuses before anything runs (no `applyAgentDecision` call, no write) (Task 2).
- An unknown id, an unknown name and an ambiguous name each refuse and list the candidates (Task 2).
- Frightful Chorus against a troop prints the geometry lines to the GM only; against non-troops prints none (Task 3).
- A new area executor in neither group fails the scan test with its file and caller named (Task 4).
- A throw inside the candidate clears the in-flight flag (Task 2).

## File Structure

- Create `scripts/scratch-run-candidate.mjs`: `createRunCandidateApi(deps)`.
- Modify `scripts/module.mjs`: one import and one spread entry in `extraApi`.
- Modify `scripts/combat-npc-abilities.mjs`: `executeNpcAbilityCandidate` prints the note (Task 3).
- Create `docs/area-geometry-note-inventory.md` (the reviewed inventory) and `tests/area-geometry-note-sites-guard.test.mjs` (Task 4).
- Tests: `tests/scratch-run-candidate.test.mjs`, `tests/frightful-chorus-geometry-note.test.mjs`.
- Modify `docs/architecture.md` and `GROUPS` (`update-architecture-docs`).

### Task 1: Read (no code): why `applyAgentDecision` cannot serve the verifier, and the area executors

- [ ] **Step 1:** Run `module.api.applyAgentDecision` mentally against a held scratch combat by reading: `getPendingAgentTurn` on a held combat (what it needs, what it writes), the candidate ids a verifier can know BEFORE the call (it can only list them by building the pending turn, which writes), and the early returns. Record on #4306 the concrete reason(s) it does not work directly (for example: no way to read the candidate ids without a writing call, no guard on scratch, no result or notes) and whether the hook's pick-by-name needs `getPendingAgentTurn`. If the existing path in fact works there, the hook stays as the guarded wrapper adding the result and the notes (spec).
- [ ] **Step 2: Build the inventory.** List every caller (not import, not comment) of `creaturesInEmanation`, `creaturesInShapeAt` and `computeAreaPlacements` in `scripts/` by running `grep -n` for each name and reading each hit's function: the files seen at planning time were `combat-strike-executors.mjs` (prints), `combat-spell-executors.mjs` ~420 (prints), `combat-npc-abilities.mjs` (the NPC-ability executors, Frightful Chorus), `combat-leaves-3.mjs` ~1546 and ~1604, `combat-leaves-4.mjs` ~2568, `npc-basic-burst-execute.mjs` (#4305), `pleroma-spheres.mjs`, `spellstrike-recharge-feats.mjs`, `mandible-frenzy.mjs`, `npc-prose-allies.mjs`, `controlled-creature-turn.mjs`, `guardian-defenses.mjs`, `npc-ability-gates.mjs` and `combat-agent-turn.mjs` (candidate placement, not an executor). Classify each as EXECUTOR-PRINTS, EXECUTOR-WIRE (a Part 2 task here), OWNED (#4305) or EXEMPT with a one-line reason (a candidate builder or a gate that resolves no effect, an ally-only emanation, a self-only area). Write the table into `docs/area-geometry-note-inventory.md`; any executor that is not EXEMPT or OWNED and is not Frightful Chorus is wired in Task 3 as well (the table is the worker's to verify; do not trust the list above).

### Task 2: The leaf and the wiring (Part 1)

**Files:**
- Create: `scripts/scratch-run-candidate.mjs`
- Modify: `scripts/module.mjs`
- Test: `tests/scratch-run-candidate.test.mjs`

**Interfaces:**
- Consumes: `assertScratchHeldCombat` (`scratch-hazard-turn.mjs`).
- Produces: `createRunCandidateApi(deps = {}): { runCandidate(combatId, opts = {}): Promise<Result> }` with `deps = { isGm, getCombat, getPending, apply, messageIds, messageById, now }` (production defaults read `game`); `module.mjs` passes `getPending: getPendingAgentTurn` and `apply: applyAgentDecision`.

- [ ] **Step 1: Write the failing tests:** each guard refuses with zero calls to `getPending`/`apply` (not GM, no combat, real-play scene, no `holdAi`, non-`zz` scene, not the current combatant, not in `scratch.actorIds`, character, Party member, call in flight); a candidate by id runs once with `apply(combat, combatantId, id, null)`; by exact name picks the single match; an unknown id, an unknown name and an ambiguous name refuse listing ids and names, with `apply` never called; the result has the full shape; `messages` are only ids created during the call; `notes` are the stripped text of whispered messages among them, capped at 12, and a public message is not in `notes`; `apply` resolving null gives `ran: false`; a throw rethrows and clears the in-flight flag; no setting is read or written.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/scratch-run-candidate.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the leaf and, in `module.mjs`, `extraApi: { ...createForcedDecisionApi(), ...createFixtureItemApi(), ...createRunCandidateApi({ getPending: (c) => getPendingAgentTurn(c), apply: applyAgentDecision }) }` (merge with the #4284 `createHeuristicTurnApi` spread if it has landed). Use Task 1 Step 1's reason to decide whether the pick uses `getPending` before `apply`.
- [ ] **Step 4: Docs.** Run `update-architecture-docs` for the new leaf (imports `scratch-hazard-turn.mjs`; imported by `module.mjs`): prose and `GROUPS`; do not edit the generated graph.
- [ ] **Step 5: Run** the new test, `tests/scratch-*.test.mjs`, `tests/module-load-safety.test.mjs`, `tests/combat-module-cycles.test.mjs`, the source-pin tests that read `module.mjs` (`grep -ln "readFileSync" tests/*.test.mjs` naming it) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4306): a scratch-only hook to run one candidate`.

### Task 3: Frightful Chorus and the other unwired executors print the note (Part 2)

**Files:**
- Modify: `scripts/combat-npc-abilities.mjs` (and any other executor Task 1 classified EXECUTOR-WIRE)
- Test: `tests/frightful-chorus-geometry-note.test.mjs`

- [ ] **Step 1: Write the failing tests:** an `npcAbility` emanation run by `executeNpcAbilityCandidate` (Ghostly Mob's Frightful Chorus shape) with a troop on either side posts the geometry lines as ONE GM-only whisper (the `area` is `{ kind: "emanation", feet, name: item.name, user: combatant }` and `caught` is a set carrying `measures`, as the emanation Strike builds it); with no troop nothing extra is posted; a non-area ability is unchanged; each other wired executor has the same two tests.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/frightful-chorus-geometry-note.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement:** the executor's targets come from `detectableOpponents(...)` filtered by `affectedIds`, which carry no `measures`; obtain the measured set with `creaturesInEmanation(combat, combatant, { area: { distanceFeet } })` (the call the emanation Strike makes, `combat-strike-executors.mjs` ~882) for the note only, never to change who is affected, and push `...areaGeometryNote(combat, area, caught)` into the existing GM lines. One line at the call site in each executor; a helper in the executor's own module if it repeats.
- [ ] **Step 4: Run** the new test, `tests/area-geometry-note.test.mjs`, `tests/troop-segments-geometry.test.mjs`, `tests/npc-ability*.test.mjs`, the source-pin tests that read `combat-npc-abilities.mjs` and the scan guards, same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4306): Frightful Chorus prints the troop geometry note`.

### Task 4: The scan guard

**Files:**
- Test: `tests/area-geometry-note-sites-guard.test.mjs`
- Modify: `docs/area-geometry-note-inventory.md`

- [ ] **Step 1:** Write the test in the style of `tests/damage-reaction-sites-guard.test.mjs` (#4236): it scans `scripts/*.mjs` for callers of the three area functions (excluding comments and imports), and for each file requires either an `areaGeometryNote(` call in it or an entry in the inventory's exempt/owned list (parsed from `docs/area-geometry-note-inventory.md`); a file in neither fails with the file and line; a stale inventory entry (a file that no longer calls an area function) fails too. Negative cases run against in-memory sources.
- [ ] **Step 2:** Run it: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/area-geometry-note-sites-guard.test.mjs`. Expected: PASS against the Task 1 table (it fails before the table and Task 3 are in).
- [ ] **Step 3: Run** the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 4: Commit** `test(#4306): every area executor prints the geometry note or is listed`.

## Gate

- All the test files above pass; the module-load test, cycle test, source-pin tests and scan guards pass.
- **Architecture impact:** one new leaf (`scratch-run-candidate.mjs`, imported by `module.mjs`); Task 2 Step 4 updates the prose and `GROUPS`.
- **Deployment impact:** `scripts/` changes, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4306, stays open").
- **Live check (ops-verifier, scratch scope; owner confirmation for the scratch setup):** Ghostly Mob's Frightful Chorus against a troop, run through `module.api.testing.runCandidate`: the result's `notes` carry the geometry lines and the messages are deleted by recorded id afterwards; against a non-troop the notes carry none.

## Self-review

- **Spec coverage:** the hook with guards before anything runs, pick by id or exact name, no model call, result shape with messages and notes capped at 12 (Task 2); why `applyAgentDecision` cannot serve directly (Task 1 Step 1); the verified inventory (Task 1 Step 2, the docs table); Frightful Chorus first and every other unwired executor (Task 3); the scan guard (Task 4); Hurl Javelins! left to #4305 (Constraints, inventory); live check as specified.
- **Decisions beyond the spec:** the inventory lives in `docs/area-geometry-note-inventory.md` and the guard reads it; the note's `caught` set is rebuilt with `creaturesInEmanation` for the note only; the hook rides `extraApi` like #4284's; both hooks' spreads merge if both landed.
- **Type consistency:** `createRunCandidateApi`, `runCandidate`, the result keys, `areaGeometryNote` and the inventory file name are used the same throughout.
- **Proportion:** four tasks (a read, the hook, the wiring, the guard).
