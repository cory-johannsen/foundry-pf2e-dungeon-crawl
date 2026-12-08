# Lampad and Hesperid Queen Greater Effects Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the GM notes on the Lampad Queen's and Hesperid Queen's Focus Beauty greater failure with real effects: a visible "confusion intensified" marker for the Lampad; Stunned 1 round, Fleeing for 1 hour and a timed memory-loss marker whose expiry tells the GM for the Hesperid.

**Architecture:** Edits the two reviewed entries in `scripts/npc-aura-linked-abilities.mjs`. Two small additions to the #987 effect vocabulary in `scripts/save-outcome-effects.mjs` (+ `describeOutcomeEffect` in `scripts/npc-save-outcome-parse.mjs`): a generic descriptive `noteMarker` effect, and optional `durationSeconds` / `notifyOnExpiry` on `memoryLoss`. A `deleteItem` listener whispers the GM when a flagged memory-loss marker ends. No change to the matcher, the save executor or the Dryad and Naiad entries.

**Tech Stack:** Foundry VTT v13 module (ESM `.mjs`), vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-queen-greater-effects-design.md` (#1214)

## Global Constraints

- Lampad greater failure: `cond("confused", null, 60)` + `auraMarker(60)` as today, with the GM note replaced by a `noteMarker` named `Confusion intensified: no flat check to recover when damaged`, 60 s. The normal outcome (including its "confused actions never harm her" GM note) is unchanged.
- Hesperid greater failure: `cond("stunned", null, 6)` + `auraMarker(6)` as today, plus `cond("fleeing", null, 3600)`, plus a `memoryLoss` effect `{ kind: "memoryLoss", scope: "targetMemory", durationSeconds: 3600, notifyOnExpiry: true }`; its GM note is replaced by those effects. Approximation recorded in the entry comment: the domain boundary is not modeled, so the creature flees from the queen rather than leaving "her domain".
- `verifiedText` guards, `oncePerTurnPerTarget`, `immuneUntil`, normal outcomes and the other queens are unchanged; the "pending #1214" comments are removed.
- A failed marker or memory effect creation is logged and never blocks the conditions (existing `applyOutcomeEffects` behavior, pinned by a test).
- Every merge bumps `module.json` patch version (fetch first; never reuse a number).

## Deployment impact

None. Module code and fixtures only; no `tools/agent-service/` change, no `ops` ticket. The Hesperid expiry note needs a live look, so the worker moves #1214 to `verification` (open) after merge, merging with explicit `--subject/--body` containing only "Refs #1214".

## Architecture impact

None: no file added and no import changes.

## Planner decisions

- **`noteMarker` effect:** `{ kind: "noteMarker", name, description, durationSeconds }` creates a rule-less, agent-tagged effect via `createTimedEffectFromRules(ctx.combatant, ctx.item, ctx.target, [], durationSeconds, { name, description: "<p>…</p>", flags: hasAgentFlags({ saveOutcome: { kind: "noteMarker" } }) })`; `describeOutcomeEffect` returns the effect's `name` as is.
- **Timed memory loss:** when `effect.durationSeconds` is a number, `applyOne`'s `memoryLoss` case passes it (instead of `null`) to `createTimedEffectFromRules`, tags the flag `saveOutcome: { kind: "memoryLoss", notifyOnExpiry: true }` when `notifyOnExpiry`, does NOT add `agentSelfEffect` (it must outlast combat-end cleanup for its hour, like the existing unlimited memory marker), and the immediate whisper reads "will forget ... when this effect ends in 1 hour" instead of "remove the memory from play". The existing no-duration behavior is unchanged.
- **Expiry note:** `handleMemoryMarkerEnded(item, deps)` (exported from `save-outcome-hooks.mjs`, registered next to the other `deleteItem` hooks in `module.mjs`): for a deleted item whose `flags.pf2e-dungeon-crawl.saveOutcome` is `{ kind: "memoryLoss", notifyOnExpiry: true }`, active GM client only, whispers `"<target> forgets reaching the hesperid queen's domain and everything that happened inside it (the memory marker ended): remove it from play as the story requires."` using the item's parent actor name and origin item name. It cannot tell expiry from a manual delete, so the note says "ended"; a GM who deleted it by hand can ignore it.
- **Audit:** the queen rows of `auraLinkedAuditRows()` and the golden `tests/fixtures/npc-save-ability-audit.json` lose the two replaced greater-failure notes (the Lampad normal-outcome note stays).

## Review Focus

- The Lampad greater failure applies exactly Confused 60 s, the aura marker and the new marker; the normal failure applies no new marker (Task 2 test).
- The Hesperid greater failure applies Stunned 6 s, Fleeing 3600 s, the aura marker and a 3600 s memory marker flagged `notifyOnExpiry`; its normal failure is unchanged (Task 2 test).
- A target not already affected by the aura gets only the normal outcome for both queens (Task 2 test via the existing prior-state path).
- A memory-loss effect without `durationSeconds` still creates the unlimited marker and the old whisper (Task 1 test).
- A deleted ordinary memory marker (no `notifyOnExpiry`) or a non-GM client posts nothing (Task 1 test).

### Task 1: Effect vocabulary and expiry note

**Files:**
- Modify: `scripts/save-outcome-effects.mjs` (`applyOne`: new `noteMarker` case, timed `memoryLoss`), `scripts/npc-save-outcome-parse.mjs` (`describeOutcomeEffect`: `noteMarker`, timed memory loss label), `scripts/save-outcome-hooks.mjs` (`handleMemoryMarkerEnded`), `scripts/module.mjs` (`Hooks.on("deleteItem", ...)`)
- Test: `tests/save-outcome-effects.test.mjs` (it already covers `memoryLoss`), `tests/save-outcome-hooks.test.mjs`

**Interfaces:**
- Produces: effect shapes per Planner decisions; `handleMemoryMarkerEnded(item, { isActiveGm, whisper }): Promise<boolean>` (true when it whispered; never throws).

- [ ] **Step 1: Write the failing tests** for each Review Focus line above that concerns the vocabulary and listener, plus: `describeOutcomeEffect` for both new shapes; the timed memory marker's created effect has a 1-hour duration (`timedEffectDuration(3600)` → 1 hour) and no `agentSelfEffect` flag; the immediate whisper wording differs between timed and untimed.
- [ ] **Step 2: Run** the two test files → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS (also `tests/npc-save-outcome-parse.test.mjs`).
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1214: noteMarker effect, timed memory loss and its expiry note"`

