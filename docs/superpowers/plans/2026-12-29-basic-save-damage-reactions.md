# applyBasicSaveDamage Offers Enemy Damage Reactions by Default Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Depends on:** PR #4317 (#4305) merged: it adds the opt-in `offerReactions` option to `applyBasicSaveDamage` and wires `executeBasicBurst` (`scripts/npc-basic-burst-execute.mjs` ~268) and its test `tests/npc-basic-burst-reactions.test.mjs`; this plan replaces that flag with the default. #4236's helper (`scripts/damage-reactions.mjs`, with the #4263 `{ iwrAdjustments, plainBypass, onReactionsSkipped }` options) is on `main`. The ticket carries `blocked` until #4317 is on `main`; Task 1 (a read) can start earlier.

**Goal:** `applyBasicSaveDamage` (`scripts/combat-spell-executors.mjs` ~795) offers the damaged creature's damage reactions (Iron Command, Archon's Protection, ...) by default whenever an enemy creature's ability is damaging a creature on the other side, so every AI-cast area spell, aura, emanation and the like does what #4236 meant; callers that must not offer opt out with `reactions: false` and a `dmg-reaction` family marker; the guard test stops accepting the false `wired existing seam` marker.

**Architecture:** The funnel's final `applyDamage` goes through `offerEnemyDamageReactions` when the offer conditions hold (the shape #4317 gave it: `damageActorOf(target) === target.actor`, so a troop segment keeps the plain call), otherwise plain as today. A reviewed inventory (`docs/basic-save-damage-reaction-inventory.md`) classifies each of the ~40 call lines; the guard test reads it.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-basic-save-damage-reactions-design.md` (#4318, PR #4322).

## Global Constraints

