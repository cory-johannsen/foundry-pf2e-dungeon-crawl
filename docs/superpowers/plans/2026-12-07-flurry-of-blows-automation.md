# Flurry of Blows Automation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A human Monk's Flurry of Blows feat card rolls both unarmed Strikes at the one targeted enemy (second at the next MAP step, damage applied once, combined for resistances and weaknesses), and an AI-controlled Monk is offered Flurry as a candidate; one action is charged, one flourish per turn.

**Architecture:** Player side mirrors Defensive Advance: `scripts/flurry-of-blows-logic.mjs` (pure predicates and selection) and `scripts/flurry-of-blows.mjs` (Foundry glue, `registerFlurryOfBlowsHooks` called from `scripts/module.mjs` via `safeRegister`), reusing `defensive-advance-logic.mjs` helpers (`resolveTargetToken`, `validateTarget`, `pickMeleeStrike`-style selection, `mapVariantIndex`, `degreeToOutcome`, `logHasMessage`) and `strike-damage.mjs`'s `rollStrikeDamage`. AI side adds one grammar shape to `scripts/feat-action-shapes.mjs` and one executor in `scripts/dungeon-combat.mjs` built on the #978 `executeMultiStrikeVariant` pattern.

**Tech Stack:** Foundry v14 / pf2e, `pf2e-auto-action-tracker` 0.19.1, vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-flurry-of-blows-automation-design.md`

## Global Constraints

- Player gate (all must hold, else do nothing): the card is the Flurry of Blows feat card (`flags.pf2e.origin.type` `feat`/`action` with `origin:item:slug:flurry-of-blows` in `rollOptions`, no `pf2e.context`), authored by the current user, from the current, non-defeated, non-`agentControlled` combatant of a started module combat.
- Exactly one targeted token that is hostile (`areHostile`), in the combat, not defeated and not the actor itself; else a localized notice (`PF2EDC.Dungeon.Combat.Flurry.*`) and nothing is rolled.
- Strike: the highest-modifier ready unarmed melee Strike in reach of the target; none gives a notice. Two Strikes through the pf2e pipeline at MAP variant `mapVariantIndex(log)` and `+1` (the second at the next step, no extra penalty; both count toward later MAP). If the first Strike defeats the target the second is not rolled.
- Damage: each hit rolls damage through the player's own chat message via `rollStrikeDamage` so `handleManualStrikeDamage` (Shield Block, critical deck) applies it once. When BOTH Strikes hit the same creature the two damages are combined so resistances and weaknesses apply once to the total, never once per Strike (the Review Focus test pins this). The mechanism is the builder's, found by the spike in Task 1 Step 1 and recorded in a comment atop `flurry-of-blows.mjs`; if no safe mechanism exists, STOP and raise it on #1718 rather than ship double resistance.
- Flourish limit: a second flourish-trait action in the same turn is refused with a notice. First check whether a shared limit exists (the tracker's log, or `agent-candidates.mjs` `flourishUsed` for AI); reuse it if so, otherwise count flourish-trait feat cards in the combatant's tracker log for the turn.
- Action cost: charged by the tracker's own `flurry-of-blows` entry (children: Strike, 1 to 2 occurrences; modifiers `combineDamage`, `manualFinish`); no corrective log edit. A pinned contract test asserts the tracker still has that entry (model on `tests/defensive-advance-contract.test.mjs`).
- No step throws into a hook: failures log once with the `pf2e-dungeon-crawl | #1718:` prefix and leave the player able to finish by hand.
- AI: the grammar learns the sentence "Make two unarmed Strikes." (plus the unchanged "If both hit the same creature, combine their damage ..." and "Apply your multiple attack penalty ..." sentences, treated as known flavor for this shape); the candidate is offered only when an unarmed Strike is ready and in reach and the turn's flourish is unspent; the executor rolls both Strikes at one target at `mapIncrement` and `mapIncrement + 1` (no extra penalty), applies combined damage by the same mechanism as the player path, and sets `flourishUsed`.
- `tests/fixtures/targeted-feat-action-audit.json`: both Flurry of Blows rows (action pack and class feature) change from `notOffered` to offered via the audit's own regenerate flag; review the diff to ensure ONLY those two rows (and any offered-count totals) change. If other audit fixtures that this shape touches change, list them in the PR.
- Out of scope: two different targets (#1720, blocked on this), feats that trigger on Flurry, Stunning Fist changes, other flourish feats, riders triggered by Flurry.
- Patch bump `module.json` above `origin/main`'s at merge. Architecture impact: new `scripts/flurry-of-blows.mjs` and `scripts/flurry-of-blows-logic.mjs` imported from `scripts/module.mjs`, plus a `feat-action-shapes.mjs` grammar change; Task 3 runs `update-architecture-docs` and refreshes `docs/architecture.md`. Deployment impact: none (nothing under `tools/agent-service/`).
- A live check applies: after merge the worker moves #1718 to `verification` (remove `in progress`/`claimed`, keep open, merge with explicit `--subject/--body` and only "Refs #1718"), asking the owner to confirm in a live world: Flurry against a target in reach, one out of reach, and after a prior attack; one action charged, MAP correct on both Strikes, one combined resistance.

## Review Focus

- A target with resistance 5 to physical takes the combined total minus 5 once, not each hit minus 5 (Task 1 pure test and Task 2 test).
- Flurry with no target, two targets, an ally, a defeated target or self does nothing but notify (Task 1/2 tests).
- Flurry when a flourish was already used this turn is refused (Task 1 test).
- The first Strike killing the target skips the second (Task 2 test).
- An AI Monk with no unarmed Strike, or with the target out of reach, is not offered Flurry (Task 3 test).

---

### Task 1: Pure logic

**Files:**
- Create: `scripts/flurry-of-blows-logic.mjs`, `tests/flurry-of-blows-logic.test.mjs`, `tests/flurry-of-blows-contract.test.mjs`

**Interfaces:**
- Produces: `FLURRY_SLUG = "flurry-of-blows"`; `isFlurryMessage(message): boolean`; `validateFlurryTarget({ targets, actorTokenId, combat, hostile }): { ok: true, token } | { ok: false, reason: "none" | "multiple" | "self" | "notHostile" | "notInCombat" | "defeated" }`; `pickUnarmedStrike(actions, distanceSquares, { reachOf, isUnarmedMelee }): action | null` (highest modifier among ready unarmed melee Strikes in reach); `flurryVariants(log): [number, number]` (`mapVariantIndex(log)` and `+1`); `flourishAlreadyUsed(log, round): boolean`; `combineHits(hits): Array<{ type, total }>` (sums same-type damage instances of two hits) and `applyResistancesOnce(combined, { resistances, weaknesses }): number` (one subtraction per damage type on the combined total).

- [ ] **Step 1: Spike (no code committed):** in a live world or the pf2e source available, determine how to apply two Strikes' damage as one pool through the existing manual-damage path (a single combined `DamageRoll`/message, or deferring the second hit's application); record the finding as a comment block atop `flurry-of-blows.mjs` in Task 2.
- [ ] **Step 2: Write failing tests**: `isFlurryMessage` true for the feat card, false for a strike roll or a different feat; `validateFlurryTarget` for each reason; `pickUnarmedStrike` picks the higher modifier, ignores armed and out-of-reach strikes, null when none; `flurryVariants` `[0,1]` fresh, `[1,2]` after one attack, `[2,3]` after two; `flourishAlreadyUsed` true when a flourish-trait entry is in the turn's log; `combineHits` plus `applyResistancesOnce` with resistance 5 to physical on two 6-damage slashing hits is `12 - 5 = 7` (not 2); the contract test asserts the installed tracker library still has a `flurry-of-blows` entry with `combineDamage` (skip with a clear message when the tracker is not installed, as the existing contract test does).
- [ ] **Step 3: Run** `npx vitest run tests/flurry-of-blows-logic.test.mjs tests/flurry-of-blows-contract.test.mjs` — Expected: FAIL.
- [ ] **Step 4: Implement** the exports in `scripts/flurry-of-blows-logic.mjs`, reusing `defensive-advance-logic.mjs` helpers rather than copying them.
- [ ] **Step 5: Run** the tests — Expected: PASS. Commit `git add scripts/flurry-of-blows-logic.mjs tests && git commit -m "#1718: flurry of blows logic"`

