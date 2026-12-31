# runCandidate Burst Centre Option Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `module.api.testing.runCandidate(combatId, { candidateId | name, centerId })` runs a pending BURST candidate (the NPC basic burst, a cast area spell) centred on the foe the caller names, with the whole chain real, so the ops-verifier can drive the "Thus Always to Tyrants" kill aura for #4431 item 8.

**Architecture:** A pick never reaches an executor as an object `runCandidate` can edit: `applyAgentDecision` rebuilds the pending turn and looks the candidate up by id (`combat-agent-loop.mjs` ~687-689; `getPendingAgentTurn` rebuilds every call). So the option is a one-shot override keyed by combat, combatant and candidate id, applied at that ONE lookup. A new import-free leaf `scripts/scratch-burst-center.mjs` holds the override and `withBurstCenter`; a new provider `scripts/scratch-burst-centers.mjs` (imported by `module.mjs` only) computes the legal centres and the patch from the production placements; `scratch-run-candidate.mjs` gets the option, the guards and the result fields.

**Tech Stack:** Foundry VTT 14, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-run-candidate-burst-center-design.md` (issue #4483; refs #4431, #4306, stays open as the tracker)

## Global Constraints

- `runCandidate`'s existing guards are unchanged and run first (GM only, a held `zz` scratch combat, the current combatant, the actor tests, one call at a time). `centerId` is validated BEFORE `apply`; a refusal throws "holdAi: ...; refusing to run a candidate, nothing run" and runs nothing.
- Supported: a candidate that carries a chosen foe centre: `family === "basicBurst"` with a burst (not cone) shape, `type === "castArea"` and `type === "castAreaTier"` whose `centerType === "opponent"`. Anything else (an emanation or cone, which has no centre to choose, or any other candidate) is refused with "this candidate has no burst centre"; an option is never silently ignored.
- Legal centres: the centres the production placements already compute for that candidate (a foe within the burst's range, `placementsFor` / `computeAreaPlacements`). `centerId` must be a string naming one of them; a non-combatant, a non-foe, an out-of-range foe or a defeated one is refused with the legal centres listed (id and name) in the message. A centre that catches an ally is ALLOWED and reported in `alliesCaught`.
- The patch replaces only what the executor reads: `centerType: "opponent"`, `centerId`, `affectedIds`, `affectedAllyIds` and the `affectedSegments` of #4383 for `castArea`/`castAreaTier`; `targetId`, `centerType`, `centerId`, `affectedIds` for `basicBurst` (whose executor re-places the burst from `targetId` itself). The candidate's id, cost and every other field stay.
- The override is one-shot (consumed by the lookup), keyed by `combatId + combatantId + candidateId`, and cleared in `runCandidate`'s `finally` and when the combat is deleted; it never applies to another candidate id or combat.
- Result gains `center: { id, name }`, `affectedIds`, `alliesCaught: [{ id, name }]` when `centerId` was given; with no `centerId` the result and every call is exactly what it was (pinned). No setting is written.
- `scripts/dungeon-combat.mjs` is not touched. New `module.mjs` lines obey the module-load test (no `game` or socket read at load; the cleanup through `safeRegister` at `ready`). Foundry 14 only. Agents never bump `module.json`.
- Deployment impact: code module only; the release job versions it; a Foundry reload picks it up; no container or host change. Architecture impact: new files and imports, so Task 4 refreshes `docs/architecture.md` prose and `GROUPS`.

## Live data shape

| Field read | Live shape | How checked | Fixture |
|---|---|---|---|
| `castArea` candidate | `{ id: "castArea:<slug>:opponent:<foeId>", type, spellId, entryId, cost, save, basic, centerType, centerId, affectedIds, affectedSegments, affectedAllyIds, ... }` | `agent-candidates.mjs` ~417-435; executor `combat-agent-loop.mjs` ~843-856 | the real builder's output for a 2-foe board |
| `basicBurst` candidate | `{ family: "basicBurst", itemId, modeIndex, damageActions?, targetId, centerType, centerId, affectedIds, ... }`; executor re-places from `targetId` (`npc-basic-burst-execute.mjs` ~185-195) | source | `basicBurstEntries`' output |
| placement | `{ centerType, centerId, affected: [{id,name}], affectedAllies: [{id,name}] }` from `computeAreaPlacements`; a basic burst's allies include its own caster | `npc-basic-burst-execute.mjs` ~95-120 | a placement catching an ally and the caster |
| pending turn | rebuilt on every `getPendingAgentTurn`; a candidate id is stable while the board is | `combat-agent-turn.mjs` 136; `combat-agent-loop.mjs` ~247 | two successive builds |
| override store | in memory only | spec | n/a |

## Review Focus

1. A centre that is a defeated foe, an ally, the caster or a non-combatant is refused with the legal list (Task 3).
2. The override is consumed once: a second `applyAgentDecision` of the same id (a re-run) uses the production candidate again (Task 1).
3. If the board changed so the rebuilt candidate id differs from the picked one, `apply` returns null as today and the override never leaks onto another candidate (Task 1).
4. A basic burst whose burst is centred on the named foe damages the caught creatures, and the caster when it is caught (Task 3).
5. A candidate with no `centerId` takes no new code path: same `apply` arguments, same result keys (Task 3).

---

## File Structure

- Create `scripts/scratch-burst-center.mjs`: the one-shot override store, `withBurstCenter`.
- Create `scripts/scratch-burst-centers.mjs`: `createBurstCenterProvider(deps)` returning `burstCenters(combat, combatant, picked)`.
- Modify `scripts/combat-agent-loop.mjs` (~689): the one seam.
- Modify `scripts/npc-basic-burst-execute.mjs`: export `burstPlacementsFor`.
- Modify `scripts/combat-agent-turn.mjs`: extract `areaSpellPlacementsFor` (and the tier twin) from the inline blocks (~522-560 and the tier block after it).
- Modify `scripts/scratch-run-candidate.mjs`: the option, guards, result.
- Modify `scripts/module.mjs`: pass `burstCenters` into `createRunCandidateApi`; a `deleteCombat` cleanup.
- Modify `docs/architecture.md`.
- Tests: `tests/scratch-burst-center.test.mjs`, `tests/scratch-burst-centers.test.mjs`, `tests/scratch-run-candidate.test.mjs` (add), `tests/scratch-burst-center-wiring.test.mjs`.

---

### Task 1: The override leaf and its one seam

**Files:** Create `scripts/scratch-burst-center.mjs`; Modify `scripts/combat-agent-loop.mjs`; Test `tests/scratch-burst-center.test.mjs`.

**Interfaces:**
- Produces (imports nothing): `setBurstCenter(combatId, combatantId, candidateId, patch: object): void`, `clearBurstCenter(combatId): void`, `withBurstCenter(combat, combatantId, candidate): object`. `withBurstCenter` returns the SAME `candidate` reference when no override matches (or `candidate` is falsy); otherwise it deletes the override and returns `{ ...candidate, ...patch }`.

- [ ] **Step 1: Read** `applyAgentDecision` (`combat-agent-loop.mjs` 678-1100) and record in the PR every use of `candidate` (`centerType`, `centerId`, `affectedIds`, `affectedSegments`, `affectedAllyIds`, `targetId`, `hostileTargetIdsOf`, the executors' reads) so the patch fields of the Global Constraints are complete; add any field the executors read that the patch lacks. Read `executeBasicBurst` (`npc-basic-burst-execute.mjs` 185-230) and the `castAreaTier` branch the same way.
- [ ] **Step 2: Write the failing tests**: (a) no override: `withBurstCenter(combat, "c1", cand) === cand` (same reference); (b) with an override for `cand.id`: returns an object with the patch fields over the candidate's, `id` unchanged, and the candidate itself unmutated; (c) the override is consumed: a second call returns the original; (d) another candidate id, another combatant and another combat are untouched; (e) `clearBurstCenter(combatId)` removes every override of that combat only; (f) a source-pin test: `combat-agent-loop.mjs` has exactly one `withBurstCenter(` call, on the `pending.candidates.find(` line, and `applyAgentDecision` is otherwise unchanged (the lines around it equal a literal captured from current `main`); (g) a behaviour test with the real `applyAgentDecision` fakes of `tests/scratch-run-candidate.test.mjs`'s style is NOT needed here; the wiring is pinned by (f) and Task 3.
- [ ] **Step 3: Run** `npx vitest run tests/scratch-burst-center.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** the leaf and change `const candidate = pending.candidates.find((c) => c.id === candidateId);` to `const candidate = withBurstCenter(combat, combatantId, pending.candidates.find((c) => c.id === candidateId));` (the next line, `if (!candidate) return null;`, is unchanged and still works because `withBurstCenter` returns `undefined` for a falsy candidate).
- [ ] **Step 5: Run** the new test, `tests/scratch-run-candidate.test.mjs` and the tests that import `combat-agent-loop.mjs` (`grep -ln "combat-agent-loop" tests/*.test.mjs`) plus the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4483): one-shot burst centre override at the decision lookup`.

### Task 2: The legal centres and the patch, per executor

**Files:** Create `scripts/scratch-burst-centers.mjs`; Modify `scripts/npc-basic-burst-execute.mjs`, `scripts/combat-agent-turn.mjs`; Test `tests/scratch-burst-centers.test.mjs`.

**Interfaces:**
- Produces: `burstPlacementsFor(combat, combatant, item, candidate, core): Promise<{ placements, burstFeet } | null>` in `npc-basic-burst-execute.mjs` (the same `placementsFor` call and the same `entryForMode`/`resolveChoices` resolution `executeBasicBurst` does; `null` for a stale mode or a cone); `areaSpellPlacementsFor(combat, combatant, spell, rawOpponents, rawAllies): Promise<placement[]>` in `combat-agent-turn.mjs` (the existing inline block, moved; `buildPendingAgentTurn` calls it); `createBurstCenterProvider({ basicBurst: { findItem, core }, areaSpell: { placementsFor }, opponentsOf, alliesOf }): { burstCenters(combat, combatant, picked): Promise<null | { legal: { id, name, patch, alliesCaught: {id,name}[] }[] }> }` where `null` means "no burst centre" (unsupported).
- Consumes: Task 1's patch field list.

- [ ] **Step 1: Write the failing tests** (live-shaped combatants, a 2-segment troop and a 1-HP foe, real `computeAreaPlacements` over a plain grid): (a) for a `castArea` pick the legal list has one entry per foe in range, each with the patch `{ centerType: "opponent", centerId, affectedIds, affectedAllyIds, affectedSegments }` equal to what `buildAreaSpellCandidates` would produce had that placement been the best; (b) for a `basicBurst` pick each entry's patch is `{ targetId, centerType, centerId, affectedIds }` and `alliesCaught` lists allies and the caster when caught; (c) an emanation `castArea` (`centerType: "self"`), a cone basic burst, and a candidate of another type or family return `null`; (d) a foe out of the burst's range is absent from the list; a defeated foe is absent; (e) `burstPlacementsFor` and `areaSpellPlacementsFor` return exactly what the inline code produced before the extraction, on the boards of the existing basic-burst and area-spell tests; (f) a `castAreaTier` pick returns its tier's placements if the tier block is separable the same way, otherwise `null` (record which in the PR; the spec requires an unsupported candidate be refused, never ignored).
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement** the two extractions (behaviour-preserving) and the provider; the patch for an area spell reuses `affectedSegmentsOf` and the `affectedIds` mapping of `buildAreaSpellCandidates` by calling a small exported `areaPatchOf(placement)` placed beside it in `agent-candidates.mjs` and used by both (so the two cannot drift).
- [ ] **Step 4: Run** the new test, `tests/npc-basic-burst*.test.mjs` (`ls tests | grep -i "basic-burst"`), the area-spell candidate tests (`grep -ln "buildAreaSpellCandidates\|areaPlacements" tests/*.test.mjs`) and the ~31 scan guards through the flock. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4483): legal burst centres and patches per executor`.

### Task 3: The option on runCandidate

**Files:** Modify `scripts/scratch-run-candidate.mjs`, `scripts/module.mjs`; Test `tests/scratch-run-candidate.test.mjs`.

**Interfaces:**
- Consumes: Tasks 1-2: `setBurstCenter`, `clearBurstCenter`, `deps.burstCenters`.
- Produces: `runCandidate(combatId, { candidateId | name, centerId? })`; `createRunCandidateApi` takes `deps.burstCenters(combat, combatant, picked)` and `deps.setCenter(combatId, combatantId, candidateId, patch)`, `deps.clearCenter(combatId)` (injected so the leaf stays import-light; `module.mjs` passes `burstCenters`, `setBurstCenter`, `clearBurstCenter`).

- [ ] **Step 1: Write the failing tests** (the file's own fakes): (a) each refusal throws with "nothing run" and `apply` is never called and no override is set: `centerId` not a string, not a combatant, an ally, the caster, a defeated foe, an out-of-range foe (each message lists the legal `id (name)` pairs); a candidate for which `burstCenters` returns `null` ("this candidate has no burst centre"); `centerId` given while `burstCenters` is not provided; (b) a legal centre sets the override with exactly that entry's patch BEFORE `apply`, `apply` is called with the same `(combat, combatantId, picked.id, null)`, the override is cleared in `finally` even when `apply` throws, and the result has `center: { id, name }`, `affectedIds` and `alliesCaught`; (c) a centre that catches an ally is allowed and reported; (d) **no `centerId`**: `burstCenters`, `setCenter` and `clearCenter` are never called and the result keys equal today's, `toEqual` against a literal; (e) the second call while one is in flight still refuses (`inFlight`) before anything is set.
- [ ] **Step 2: Run** `npx vitest run tests/scratch-run-candidate.test.mjs`. Expected: FAIL on (a)-(c), (e); (d) passes.
- [ ] **Step 3: Implement**: after the pick is resolved and before `seen`/`apply`, `if (opts?.centerId !== undefined) { ... }` validates and sets; `clearCenter(combat.id)` in the existing `finally`; extend the docblock. In `module.mjs` add `burstCenters: createBurstCenterProvider(...).burstCenters, setCenter: setBurstCenter, clearCenter: clearBurstCenter` to the existing `createRunCandidateApi({ ... })` argument, and a `Hooks.once("ready", () => safeRegister("burstCenterCleanup", () => Hooks.on("deleteCombat", (combat) => { try { clearBurstCenter(combat?.id); } catch { /* never breaks the other deleteCombat hooks */ } })))` line.
- [ ] **Step 4: Run** `tests/scratch-run-candidate.test.mjs tests/scratch-burst-center.test.mjs tests/scratch-burst-centers.test.mjs tests/scratch-burst-center-wiring.test.mjs` (the wiring test is a source pin of the two `module.mjs` lines plus no `game` read at load) and the ~31 scan guards through the flock. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4483): centerId on runCandidate`.

