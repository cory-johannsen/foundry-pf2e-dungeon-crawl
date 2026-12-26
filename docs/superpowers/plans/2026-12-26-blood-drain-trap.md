# The Blood Drain Trap Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Blood Drain trap runs: a living creature entering its room triggers Drain Blood (every living creature in the room makes a Fortitude DC 26 save and takes 2d6+8 void damage by degree, drained +1 on a failure), the hazard then joins combat with its Stealth initiative, and on its turn the routine repeats the save.

**Architecture:** A new reaction resolve kind `areaSave` (`HAZARD_RESOLVE_KINDS`, `hazard-reactions.mjs:17`) that carries a routine-style `save` step and runs it through the routine save executor (`hazard-routine-save.mjs`, so damage, basic-save multipliers and `increaseConditions` are one code path); a `living: true` field on a `save` step; `handleHazardRoomEntry` (`hazard-reaction-runtime.mjs:388`) resolves `areaSave` for an `entersRoom` row; the hazard joins combat through the existing `joinOrNote`; one reaction row `drain-blood` and one routine row "Blood Drain".

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-blood-drain-trap-design.md` (Refs #2749, #2370, #2023, #2664, #2311).

**Depends on:** nothing unmerged (#2664 closed; #2311 `entersRoom` and the routine save step are on `main`).

## Global Constraints

- **Rules text (pack, `shades-of-blood-bestiary/book-3-to-blot-out-the-sun/blood-drain.json`, level 6, magical, trap; complex hazard, Stealth initiative +15):** Reaction Drain Blood, trigger "A living creature enters the room of their own accord": "All living creatures in the room are dealt (2d6+8) void damage (basic Fortitude DC 26). On a failure, a creature increases the value of their drained condition by 1. The trap then rolls initiative." Routine (1 action): the same damage and save to all living creatures in the room. Reset: "automatically deactivates after 1 minute. It resets in 1 hour." Disable: Thievery DC 26, Religion DC 24, Dispel Magic (stays with the GM).
- **`areaSave` resolve kind:** `resolve: { kind: "areaSave", save: <routine-style save step> }`; the validator (`hazard-reactions.mjs`) accepts it only with the `entersRoom` trigger and requires the `save` step shape the routine validator accepts; row `drain-blood`: Fortitude DC 26, `2d6+8` void, failure `increaseConditions: ["drained"]`. A critical failure is a failure (also drained +1, no second increase; the basic save already doubles damage): the specifier's reading, flagged for the owner in the PR body.
- **`living: true` on a save step:** excludes constructs, undead and other non-living creatures from `hazardArea` targets. Reuse the module's existing test (Task 1 names it: `isLivingActor` of `npc-blood-drain-apply.mjs` / `npc-reactions-death.mjs`, and the entry handler's own `actor.modeOfBeing === "living"`); never a third copy.
- **Join to combat (found in the code):** `joinOrNote(entry, { hazardToken, hazardActor, scene }, svc)` already exists in `hazard-reaction-runtime.mjs` and `fireDegreeSave` and the Dance of Death Prelude call it after resolving; the `areaSave` branch calls the same function once, so no new join code is written. Task 1 confirms whether it needs a combat to exist (it may start one).
- **Routine row** "Blood Drain" in `data/hazard-routines.json`: one `save` step, `targets: "hazardArea"`, `living: true`, same save, damage and `increaseConditions`, run on the hazard's initiative by the existing runner.
- **One-minute deactivation / one-hour reset:** left to the existing reset and room-state vocabulary (`hazard-reset.mjs`, `hazard-room-state.mjs`; the 2026-12-21 self-repair-reset and room-state designs). If Task 1 finds it cannot express "deactivates after 1 minute", the card carries a GM note.
- **Left out:** "of their own accord" (a forced move triggers too, as for Spew Toxins). The existing Spew Toxins row still resolves as a strike. Agents never bump `module.json`. `dungeon-combat.mjs` is not edited. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| hazard token | a token flagged `dungeonSlot` (room id) on a module scene, actor type hazard | hazard-reaction-runtime.mjs:400 |
| reaction row | `{ key, trigger: { kind: "entersRoom" }, resolve: { kind }, ... }` in `data/hazard-reactions.json` | hazard-reactions.mjs |
| routine step | `{ type: "save", targets: "hazardArea", save, dc, damage: { formula, type }, increaseConditions }` | hazard-routine-save.mjs |
| living | `actor.modeOfBeing === "living"` / `isLivingActor(actor)` | hazard-reaction-runtime.mjs:397 |

## Review Focus

- A living creature entering triggers the reaction once (latched per creature); every living creature in the room saves and takes the damage by degree; failure and critical failure raise drained by 1.
- A construct and an undead in the room are untouched; the hazard joins combat once with its initiative; on its turn the routine repeats the save.
- A disabled hazard does nothing; Spew Toxins still resolves as a strike; all existing hazard rows are unchanged.

## File Structure

- Modify `scripts/hazard-reactions.mjs` (kind and validator), `scripts/hazard-reaction-runtime.mjs` (the `areaSave` branch), `scripts/hazard-routine-save.mjs` (`living`, and the exported executor entry the branch calls), `data/hazard-reactions.json`, `data/hazard-routines.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS; tests `tests/hazard-reaction*.test.mjs`, `tests/hazard-routine-save*.test.mjs`, and a new `tests/hazard-blood-drain.test.mjs`.