### Task 2: Player automation

**Files:**
- Create: `scripts/flurry-of-blows.mjs`, `tests/flurry-of-blows.test.mjs`
- Modify: `scripts/module.mjs` (import + `safeRegister("registerFlurryOfBlowsHooks", ...)`), `lang/en.json` (`PF2EDC.Dungeon.Combat.Flurry.NoTarget`, `.MultipleTargets`, `.NotHostile`, `.NoStrike`, `.FlourishUsed`)

**Interfaces:**
- Consumes: Task 1 exports; `waitForTrackerLog`, `withDialogsSuppressed`, `defaultDeps` shape from `scripts/defensive-advance.mjs`.
- Produces: `onFlurryCard(message, deps = {}): Promise<void>` and `registerFlurryOfBlowsHooks(hooks = globalThis.Hooks)` (hooks `createChatMessage`).

- [ ] **Step 1: Write failing tests** with injected deps (modelled on `tests/defensive-advance.test.mjs`): a valid card from the active human combatant with one hostile target in reach rolls two Strikes at variants `[v, v+1]` and calls damage once per hit; both-hit applies combined damage once (resistance once); first Strike kills target so only one Strike rolls; each gate failure (not author, agentControlled, not current combatant, defeated, no target, two targets, ally, no unarmed strike, flourish already used) rolls nothing and notifies where specified; a thrown strike error is logged once and does not escape.
- [ ] **Step 2: Run** `npx vitest run tests/flurry-of-blows.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** `onFlurryCard` following `onDefensiveAdviceCard`: gates, `waitForTrackerLog` for the card, resolve target and Strike, `withDialogsSuppressed` around the two rolls, damage via `rollStrikeDamage` through the combine mechanism recorded in Task 1's spike.
- [ ] **Step 4: Run** `npx vitest run tests/flurry-of-blows.test.mjs tests/defensive-advance.test.mjs` — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts lang tests && git commit -m "#1718: player Flurry of Blows"`