### Task 4: Docs

**Files:** Modify `docs/architecture.md`.

- [ ] **Step 1: Update** with the `update-architecture-docs` skill: a `#4483` paragraph after the latest scratch entry (the two new files and who imports them: `scratch-burst-center.mjs` imports nothing and is imported by `combat-agent-loop.mjs` and `module.mjs`; `scratch-burst-centers.mjs` by `module.mjs` only; never `dungeon-combat.mjs`; the one seam; `areaSpellPlacementsFor` and `burstPlacementsFor` exports) and both files in `GROUPS`. Do not edit the generated graph block or `docs/dungeon-combat-clusters.md`.
- [ ] **Step 2: Run** the architecture-docs guards (`grep -ln "architecture.md" tests/*.test.mjs`) and the module-load guard through the flock. Expected: PASS.
- [ ] **Step 3: Commit** `docs(#4483): architecture for the burst centre option`.

## Gate

- All targeted tests and the scan guards pass; `test` is green.
- **Ops-verifier live check** (scratch scene, `noRewards`, `holdAi`; never the worker): with the Fangwood clone at its turn, a 1-HP victim and a 2-segment troop in range, `runCandidate` of Hail of Thorns with `centerId` = the victim runs the real burst, the victim drops to 0 through the real damage seam, and "Thus Always to Tyrants" returns one entry per caught troop segment (#4431 item 8); the same call with no `centerId` behaves as before; a bad `centerId` refuses with the legal list.
- Deployment impact: code module only. Architecture impact: Task 4.

## Self-review

- **Spec coverage:** design 1 (centre replaced, recompute) -> Tasks 1-3; 2 (legal centres, ally allowed and reported, refusal with list) -> Tasks 2-3; 3 (supported set, refusal otherwise, one seam) -> Task 1 seam plus Task 2 (c); 4 (guards unchanged, checked before anything runs) -> Task 3 (a); 5 (result) -> Task 3 (b); tests list -> Tasks 1-3.
- **Departure from the spec:** it asks for "one seam per supported executor". One seam suffices: `applyAgentDecision`'s candidate lookup, because `castArea` and `castAreaTier` executors read the candidate's `centerId`/`affectedIds` as given and the basic burst executor re-places from `targetId`; Task 1 Step 1 re-checks this against the code and adds any field the patch lacks. The reason there is no edit-in-place: the pending turn is rebuilt on every `applyAgentDecision`, so a mutated pick would be lost.
- **Calls made here:** `castAreaTier` is supported only if its placements block can be extracted as cleanly as `castArea`'s (else refused, per the spec); an emanation or cone is refused ("no burst centre"); the override is one-shot and cleared in `finally`.
- **Type consistency:** `setBurstCenter`/`clearBurstCenter`/`withBurstCenter`, `burstCenters`, `burstPlacementsFor`, `areaSpellPlacementsFor` and `areaPatchOf` are named once and used the same everywhere.