---

### Task 1: Three reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Name the module's existing "living" test (see above) and where `hazardArea` targets are built (`hazard-routine-save.mjs`, `hazard-area.mjs`); read `joinOrNote` and say whether it needs a combat to exist; read `hazard-reset.mjs` / `hazard-room-state.mjs` and decide whether "deactivates after 1 minute, resets in 1 hour" is expressible (else the GM-note). Read how `runSaveStep` is called by the routine runner so the `areaSave` branch can call it with the entering creature's room as `hazardArea` (note the #3682 immune filter near line 254 and `hazard-immunity.mjs` `immuneToAny` already apply there).

### Task 2: The kind, the living filter and the rows

**Files:** Modify the files above; Test the hazard tests.

**Interfaces:**
- Produces: resolve kind `"areaSave"`; save-step field `living: boolean`; `resolveAreaSave(entry, ctx, svc): Promise<void>` in `hazard-reaction-runtime.mjs`.

- [ ] **Step 1: Write the failing tests** (an unlinked Blood Drain hazard token on a module room with a living creature, a construct and an undead, live-shaped): a living creature entering triggers once; every living creature saves Fortitude DC 26 and takes 2d6+8 void by degree; failure and critical failure raise drained by 1; the construct and undead are untouched; the hazard joins combat once with its initiative; on its turn the routine repeats the save; a disabled hazard does nothing; the validator accepts `areaSave` with `entersRoom` only and rejects it with another trigger or a bad step; the existing Spew Toxins row still resolves as a strike.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-blood-drain.test.mjs tests/hazard-reaction*.test.mjs tests/hazard-routine-save*.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the kind, the `living` filter, the runtime branch (resolve, then `joinOrNote`) and the two data rows (hash-pinned the way the neighbouring rows are: `descriptionHash` computed by a throwaway script from the real item, never typed).
- [ ] **Step 4: Run to verify pass:** the same files, `tests/hazard-*.test.mjs` for the touched modules, the module-load test, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `hazard-reaction-runtime.mjs` imports the routine save executor (check the cycle test), the hazard paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Blood Drain hazard on a scratch room with a living scratch PC, a scratch construct and undead: entering triggers the drain, the living take the damage and drained, the others nothing; the trap joins combat and repeats on its turn.
- [ ] **Step 7: Commit** `git commit -m "feat(#2749): the Blood Drain trap"`.

## Gate

- Targeted tests, the module-load test, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: `areaSave` kind and row (Task 2); `living` (Task 2); the join (existing `joinOrNote`, Task 1 confirms); the routine row (Task 2); the critical-failure reading (flagged); the deactivation/reset (Task 1 decides, GM-note fallback); the eight spec tests (Task 2).
- Found beyond the spec: the join already exists as `joinOrNote` (the spec's "Spew Toxins' initiative is a GM note" is true of that row only); the existing living test is `isLivingActor`.
- Left to code reads at implementation: Task 1's three answers.
- Types: `areaSave`, `living`, `resolveAreaSave`, `joinOrNote` are named the same in every task.