### Task 3: AI grammar and executor, audit fixture, docs

**Files:**
- Modify: `scripts/feat-action-shapes.mjs` (new recognizer for "Make two unarmed Strikes."), `scripts/dungeon-combat.mjs` (executor registered beside `multiStrikeVariant`; candidate gating with `flourishUsed`), `tests/targeted-feat-actions.test.mjs` or the feat-action vocabulary/execution tests (add cases), `tests/fixtures/targeted-feat-action-audit.json` (regenerated), `docs/architecture.md` (via `update-architecture-docs`), `module.json`

**Interfaces:**
- Consumes: Task 1's `combineHits`/`applyResistancesOnce` and the Task 2 combine mechanism.
- Produces: descriptor `{ shape: "twoUnarmedStrikes", params: { count: 2 } }` from `parseTargetedFeat`/`explainTargetedFeat` for both Flurry of Blows items; an executor `executeTwoUnarmedStrikes(combat, combatant, item, descriptor, targets)` returning the same `{ attacks, strikeRecords, results, gmLines }` shape as `executeMultiStrikeVariant`.

- [ ] **Step 1: Write failing tests**: grammar offers Flurry (descriptor above) for both audit item descriptions; a Monk with a ready unarmed Strike in reach gets a candidate with the target; no unarmed Strike or target out of reach gives none; `flourishUsed` hides it; executor rolls two Strikes at `mapIncrement` and `mapIncrement + 1`, applies combined damage once, and marks `flourishUsed`.
- [ ] **Step 2: Run** `npx vitest run tests/targeted-feat-actions.test.mjs tests/dungeon-combat-targeted-feat-execution.test.mjs tests/dungeon-combat-targeted-feat-vocabulary.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the recognizer and executor; regenerate the audit fixture with its existing regenerate flag and confirm the diff is limited as in Global Constraints.
- [ ] **Step 4: Run** `npx vitest run` — Expected: PASS (full suite).
- [ ] **Step 5: Run the `update-architecture-docs` skill**, bump `module.json` (patch) after re-reading `origin/main`'s, then commit `git add -A scripts tests lang docs module.json && git commit -m "#1718: AI Flurry of Blows"`

### Planner decisions (spec was silent)

- The combine mechanism is gated by a spike with a hard stop (no double resistance, ever) rather than a prescribed implementation.
- The AI shape is named `twoUnarmedStrikes` with its own small executor (not an overload of `multiStrikeVariant`, which belongs to the NPC strike grammar) but copies its MAP rule and result shape.
- Typo guard: the hooks registration function is named `registerFlurryOfBlowsHooks` everywhere.
