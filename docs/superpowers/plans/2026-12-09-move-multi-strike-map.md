# Move With Up to N Strikes and the MAP Rule Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Offer the plain "Stride/Fly/Climb and make up to N Strikes at any point during the movement, each against a different target" abilities (about 13 abilities, 20 creatures: Flying Fists, Mauling Rush, Claw Storm, Flying Strafe, Lumbering Swings, ...) with either multiple-attack-penalty rule.

**Architecture:** `plan.strideStrikes` (parsed in `scripts/npc-move-parse.mjs`, #1038) gains `maxStrikes`, `mapRule` (`"deferredIncrease"` | `"normal"`) and `perStride`; Skittering Assault keeps today's behavior (`perStride: true`, `deferredIncrease`). A new `runMoveStrikes` loop in `scripts/npc-move-trailing.mjs` (the existing `runStrideStrikes` is left untouched) handles the whole-movement shape; `executeStrideStrikes` in `scripts/dungeon-combat.mjs` dispatches on `perStride` and computes the per-Strike MAP variant. No new `scripts/` file.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-move-multi-strike-map-design.md` (#1408; builds on #1345, #1038)

## Global Constraints

- Parsing is all-or-nothing (#972): an unrecognized sentence leaves the ability unoffered; the limb must be named; a partially parsed ability is never offered.
- Strides, Flies, Climbs and "Strides or Climbs" use the mover's matching Speed through the existing movement planning (`npcMoveBudget`, `moverSpeedsOf`).
- Total Strikes across the whole movement never exceed `maxStrikes`; no creature is struck twice; fewer reachable targets means fewer Strikes; none means the move alone, as today.
- `deferredIncrease`: every Strike at the pre-ability MAP variant (`mapIncrement`); the caller adds the Strikes made afterwards (existing `result.attacks` behavior). `normal`: each Strike at `mapIncrement + Strikes already made` (variant index, capped at the table's maximum by the existing Strike roller).
- A critical failure ends the movement only where the text says so (`endsOnCritFailure`, existing sentence).
- Skittering Assault's tests and behavior are unchanged. Rider variants (Flying Leap, Heads Will Roll!, Rocketing Strafe, Darting Flurry, Opportune Dodge) stay unoffered (#1898); Dual Pounce's same-target combined damage is not in scope.
- Foundry 14 only. Deployment impact: none. Architecture impact: none (no new file or import edge).
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **Real texts first.** The worker extracts the actual item text for every named ability from the pf2e packs (or the 345-entry slice `tests/fixtures/npc-move-ability-slice.json`) and pins each phrasing in a test; the spec's deferred sentences ("doesn't increase until after all the attacks", "after Flying Fists is complete") and normal sentences ("each attack takes the normal multiple attack penalty", "applies as usual") are the starting set, not a closed list.
- **Skittering is the `perStride` special case.** Its rule stays the existing `stride-strike-each` entry, now writing `{ limb, maxStrikes: null, mapRule: "deferredIncrease", perStride: true, endsOnCritFailure }`. The existing guard `!(plan.repeat >= 2)` (npc-move-parse.mjs:630) applies only when `perStride`.
- **New rules** (RIDER_TABLE entries): one for the "up to N <limb> Strikes at any point during this movement, each against a different target" sentence (count words one..four; "Strikes twice"), one for each MAP sentence form. The MAP sentence is required, so a creature with a Strikes sentence and no MAP sentence is rejected rather than defaulted.
- **Rolling Assault** ("Strides twice") is the builder's finding: if the repeat phrasing parses with the existing `plan.repeat`, it is offered with `perStride: false` and the budget of both Strides; if not, it stays unoffered and the plan notes it in the PR.
- **Already in reach with no steps:** like Skittering today, a movement with an empty route is rejected (`already-in-reach`), so the creature moves first.
- **`runMoveStrikes`** walks the route cell by cell; at each point (start cell, then each step) it strikes the first unstruck, undefeated opponent in preference order that `canStrikeFrom` allows, repeating until `maxStrikes` or no more targets at that point.

## Review Focus

- The same target in reach at two consecutive points: struck once.
- Exactly N and N+1 reachable targets: N Strikes.
- Normal MAP: Strike two uses `mapIncrement + 1`, three uses `+2`; deferred: all use `mapIncrement`, and the turn's MAP afterwards rises by the number made.
- An ability with the Strikes sentence but an unknown MAP sentence, or the limb unnamed: unoffered.
- A critical failure in an ability without the end sentence: movement continues.
- A mover with no Fly or Climb Speed offered a Fly or Climb ability: not offered.
- A disrupted move (reaction) mid-route: no further Strikes.

---

### Task 1: Grammar

**Files:**
- Modify: `scripts/npc-move-parse.mjs` (the `stride-strike-each` entry near line 208, new rider entries beside it, the `plan.repeat` guard near line 630, the summary line near 707, the descriptor default `strideStrikes: null` stays)
- Test: `tests/npc-move-parse.test.mjs` (add), `tests/npc-move-parse-coverage.test.mjs` and `tests/fixtures/npc-move-ability-slice.json` (update `expected` and the 72/8/265 counts for newly offered abilities)

**Interfaces:**
- Produces: `plan.strideStrikes = { limb, maxStrikes: number | null, mapRule: "deferredIncrease" | "normal", perStride: boolean, endsOnCritFailure: boolean }`; the summary text "Fly and Strike up to N targets with <limb>; MAP rises after all of them" (or "normal MAP").

- [ ] **Step 1: Write failing tests** from the real texts: each named plain ability parses to the right `maxStrikes`, `limb`, `mapRule` and move mode (stride/fly/climb); Skittering parses exactly as before plus `perStride: true`; a Strikes sentence with an unknown MAP sentence, an unnamed limb, or an extra unrecognized sentence returns null; the ability slice snapshot lists the newly offered abilities.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-move-parse.test.mjs tests/npc-move-parse-coverage.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the rules and guard change; regenerate the slice `expected` values and counts, keeping every change attributable to a named ability.
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/npc-move-parse.mjs tests
git commit -m "feat: parse move-with-up-to-N-Strikes abilities (Refs #1408)"
```

### Task 2: The `runMoveStrikes` loop and executor dispatch

**Files:**
- Modify: `scripts/npc-move-trailing.mjs` (new exported `runMoveStrikes`), `scripts/dungeon-combat.mjs` (`executeStrideStrikes` near line 15206 dispatches on `plan.strideStrikes.perStride`; the strike callback computes the variant from `mapRule` and Strikes made; planning near line 14466 keeps the ready-Strike check for both shapes)
- Test: `tests/npc-move-trailing.test.mjs` (add), `tests/dungeon-combat-move-multi-strike.test.mjs` (new)

**Interfaces:**
- Produces: `runMoveStrikes({ steps, start, opponents, maxStrikes, endsOnCritFailure }, deps)` with the same deps and return shape as `runStrideStrikes` (`{ attacks, strikeOutcomes, strikeRecords, moveStatus, ended }`) plus `deps.strike(opponent, action, madeSoFar)`.

- [ ] **Step 1: Write failing tests:** caps at `maxStrikes` along one route; never repeats a creature; strikes several different creatures from one point when in reach of several; stops walking after a disruption; critical failure ends only when `endsOnCritFailure`; executor level: deferred MAP passes `mapIncrement` to every Strike and `result.attacks` equals the Strikes made, normal MAP passes `mapIncrement + made`; a Fly ability moves with the Fly Speed budget; Skittering's existing executor tests stay green.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-move-trailing.test.mjs tests/dungeon-combat-move-multi-strike.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** Reuse `walkNpcMoveSteps` and `npcMoveStrikeFrom` as `executeStrideStrikes` does; the riders text reads "N Strikes at <names>" as today.
- [ ] **Step 4: Run to verify pass:** same command plus `npx vitest run tests/dungeon-combat*move*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: execute move-with-N-Strikes with deferred or normal MAP (Refs #1408)"
```

### Task 3: Full suite, version bump, PR

- [ ] **Step 1:** `npx vitest run` Expected: PASS.
- [ ] **Step 2:** Confirm no new `scripts/` file or import edge.
- [ ] **Step 3:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 4: PR.** Body says "Refs #1408" (no closing keyword), lists which named abilities are now offered and whether Rolling Assault parsed. Needs a live check (a flying fists creature, a Flying Strafe creature), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open.
```bash
git add module.json
git commit -m "chore: bump module version for #1408"
```