### Task 2: The two queen entries and the audit

**Files:**
- Modify: `scripts/npc-aura-linked-abilities.mjs` (Lampad and Hesperid entries and their comments), `tests/fixtures/npc-save-ability-audit.json`
- Test: `tests/npc-aura-linked-abilities.test.mjs`, `tests/npc-ability-parse-coverage.test.mjs`

**Interfaces:**
- Consumes: Task 1's effect shapes.

- [ ] **Step 1: Write the failing tests:** the Review Focus entry tests using the real Lampad and Hesperid rows (`row('Lampad Queen', 'Focus Beauty')`, existing helper in the test file); `auraLinkedAuditRows()` no longer lists the two replaced notes; the existing guard tests still pass on the real compendium text.
- [ ] **Step 2: Run** `npx vitest run tests/npc-aura-linked-abilities.test.mjs tests/npc-ability-parse-coverage.test.mjs` → FAIL. **Step 3: Implement** the two entries and regenerate/edit the golden audit (`git diff` on it must remove only the two notes; the Lampad normal-outcome note stays). **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1214: model the Lampad and Hesperid queen greater effects"`

### Task 3: Version and gate

- [ ] **Step 1:** `git fetch origin`; bump the `module.json` patch version past `origin/main`'s (0.131.173 when planned).
- [ ] **Step 2: Gate:** full `npx vitest run` → PASS.
- [ ] **Step 3: Commit** `git add -A && git commit -m "#1214: version bump"`; open the PR "Refs #1214"; merge with explicit `--subject/--body`; apply `verification`; release `in progress` and `claimed`.