- Offer conditions (all required, else plain damage exactly as today): `opts.reactions !== false`; `attacker` is a creature combatant with a combat (`attacker?.combat`, an actor that is not a hazard: `isHazardCombatant` false); `target` is an opposing creature of `attacker` in that combat (`combatantOpponents(combat, attacker)` includes it, which already excludes hazards and honours forces and controlled creatures); `damageActorOf(target) === target.actor` (#4317's troop-segment rule). A same-side, null or self attacker applies plainly. ANY failure inside the helper falls back to one plain `applyDamage` (the helper already does this; damage is never lost).
- The call with the offer: `offerEnemyDamageReactions(attacker.combat, attacker, target, args, undefined, { iwrAdjustments, plainBypass, onReactionsSkipped })` where a caller's `iwrBypass` (the one-shot immunity key, `npc-basic-burst-execute.mjs` ~268) is handed as `iwrAdjustments` the way #4263's bypass grab does (Task 1 Step 3 confirms the key's shape against the helper); the wrapper-down limit is #4294's, unchanged. The marker on the line becomes `// dmg-reaction: wired a basic-save funnel's damage`; the plain branch keeps its own marker with its true family (`// dmg-reaction: helper the plain branch when no reaction is offered`).
- Opt-out: `reactions: false` AND a `// dmg-reaction: <family> <reason>` marker on that caller's line (families `counter`, `persistent`, `hazard`, `self` exist in `tests/damage-reaction-sites-guard.test.mjs` `FAMILIES`). RAW: a reaction needs a creature damaging a creature on the other side, so a caller whose attacker is an enemy creature is wired and the rest are excluded; Strikes are already wired; persistent ticks, traps, hazards and environmental damage stay out (#4236).
- Behaviour change (flagged in the spec): AI-cast area spells and auras now offer Iron Command-style reactions to players and NPC reactors. The offered prompts are the ones #4236 built; no new prompt UI.
- #4317's `offerReactions` flag is removed and its one caller (`executeBasicBurst`) simply keeps working through the default; its test is updated to not pass the flag. `scripts/dungeon-combat.mjs` is not edited (#2388). Source-pin tests that read `combat-spell-executors.mjs` run after edits. Foundry 14 only; agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| `applyBasicSaveDamage` args | `(damageRoll, outcome, target, attacker = null, { bypass, skipIWR, rollOptions, iwrBypass, reactions })`; `target` a combatant with `.actor`, `.token`; `attacker` a combatant (`.combat`) or null | `combat-spell-executors.mjs` ~795 |
| Opposing side | `combatantOpponents(combat, combatant)` -> combatants (excludes hazards; forces via `areHostile`; a controlled creature fights for its controller) | `combat-leaves.mjs` ~665 |
| Troop | `damageActorOf(target)` is a segment actor, not `target.actor`, for a troop segment | #4317 diff |
| Helper | `offerEnemyDamageReactions(combat, attacker, target, args, deps, { iwrAdjustments, plainBypass, onReactionsSkipped })` resolves what `applyDamage` resolves | `damage-reactions.mjs` |
| Call lines | ~44 `applyBasicSaveDamage(` lines across 17 files (listed by `grep -n "applyBasicSaveDamage(" scripts/*.mjs`) | Task 1 |

Fixtures use the live shapes (unlinked tokens, `combat.combatants`, a reactor row) and the real driver for each wired family.

## Review Focus

- A same-side or null attacker, a hazard attacker and a self-target apply plainly with no reaction (Task 2).
- `reactions: false` applies plainly (Task 2).
- A helper failure still applies the damage once (Task 2).
- A troop segment target keeps the plain call (Task 2).
- An unclassified `applyBasicSaveDamage(` caller fails the guard test; a false `wired existing seam` marker fails it (Task 4).
- Each wired family offers a reaction through its real driver (Task 3).

## File Structure

- Modify `scripts/combat-spell-executors.mjs` (the funnel).
- Modify each opt-out caller per the inventory (one line each) and drop `offerReactions: true` from `npc-basic-burst-execute.mjs`.
- Create `docs/basic-save-damage-reaction-inventory.md` (the reviewed table).
- Modify `tests/damage-reaction-sites-guard.test.mjs`; create `tests/basic-save-damage-reactions.test.mjs`; update `tests/npc-basic-burst-reactions.test.mjs`.

### Task 1: The reviewed inventory (read, then a docs file)

- [ ] **Step 1:** List every real caller: `grep -n "applyBasicSaveDamage(" scripts/*.mjs` (excluding comments), plus the dep-injected forms (`deps.applyBasicSaveDamage`, `core.applyBasicSaveDamage`, `applyFullDamage`, `applyBasicSave`, `applyFire` in `module.mjs` ~2250). For each, read the function and decide the family, from who is `attacker` and who `target`: WIRE (an enemy creature's ability damage), `counter` (a Strike's own damage line `combat-spell-executors` ~1154, the Pull Apart rider `combat-strike-executors` ~831, the redirected-spell damage `reaction-intercept` ~554, the feedback lines ~238 and the bond Retaliate line `bond-lifecycle` ~479), `persistent` (the diabolic end-of-turn `diabolic-impalement` ~194), `hazard` (`hazard-routine-room` ~220, `hazard-routine-save` ~191 and ~312, the wall-of-fire hazard-style lines if the attacker is a hazard), `self` (the caster's own damage, `combat-spell-executors` ~251 with a null attacker if it is the caster). The spec's split is a PROPOSAL: do not trust it; the null-attacker lines (`combat-spell-executors` ~251, ~290, ~1260 and any `applyFire` caller) need a read of who is really damaging whom (a null attacker with a real enemy source is a bug to pass the attacker, not an opt-out).
- [ ] **Step 2:** Write the table into `docs/basic-save-damage-reaction-inventory.md`: file, line, function, attacker, target, decision (`wire` or `reactions:false <family>`), one-line reason; a line that needs the attacker passed (a null attacker with a real enemy source) is listed as `wire (pass attacker)` and fixed in Task 3.
- [ ] **Step 3:** Read how a caller's `iwrBypass` (npc-basic-burst, #3329) maps to the helper's `iwrAdjustments` (`damage-reactions.mjs` + `iwr-bypass-damage.mjs`); record the exact mapping the funnel will use, and whether the wrapper-down branch (bypass-only, #4294) applies unchanged. Record the table summary and this mapping on #4318.

### Task 2: The funnel

**Files:**
- Modify: `scripts/combat-spell-executors.mjs`
- Test: `tests/basic-save-damage-reactions.test.mjs`, `tests/npc-basic-burst-reactions.test.mjs`

**Interfaces:**
- Produces: `applyBasicSaveDamage(damageRoll, outcome, target, attacker = null, { bypass, skipIWR, rollOptions, iwrBypass, reactions = true } = {})`; a small pure predicate `offersBasicSaveReactions({ attacker, target, reactions, combatantOpponents, damageActorOf })` exported for the tests.

- [ ] **Step 1: Write the failing tests:** the predicate and the funnel: an enemy creature attacker against an opposing target calls `offerEnemyDamageReactions` once with the built `args` (same keys the plain call carries: `damage`, `token`, `outcome`, `skipIWR`, `rollOptions` as a Set) and the damage lands once; the same-side attacker, a null attacker, a hazard attacker, a self target, a troop segment target and `reactions: false` each call `applyDamage` directly and never the helper; a helper that throws leaves one plain `applyDamage`; `iwrBypass` reaches the helper per Task 1 Step 3; criticalSuccess still skips everything; `beginDamageBy`/`finishDamageBy` and `applyDefeatIfReducedToZero` still run once. `npc-basic-burst-reactions.test.mjs` no longer passes `offerReactions` and still sees its reaction.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/basic-save-damage-reactions.test.mjs tests/npc-basic-burst-reactions.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the funnel (replacing #4317's `offerReactions`) and drop `offerReactions: true` at `npc-basic-burst-execute.mjs` ~268; fix both markers as the Constraints say.
- [ ] **Step 4: Run** the two files, `tests/damage-reaction-sites-guard.test.mjs` (still expected to pass or fail only on the marker text you changed; Task 4 finalises it), the source-pin tests that read `combat-spell-executors.mjs` (`grep -ln "readFileSync" tests/*.test.mjs` naming it). Expected: PASS except the guard test's wired-marker rule, which Task 4 settles.
- [ ] **Step 5: Commit** `fix(#4318): applyBasicSaveDamage offers enemy damage reactions by default`.

### Task 3: The opt-outs and the per-family driver tests

**Files:**
- Modify: each caller the inventory marks `reactions:false` or `wire (pass attacker)`
- Test: `tests/basic-save-damage-reactions.test.mjs` (extend)

- [ ] **Step 1: Write the failing tests:** for each opt-out family one real-caller test that the damage applies with no reaction (Pull Apart rider, the Strike-damage line, the redirected spell, a hazard routine line, the diabolic end-of-turn); for each wired family the real driver (NPC and AI-cast area spell, an aura, an emanation, Constrict, the Pleroma sphere, Wall of Fire, the diabolic impale hit, a mandible and a swarming-bite degree, blood engorged, conflagration walk) offers a reactor's damage reaction once (a reactor row with an Iron Command-type reaction; the helper's seam spy), as #4263's real-driver tests do.
- [ ] **Step 2: Run to verify failure,** same `flock` command on the file. Expected: FAIL.
- [ ] **Step 3: Implement** the one-line `reactions: false` plus `// dmg-reaction: <family> <reason>` marker at each opt-out caller, and pass the attacker where the inventory says so. Dependency-injected callers (`deps.applyBasicSaveDamage`) pass the option through unchanged.
- [ ] **Step 4: Run** the file, the tests of every touched module (`tests/blood-engorged*.test.mjs`, `tests/bond-lifecycle*.test.mjs`, `tests/diabolic-impalement*.test.mjs`, `tests/hazard-routine*.test.mjs`, `tests/mandible-frenzy*.test.mjs`, `tests/npc-aura-save*.test.mjs`, `tests/pleroma*.test.mjs`, `tests/swarming-bites*.test.mjs`, `tests/wall-of-fire*.test.mjs`, `tests/conflagration*.test.mjs`), the source-pin tests naming those files and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `fix(#4318): basic-save damage callers classify themselves`.

### Task 4: The guard test

**Files:**
- Modify: `tests/damage-reaction-sites-guard.test.mjs`

- [ ] **Step 1: Write the failing cases and the rules:** (a) `wired` with reason `existing seam` is valid only when a `resolveAllyProtection(` call sits in the same function or the next 12 lines (Strikes), otherwise "false existing-seam marker"; (b) a new second scan: every `applyBasicSaveDamage(` caller (the call forms from Task 1 Step 1) is either listed in `docs/basic-save-damage-reaction-inventory.md` as `wire` or carries `reactions: false` with a `dmg-reaction` marker on its line; an unclassified caller fails with file and line; a stale inventory row fails too. Negative cases run on in-memory sources (a false seam marker, an unclassified caller, a stale row).
- [ ] **Step 2: Run:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/damage-reaction-sites-guard.test.mjs`. Expected: PASS against the Task 1 table and Task 3's markers.
- [ ] **Step 3: Run** the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 4: Commit** `test(#4318): the guard rejects a false existing-seam marker and unclassified basic-save callers`.

## Gate

- All the test files above pass; the source-pin tests and scan guards pass.
- **Architecture impact:** none expected (no import change: the funnel already imports `damage-reactions.mjs` through #4317); if an edge appears, run `update-architecture-docs`.
- **Deployment impact:** `scripts/` changes, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4318, stays open").
- **Live check (ops-verifier, scratch scope; owner confirmation, the reactor's choice is the verifier's own):** an AI-cast area spell and an NPC aura at a party character holding an Iron Command-type reaction: the prompt is offered and the damage applies once; a hazard routine's damage and a Strike-damage rider offer none.

## Self-review

- **Spec coverage:** offer by default with every failure falling back to plain (Constraints, Task 2); opt-out with `reactions: false` plus a family marker (Constraints, Task 3); RAW per caller (Constraints, Task 1); the reviewed inventory with the null-attacker read (Task 1); the guard test rejecting the false marker and unclassified callers (Task 4); reconciling #4317's flag (Depends on, Task 2); behaviour change flagged (Constraints); tests as listed with real drivers per wired family.
- **Decisions beyond the spec:** the opposing-side test uses `combatantOpponents` (hazards and forces handled there); a troop segment keeps #4317's plain call; the inventory lives in `docs/basic-save-damage-reaction-inventory.md` and the guard reads it (the #4306 pattern); a null attacker with a real enemy source is fixed by passing the attacker, not opted out.
- **Type consistency:** `applyBasicSaveDamage`, the `reactions` option, `offersBasicSaveReactions`, the family names and the inventory file are named the same throughout.
- **Proportion:** four tasks (inventory, funnel, opt-outs, guard).
