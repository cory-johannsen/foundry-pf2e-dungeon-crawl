# A Complex Hazard With No Combat Running Starts One Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a complex hazard's reaction fires on a dungeon scene with no module combat (Blood Drain, #4187's live check), the module starts a combat of the party and the hazard and rolls the hazard's Stealth initiative, instead of whispering "add it to the combat by hand".

**Architecture:** `joinOrNote` (`scripts/hazard-reaction-runtime.mjs` ~89) gets one new branch: when `svc.join` answers `reason: "noCombat"`, it calls a new injected `svc.startCombat(scene, hazardToken)` and then joins again. The start logic is a new leaf `scripts/hazard-start-combat.mjs` (guards, a hazard-specific encounter flag, a per-scene in-flight set) whose collaborator `startCombat` is injected from `module.mjs` (`startCombatEntry`'s core, no import of `dungeon-combat.mjs`, #2388).

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-complex-hazard-starts-combat-design.md` (#4308, PR #4311).

## Global Constraints

- Rule (GM Core p. 98, read by the specifier): a complex hazard's reaction may start the encounter; it first performs its initial reaction, the PCs roll initiative if not yet in encounter mode, and the hazard rolls initiative with its Stealth modifier. The combat starts AFTER the reaction resolved (the branch sits where `joinOrNote` already runs, after `svc.trigger`).
- Guards (all in the leaf, checked before anything is created; any failure leaves today's by-hand note): complex hazards only (`isComplexHazard`; a simple hazard answers `reason: "simple"` and never reaches the branch); once per hazard (the existing `|initiative` and `|initiativeNote` latches, plus a new `|start` latch written BEFORE the combat is created); never a second combat: no combat of ANY kind on the scene (`game.combats` with `scene.id`), a module combat is joined by the existing path, a non-module combat keeps the note; only a scene the module runs as a dungeon (`getRunState(scene.id)` truthy, which `handleHazardRoomEntry` already requires, and which a held scratch `zz` scene has through `startDungeon`); an ordinary map keeps the note; a per-scene in-flight set so two hazards firing together create one combat.
- The combat is party plus hazard only: `startCombat(scene, "encounterId", "hazard:<hazard token id>", {})` (`combat-death-and-movement.mjs` ~68). No token carries that value, so `combatantTokens` (`combat-leaves.mjs` ~185) yields the party's tokens only; the hazard joins through `joinHazard` (`hazard-turn.mjs` ~45) right after, with its Stealth initiative (#2664). `moduleCombatOn` and `isModuleCombat` accept an `encounterId` flag, so every later hazard sees this combat. Other monsters of the room are NOT pulled in (spec: the party and the hazard).
- Combat end (read at planning): `combatSideStatus` (`combat-leaves.mjs` ~332) ignores hazard combatants and sets `hostilesDefeated` only when the hostile group is non-empty and all defeated, so a party-plus-hazard combat does not end as it starts; it ends on a party defeat or when the GM ends it. Task 1 confirms by reading `autoResolveIfDecided`/`resolveCombat` for an `encounterId` combat with no hostile combatant (XP and loot paths, the `hazardCombatant` removal on deactivation) and records it; if it is NOT safe, the by-hand note stays, no code ships, and the limit is recorded on #4308.
- Blood Drain's one-minute auto-deactivation and one-hour reset stay with the existing reset vocabulary (#2749); this plan adds no timer and does not end the combat on deactivation (the GM ends it).
- `scripts/dungeon-combat.mjs` is not edited (#2388). New `module.mjs` lines read no `game` at load (module-load test). Never throws out of the reaction: failures log `#4308` and fall back to the note. Foundry 14 only; agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Hazard token / actor | an unlinked token with flags `trapHazard` and `dungeonSlot` (room id); `actor.type === "hazard"`, `system.details.isComplex === true` | `hazard-reaction-runtime.mjs`, `hazard-turn.mjs` |
| Run state | `getRunState(scene.id)` object (`seed`, `layoutPositionByRoomId`, `aiControlledActorIds`, ...) or undefined | `dungeon-runner.mjs` |
| Combats on a scene | `game.combats` Collection; `combat.scene.id`; flags `dungeonSlot`/`encounterId` mark a module combat | `moduleCombatOn` (`hazard-turn.mjs`) |
| Join result | `joinHazard -> { joined, combatantId?, reason?: "simple"\|"noCombat"\|"already" }` | `hazard-turn.mjs` |
| Latches | hazard actor flag `hazardLatch` map: `<key>|initiative`, `<key>|initiativeNote` | `hazard-reaction-runtime.mjs` ~89 |
| Start | `startCombat(scene, flagKey, flagValue, opts) -> Combat | null` (null when no token is eligible) | `combat-death-and-movement.mjs` |

Fixtures use these live shapes (an unlinked hazard token on a scene with a run state, a combats Collection) plus a compendium-shaped hazard actor without the module flags.

## Review Focus

- A complex hazard with no combat on a dungeon scene starts one with the party and the hazard, once (Task 2).
- A simple hazard never starts a combat (Task 2).
- An existing module combat is joined, not duplicated; a non-module combat on the scene keeps the note (Task 2).
- An ordinary scene with no run state gets the note; a held scratch `zz` scene starts one (Task 2).
- Two hazards firing at once on one scene create one combat (Task 2).
- The party-plus-hazard combat is not resolved as victory or defeat right after it starts (Task 1 read, Task 2 test).

## File Structure

- Create `scripts/hazard-start-combat.mjs`: `startHazardCombat(scene, hazardToken, deps)`, `setHazardCombatStarter(fn)` seam.
- Modify `scripts/hazard-reaction-runtime.mjs`: `services()` gains `startCombat`; `joinOrNote` calls it on `noCombat`.
- Modify `scripts/module.mjs`: one seam-setter line (no `game` read at load).
- Modify `docs/architecture.md` and `GROUPS` (`update-architecture-docs`).
- Tests: `tests/hazard-start-combat.test.mjs`.

### Task 1: Read (no code): combat end for a party-plus-hazard combat, and the start path

- [ ] **Step 1:** Read `autoResolveIfDecided`, `combatSideStatus`, `resolveCombat` and `resolveCombatInner` (`combat-base-reactions.mjs` ~111, ~131) for an `encounterId` combat whose only combatants are party members and a hazard: confirm it does not resolve while the party stands, that nothing pays XP/loot or deletes the hazard token (`isHazardCombatant`, `combat-base-reactions.mjs` ~156), and what happens at party defeat and when the GM ends it (the hazard combatant is removed, the token stays). Record the verdict as a comment on #4308 (safe / not safe, with the lines read). Not safe: stop and tell the dispatcher; no further task runs.
- [ ] **Step 2:** Read `startCombat` for the party-only start: the initiative path (`partitionInitiativeRollers`: with a connected owning player the party's initiative waits and `awaitingInitiative` is set; GM-less it auto-rolls) and what `joinHazard`'s `combat.rollInitiative` does on a combat that has not started. Record whether the hazard should join before or after `awaitingInitiative` resolves; the plan's default is: join right after `startCombat` returns, in both paths.

### Task 2: The start leaf and the branch

**Files:**
- Create: `scripts/hazard-start-combat.mjs`
- Modify: `scripts/hazard-reaction-runtime.mjs`, `scripts/module.mjs`, `docs/architecture.md`
- Test: `tests/hazard-start-combat.test.mjs`

**Interfaces:**
- Produces: `startHazardCombat(scene, hazardToken, deps = {}): Promise<{ started: boolean, combat?, reason?: "simple"|"exists"|"notDungeon"|"busy"|"noEligible"|"failed" }>` with `deps = { getRunState, combatsOn(scene), startCombat(scene, flagKey, flagValue, opts) }`; `setHazardCombatStarter(fn)` sets the production `startCombat`; in `hazard-reaction-runtime.mjs`, `services(deps).startCombat = deps.startCombat ?? ((scene, token) => startHazardCombat(scene, token))`.

- [ ] **Step 1: Write the failing tests:** `startHazardCombat`: a complex hazard on a scene with a run state and no combat calls `startCombat(scene, "encounterId", "hazard:<id>", {})` once and returns `started: true`; a simple hazard, a scene with any combat (module or not), a scene with no run state, and a second concurrent call for the same scene each return the named reason with `startCombat` never called (the concurrent call counted once); `startCombat` resolving null gives `noEligible` and a throw gives `failed` (logged `#4308`), never a rejection. In `joinOrNote`: with `reason: "noCombat"` the runtime starts the combat, joins the hazard to it and latches `|initiative` (the note is NOT whispered); a failed start whispers the existing `InitiativeNote` once; `already` and `simple` are unchanged; the `|start` latch is written before `startCombat` runs and a second firing never starts another; a held scratch `zz` scene (a run state) starts one; after the start the combat is a module combat (`moduleCombatOn` finds it) with only party combatants plus the hazard, and `combatSideStatus` reports neither side defeated.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-start-combat.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the leaf and the branch; in `module.mjs` add `setHazardCombatStarter((scene, flagKey, flagValue, opts) => startCombatFor4184(scene, flagKey, flagValue, opts))` beside the other seam setters (`startCombatFor4184` is the production `startCombat` already imported there, line ~167), read-free at load.
- [ ] **Step 4: Docs.** Run `update-architecture-docs`: `hazard-start-combat.mjs` (imports `hazard-turn.mjs` and `dungeon-runner.mjs`; imported by `hazard-reaction-runtime.mjs`, set from `module.mjs`) in the prose and `GROUPS`; do not edit the generated graph.
- [ ] **Step 5: Run** the new test, `tests/hazard-reaction*.test.mjs`, `tests/hazard-turn*.test.mjs`, `tests/combat-side-status*.test.mjs` (or the test that covers `combatSideStatus`), `tests/combat-module-cycles.test.mjs`, `tests/module-load-safety.test.mjs`, the source-pin tests that read `module.mjs` or `hazard-reaction-runtime.mjs` (`grep -ln "readFileSync" tests/*.test.mjs` naming them) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4308): a complex hazard that fires with no combat starts one`.

## Gate

- All the test files above pass; the cycle test, module-load test, source-pin tests and scan guards pass.
- **Architecture impact:** one new leaf (`hazard-start-combat.mjs`) with edges to `hazard-turn.mjs` and `dungeon-runner.mjs`; Task 2 Step 4 updates the prose and `GROUPS`.
- **Deployment impact:** `scripts/` changes, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4308, stays open").
- **Live check (ops-verifier, scratch scope; owner confirmation, uses the scratch dungeon with Blood Drain's room and `holdAi`):** a Party member enters Blood Drain's room with no combat: the reaction fires, a combat of the party and the hazard exists (the hazard's Stealth initiative shown) and no "add it by hand" note; entering again does not start a second; on an ordinary map the note appears. Delete only the recorded ids afterwards.

## Self-review

- **Spec coverage:** start after the reaction resolves, reusing the existing encounter-start and the #2664 join (Architecture, Task 2); complex only, once via latch, never a second combat, dungeon or held scratch scenes only (Constraints, Task 2 tests); combat end read first with the note as the fallback (Task 1, Constraints); Blood Drain's timing left to #2749 (Constraints); tests as listed.
- **Decisions beyond the spec:** the combat is flagged `encounterId = "hazard:<token id>"` so only the party enters (the room's monsters are not pulled in); a non-module combat on the scene keeps the note; the combat is not ended automatically when the hazard deactivates (the GM ends it); the start is injected through a seam so the leaf never imports the combat core.
- **Type consistency:** `startHazardCombat`, `setHazardCombatStarter`, the reason strings and the `|start` latch key are named the same throughout.
- **Proportion:** two tasks (a read, then the leaf and branch).
