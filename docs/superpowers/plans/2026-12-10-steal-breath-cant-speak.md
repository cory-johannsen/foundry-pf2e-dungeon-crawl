# Steal Breath Can't Speak Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A creature that succeeds or fails Steal Breath cannot speak for 1 minute: AI creatures stop choosing auditory actions, and player characters are blocked from rolling them; the carrion breath is recorded on the marker.

**Architecture:** A new `scripts/steal-breath.mjs` owns the "Steal Breath" marker effect (`cantSpeak` save-outcome kind), a pure `speechDropsCandidate` filter for AI candidates, and the speech classification the #1094 player gate reads. `scripts/save-outcome-effects.mjs` creates the marker, `scripts/dungeon-combat.mjs` applies the filter once at the candidate-list choke point, and `scripts/action-restriction.mjs` / `action-restriction-install.mjs` gain a speech check. The Steal Breath override swaps its GM notes for the outcome.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-steal-breath-cant-speak-design.md` (#1664)

## Global Constraints

- Steal Breath text (pinned by the override's `verifiedText`, unchanged): exposed to black apoxia and "its breath reeks of carrion for 1 minute" on every result; critical success unaffected; success: can't speak for 1 minute; failure: Sickened 2 and can't speak for 1 minute; critical failure: as failure plus Unconscious and suffocating.
- Auditory (system text): "An action with the auditory trait can be successfully performed only if the creature using the action can speak or otherwise produce the required sounds."
- The marker lasts 1 minute (60 s); a repeat use by the same source replaces its stale marker; a critical success creates a description-only marker (`restrictsSpeech: false`); the carrion breath is description only (no mechanical effect in the text).
- A GM is never blocked; deleting the marker is the escape hatch. Missing trait data is never dropped or blocked.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/steal-breath.mjs` and new import edges, so the last task runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **There is no verbal-component data to read.** In the pf2e 8.7.2 packs none of 1,362 spells carries a `components` field (their `system` keys are `area, cost, counteraction, damage, defense, description, duration, heightening, level, publication, range, requirements, rules, target, time, traits`); 56 spells carry the `auditory` trait. So "a spell with a verbal component" cannot be recognized, and per the spec's "missing component data is not dropped" the working rule is the `auditory` trait on the spell or action item. The limitation goes in the override's reviewer note and the PR; no description parsing is added.
- **The #1094 gate is built around a #987 restriction**, not a marker: `restrictedSender` in `scripts/action-restriction-install.mjs:36` resolves the sender only when `restrictionFor(actor)` returns a restriction, and `decideRoll` (`action-restriction.mjs:46`) works on `restriction.restricts` kinds. The speech check is therefore a second, independent decision in `onPreCreate`, sharing the sender resolution (module combat, human-driven combatant, not defeated) but reading a marker, not a #987 restriction. `classifyRoll` gains a `speech` boolean.
- **Choke point.** `dropRestrictedStrikes(buildCandidateList(...))` is wrapped at `dungeon-combat.mjs:15022` (`restrictCandidates`, `charmCandidates`, `withSustained`). #1554's plan (`2026-12-10-prose-immunity-rule-and-sand-form.md`, Task 2) adds `dropFormRestricted(candidates, actor)` with a candidate-type classification table at the same place. This plan does not depend on it: it adds its own `dropSpeechRestricted(candidates, actor, itemOf)` wrapper. If #1554 has merged when the worker starts, the worker puts the new wrapper beside `dropFormRestricted` and reuses its `itemOf` helper instead of writing a second one.
- **Candidate to item.** A candidate names its source item through `itemId` (abilities, strikes, feats) or a spell id (`spell.id`/`entryId` in `readySpells`, `dungeon-combat.mjs` near 14925). The worker lists which candidate types carry which id field, records them in the PR, and a test fails on a candidate type the filter does not classify (the #1554 pattern).
- Existing tests to update, not delete: `tests/dungeon-combat-npc-save-outcomes.test.mjs:503` (Steal Breath expects the GM notes) and `tests/npc-ability-parse-coverage.test.mjs:119,245` (the gmNoted lists).

## Review Focus

- Success, failure and critical failure: marker with `restrictsSpeech: true`, 60 s; critical success: marker with `restrictsSpeech: false` and no restriction anywhere.
- An AI target with the marker: an `auditory` NPC action and an `auditory` spell candidate are dropped; a non-auditory spell, a Strike and a move are kept; an item with no trait list is kept.
- A stale candidate chosen before the marker landed is refused at execution (the #1077 / #1554 execution-guard pattern) with `{ skipped: "can't speak" }`.
- A player's Demoralize (auditory) and an auditory spell cast are blocked with a reason while the marker lives; a Strike, a non-auditory spell and a Seek are not; a GM's own roll is never blocked; in advisory mode the roll goes through with a notice.
- The marker expires or is deleted: nothing is blocked or dropped.
- A target with both a #987 restriction and the marker: both gates apply independently.

---

### Task 1: The marker and the `cantSpeak` outcome

**Files:**
- Create: `scripts/steal-breath.mjs`
- Modify: `scripts/save-outcome-effects.mjs` (`applyOne`, near line 524; header comment), `scripts/npc-save-outcome-parse.mjs` (kind list comment near line 38; `describeOutcomeEffect` near line 381), `scripts/npc-ability-overrides.mjs:188-229`
- Test: `tests/steal-breath.test.mjs` (new), `tests/dungeon-combat-npc-save-outcomes.test.mjs:503`, `tests/npc-ability-parse-coverage.test.mjs`, `tests/npc-save-outcome-parse.test.mjs`

**Interfaces:**
- Produces in `steal-breath.mjs`: `STEAL_BREATH_FLAG = "stealBreath"`; `speechMarkerOf(actor): Effect | null` (a live effect carrying the flag with `restrictsSpeech: true`, not expired); `applyStealBreath(ctx, effect, { createEffect }): Promise<Effect>`: deletes this source's stale markers (matched by `sourceTokenId`), then `createEffect(ctx.combatant, ctx.item, ctx.target, [], effect.durationSeconds ?? 60, { name: "Steal Breath", description, flags })` with `flags[MODULE_ID] = { agentSelfEffect: true, saveOutcome: { kind: "cantSpeak" }, stealBreath: { sourceTokenId, sourceActorUuid, sourceCombatantId, restrictsSpeech: effect.restrictsSpeech === true } }`. The description says "breath reeks of carrion for 1 minute" always, and "can't speak" only when `restrictsSpeech`.
- Outcome effect shape `{ kind: "cantSpeak", durationSeconds: 60, restrictsSpeech: boolean }`; `describeOutcomeEffect`: `"can't speak for 1 minute"` or `"its breath reeks of carrion for 1 minute"` (when not restricting).
- Override: the four degrees' `gmNote` lines are removed; critical success gets `{ kind: "cantSpeak", durationSeconds: 60, restrictsSpeech: false }` beside its exposure, success and failure and critical failure `restrictsSpeech: true`. The comments are corrected: the Requirements gate is enforced by the target filter and the one-square range (#1665 closed), not "extra added by #1103"; `requirementsNoted` stays only if the parser still needs it to accept a gated item (check, and say why in the comment).

- [ ] **Step 1: Write failing tests:** `applyStealBreath` creates one marker with the flag fields and replaces a stale one from the same source, keeps one from another source; the real Kurobozu item at each degree yields the right marker and conditions (Sickened 2 on failure, Unconscious plus suffocating on critical failure); the override has no `gmNote` and still matches its `verifiedText`; update the three existing tests named above to the new expectation.
- [ ] **Step 2: Run** `npx vitest run tests/steal-breath.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs tests/npc-ability-parse-coverage.test.mjs tests/npc-save-outcome-parse.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the module, the `applyOne` case (`createEffect: createTimedEffectFromRules`), the describer and the override edit.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1664: Steal Breath marker and cantSpeak outcome`.

### Task 2: AI creatures stop speaking

**Files:**
- Modify: `scripts/steal-breath.mjs`, `scripts/dungeon-combat.mjs` (wrapper at the choke point near 15022; the execution guard where strikes are refused near 26228, or the equivalent for each candidate type)
- Test: `tests/steal-breath-ai.test.mjs` (new)

**Interfaces:**
- Produces: `isAuditory(item): boolean` (`item?.system?.traits?.value` includes `"auditory"`; false when absent); `speechDropsCandidate(actor, candidate, itemOf): boolean`: false unless `speechMarkerOf(actor)`; otherwise true when `itemOf(candidate)` is auditory; `dropSpeechRestricted(candidates, actor, itemOf): Candidate[]` filters with it. `itemOf(candidate)` returns the actor's source item for a candidate (`itemId`, or the spell's id) or `null`; a `null` item is not dropped.

- [ ] **Step 1: Write failing tests:** the Review Focus AI cases (auditory action and auditory spell dropped, non-auditory kept, no traits kept, no marker kept, `restrictsSpeech: false` marker kept); a test enumerating the candidate types `agent-candidates.mjs` emits fails on one the classification does not cover; the execution guard refuses a stale auditory candidate.
- [ ] **Step 2: Run** `npx vitest run tests/steal-breath-ai.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers, the wrapper (beside `dropFormRestricted` if #1554 is merged, else around `dropRestrictedStrikes`) and the execution guard.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/agent-candidates.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1664: AI creatures that can't speak drop auditory actions`.

### Task 3: Player characters are gated

**Files:**
- Modify: `scripts/action-restriction.mjs` (`classifyRoll`, a new `decideSpeech`), `scripts/action-restriction-install.mjs` (`createRestrictionHandlers`: a `speechMarkerFor` dep and a speech branch in `onPreCreate`; `installActionRestriction` passes `speechMarkerOf`)
- Test: `tests/action-restriction.test.mjs`, `tests/action-restriction-install.test.mjs`

**Interfaces:**
- `classifyRoll(message)` additionally returns `speech: boolean`: true when the message's item traits (`message.item.system.traits.value`) or the roll context's `traits` (strings or `{ name }`) include `"auditory"`. The worker confirms against a real Demoralize card and an auditory spell card on 8.7.2 which of the two carries it, and records it.
- `decideSpeech({ speech, markerLive, isGm }): { block: boolean, reason?: string }`: blocks only when `speech && markerLive && !isGm`, with reason `"<label> has the auditory trait and you can't speak (Steal Breath)"`.
- In `onPreCreate`: after the existing sender and #987 logic, when no #987 block applies, resolve the same human-driven sender and apply `decideSpeech` with `deps.speechMarkerFor(actor)`; the whisper, advisory mode (`modeNow() === "warn"`) and the GM log line reuse the existing helpers; `speech` and the #987 decisions are independent. The GM check is `game.user.isGM`.

- [ ] **Step 1: Write failing tests:** `classifyRoll` marks a Demoralize card and an auditory spell card `speech: true` and a Strike, a non-auditory spell and a Seek `false`; `decideSpeech` blocks the first and not the rest, never for a GM, never without a live marker; the handler cancels a marked player's Demoralize roll with a whisper naming the reason, lets the roll through in advisory mode with a notice, ignores an unmarked player and a non-module combat, and still applies a #987 restriction when both exist.
- [ ] **Step 2: Run** `npx vitest run tests/action-restriction.test.mjs tests/action-restriction-install.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per the Interfaces block.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1664: the restriction gate blocks auditory rolls while Steal Breath lives`.

### Task 4: Architecture, audit, release

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 2:** Run the `update-architecture-docs` skill (new `steal-breath.mjs`, imported by `save-outcome-effects.mjs`, `dungeon-combat.mjs` and `action-restriction-install.mjs`); fetch `origin/main`; bump `module.json` (patch); commit `#1664: Steal Breath can't speak (vX.Y.Z)`.

### Gate

- `npx vitest run` green.
- Merge with `Refs #1664`, no closing keyword. Live check by the verifier: a kurobozu's Steal Breath on a paralyzed player character: the marker appears on a success; the player's Demoralize is blocked with the reason and a Strike is not; the marker's description mentions the carrion breath; a critical success leaves only the description.
