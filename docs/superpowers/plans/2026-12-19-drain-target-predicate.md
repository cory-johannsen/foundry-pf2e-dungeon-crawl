# Drain-Target Predicate Extraction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The "helpless victim in reach" test that `drainCandidates` runs inline becomes one reusable predicate that `drainCandidates` and the Requirements gate (`npcSelfRequirementHolds`) both call, with no change to what the drain family offers. This unblocks #1350 (Hydraulic Asphyxiation, Smother, Extract Memory).

**Architecture:** A new `scripts/npc-helpless-target.mjs` holds the pure predicate (`HELPLESS_CONDITIONS`, `isHelplessTarget`, `helplessTargetsInReach`) behind a deps bag, so it imports nothing from the combat core. `drainCandidates` (`combat-leaves-3.mjs` ~2069) swaps its inline `["grabbed","paralyzed","restrained","unconscious"].some(...)` line for `isHelplessTarget`; `npcSelfRequirementHolds` (~999) gains one `helplessTargetInReach` case that calls `helplessTargetsInReach`. No parser change: turning the Requirements text of the three abilities into this predicate is #1350.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** none. The ticket body (#2944) is the design: the owner chose extraction over reusing `drainCandidates` as is (reporter, 2026-12-19). Refs #2944, #1350, #1684.

## Global Constraints

- **Behavior of the drain family must not change.** Same four slugs (`grabbed`, `paralyzed`, `restrained`, `unconscious`), same footprint-aware reach (`pf2eDistanceFeet(user.token, target.token, gridSize, gridDistanceFt) <= npcMeleeReachFeet(user.actor)`), opponents only (`combatantOpponents`), defeated and actor-less combatants dropped, never a willing target. The `bleeding` and `lastFangsStrike` rules and the sort order stay in `drainCandidates` untouched.
- **Willing creatures (the ticket's rule check).** The pack text of Extract Memory is the only one of the three that says "or willing": "The target creature must be Grabbed, Paralyzed, Restrained, Unconscious, or willing". Nothing in the live data says a creature is willing (no condition, flag or roll option), and `combatantOpponents` excludes allies, so a willing creature would be an ally the module would have to be told about. This plan therefore adds **no** willing support: the predicate is the helpless-opponent subset, which never offers Extract Memory where the text forbids it and only withholds it from a willing ally (an owner-review point; #1350 decides whether to add an owner-marked willing signal).
- **New code goes outside `dungeon-combat.mjs`** (#2388) and outside `combat-leaves-3.mjs` except two call-through lines there. Follow `.claude/skills/extract-combat-cluster`: no upward imports (the module takes its dependencies as arguments), refresh `docs/architecture.md`.
- **Live shapes** are in the table below. Runtime change (`scripts/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2944, stays open; #1350 is unblocked when this merges (its **Depends on:** line names #2944).

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| condition on an actor | embedded condition item, `system.slug` | `actor.conditions` iterable of `ConditionPF2e` with `.slug`; `actorHasCondition(actor, slug)` (combat core helper) reads it. The fixtures use a live-shaped `conditions` array of `{ slug }` and a `Set`-free collection, plus the compendium-shaped `itemTypes.condition` item list |
| reach | NPC `system.attributes.reach` | `npcMeleeReachFeet(actor)` number (feet), as `drainCandidates` reads it |
| distance | n/a | `pf2eDistanceFeet(tokenA, tokenB, gridSize, gridDistanceFt)` footprint-aware, edge to edge; `combat.scene.grid.size`/`.distance` numbers |
| opponents | n/a | `combatantOpponents(combat, combatant)` returns combatants with `.actor`, `.token`, `.isDefeated` |

Type branches: each of the four conditions alone; none; a non-helpless condition (`prone`, `frightened`); a defeated or actor-less combatant; in reach, out of reach, at exactly reach; a large creature whose footprint reaches the user.

## Review Focus

- A creature with none of the four conditions is never a target, and a defeated or actor-less combatant never is (Task 1).
- Reach is footprint-aware, not centre to centre; a target exactly at reach counts (Task 1).
- `drainCandidates` returns the same candidates in the same order as before for every existing drain fixture (Task 2).
- The Requirements case answers false with no combat, no combatant or no token, never throws (Task 2).
- A willing ally is not a target (Task 1).

## Wiring-red and mutation requirement

- **Wiring red:** Task 2's wiring test calls `npcSelfRequirementHolds({ type: "helplessTargetInReach" }, actor, [], ctx)` against a real-shaped combat with a Grabbed opponent in reach; it must **fail** while the case is absent (the default branch returns false).
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** dropping `unconscious` from `HELPLESS_CONDITIONS` (Task 1); comparing reach with `<` instead of `<=` (Task 1); letting allies into the pool (Task 1); restoring the inline line in `drainCandidates` with a different slug list (Task 2: the characterization test).

---

### Task 1: The predicate module

**Files:**
- Create: `scripts/npc-helpless-target.mjs`
- Test: `tests/npc-helpless-target.test.mjs`

**Interfaces:**
- Produces: `HELPLESS_CONDITIONS: readonly string[]` (`grabbed`, `paralyzed`, `restrained`, `unconscious`); `isHelplessTarget(actor, hasCondition) -> boolean` (`hasCondition(actor, slug)` injected; false for a missing actor); `helplessTargetsInReach(user, pool, { hasCondition, distanceFeet, reachFeet }) -> combatant[]` (`pool` the caller's opponents; keeps those with an actor, not defeated, helpless and with `distanceFeet(user, target) <= reachFeet`; order preserved).

- [ ] **Step 1: Write the failing tests** with live-shaped and compendium-shaped actors: each of the four conditions alone qualifies; `prone`, `frightened` and no condition do not; an actor-less or defeated combatant is dropped; distance 5 with reach 5 qualifies, 5.01 does not; a Large target whose `distanceFeet` stub returns 5 qualifies where its centre is 10 away; the pool's order is kept; an ally passed in the pool is the caller's concern (the predicate does not look at disposition), so the test for "allies never" lives in Task 2 against `combatantOpponents`. FAIL.
- [ ] **Step 2: Implement** the three exports (pure, no imports from the core).
- [ ] **Step 3: Run:** `npx vitest run tests/npc-helpless-target.test.mjs`. PASS.
- [ ] **Step 4: Commit** (`#2944: helpless-target predicate`).

### Task 2: Call it from both places

**Files:**
- Modify: `scripts/combat-leaves-3.mjs` (**two call-through edits:** in `drainCandidates` ~2085 the `else` branch becomes `pool = pool.filter((c) => isHelplessTarget(c.actor, actorHasCondition));`; in `npcSelfRequirementHolds` ~1100 a new case `case "helplessTargetInReach": return helplessInReachOfCombatant(ctx.combat, ctx.combatantId);` where `helplessInReachOfCombatant` is a small exported function in the same file that reads the combatant, grid and reach exactly as `drainCandidates` does and returns `helplessTargetsInReach(combatant, combatantOpponents(combat, combatant), deps).length > 0`; false when the combat, combatant or its token is missing), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/npc-helpless-target-wiring.test.mjs`; regression `tests/npc-drain-offer.test.mjs`, `tests/npc-drain-execute.test.mjs`, `tests/npc-drain-table.test.mjs`, `tests/npc-drain.test.mjs`, `tests/npc-drain-variants-wiring.test.mjs` unchanged

**Interfaces:**
- Consumes: Task 1 exports; `actorHasCondition`, `combatantOpponents`, `pf2eDistanceFeet`, `npcMeleeReachFeet` already imported in `combat-leaves-3.mjs`.
- Produces: the predicate type `{ type: "helplessTargetInReach" }` for `npcSelfRequirementHolds` (the parser mapping is #1350).

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red): a live-shaped combat with an NPC user, a Grabbed enemy in reach, an unconscious ally in reach, a prone enemy in reach, a Grabbed enemy out of reach; the case is true for the first, false when only the ally, the prone enemy or the out-of-reach enemy exist, false with no combat; and a characterization test that `drainCandidates` for the existing drain slice returns the same ordered `target.id`s as before the change (the expected lists are copied from running the unchanged code once, noted in the test). FAIL on the new case.
- [ ] **Step 2: Make the two edits.**
- [ ] **Step 3: Run:** `npx vitest run tests/npc-helpless-target-wiring.test.mjs tests/npc-helpless-target.test.mjs tests/npc-drain-offer.test.mjs tests/npc-drain-execute.test.mjs tests/npc-drain-table.test.mjs tests/npc-drain.test.mjs tests/npc-drain-variants-wiring.test.mjs` plus the whole-scripts scan guards (`readdirSync(scripts)` tests; the dispatcher's list of about 31, one flock-guarded run), and `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [ ] **Step 4: Mutations** (list above), run once by hand and noted on the ticket.
- [ ] **Step 5: Architecture:** `update-architecture-docs` (one new `scripts/` file, one new import in `combat-leaves-3.mjs`); `docs/architecture.md` changes in this PR.
- [ ] **Step 6: Commit** (`#2944: call the helpless-target predicate from drainCandidates and the Requirements gate`).

---

## Gate

- **Architecture impact:** one new `scripts/` file and an import in `combat-leaves-3.mjs`; Task 2 Step 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` only: world reload, no restart, no `ops` ticket.
- **Verification:** unit and wiring tests plus the unchanged drain suites; no live gate (no behavior change). After merge the dispatcher clears `blocked` on #1350.
- **Owner-review points:** (1) no willing support (see Global Constraints): Extract Memory would be withheld from a willing ally until #1350 adds a signal; (2) the predicate type name `helplessTargetInReach` and that the parser mapping is left to #1350; (3) there is no spec file: the ticket body is the design, per the reporter.
- **Ordering:** none; independent of the other open plans. #1350 follows this one, and #1350 needs its own plan for the parser, the three table rows and the Smother and Hydraulic Asphyxiation predicates (Smother's text is "holds the creature Grabbed or Restrained", a held-creature rule this predicate does not cover).
