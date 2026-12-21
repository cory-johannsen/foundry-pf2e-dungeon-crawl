# Interceptor Tokenless Fallback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Strike attack-card, spell cast-card and AI save-card interceptors in `scripts/reaction-intercept.mjs` find their combatant for an unlinked actor too, and never intercept a module-rolled save twice.

**Architecture:** Each interceptor replaces its `speaker.token` requirement and `combat.combatants.find((c) => c.tokenId === ...)` with the existing synchronous `findSceneCombatantForSpeaker(message, isModuleCombat)` from `scripts/save-speaker-combatant.mjs` (the #3154 rule: token first, else a unique actor match among the module's combats on the message's scene, else null). Ambiguity means no interception, with a console debug line.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-interceptor-tokenless-fallback-design.md` (Refs #3187, stays open as the tracker; sibling of #3186).

## Global Constraints

- Refs #3187, stays open: no closing keyword in any commit or PR.
- No change to what an interception does. Defeated, agentControlled and human-driven checks stay as they are.
- Interceptors are synchronous: no `await`, no new async lookup, no new helper (the spec corrects the ticket: `findCombatantForSpeaker` is sync-safe).
- `isModuleRollingSave` keeps its early return at the top of `interceptSaveMessage`, before any lookup, and the own-flag guards (`saveReactionIntercept`, `saveRerollReaction`, `unveilSecretReveal`, `rewriteFate`) stay.
- Agents never bump `module.json`. `scripts/dungeon-combat.mjs` is not touched.
- Architecture impact: none; the import graph changes only if `reaction-intercept.mjs` did not already import `save-speaker-combatant.mjs`. Check it in Task 1: if the import is new, refresh the prose and GROUPS list of `docs/architecture.md` in the same PR (not the generated Mermaid block) and run the `update-architecture-docs` skill.
- Deployment impact: world reload; no containers or hosts. The gate names it.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium/on-disk shape | How checked |
|---|---|---|---|
| `speaker.scene` / `.actor` / `.token` | id strings | n/a | read-only live query of a GM-sheet save on an unlinked AI creature |
| `speaker.token` | absent for an unlinked actor and a base-actor script roll; set for a linked token | n/a | as the header of `save-speaker-combatant.mjs` records |
| `combat.combatants` | Foundry collection (`Array.from`) | plain array | live query |
| `combatant.actor.id` | the base actor id, shared by every unlinked token of that actor | n/a | live query |
| `isModuleRollingSave()` | true only while the module's own roll is in flight (depth > 0) | n/a | read in `reaction-intercept-save.test.mjs` fixtures |

Fixtures use the live message shape for: linked token, unlinked actor, GM-sheet save, base-actor script roll; and none, one and several matches.

## Review Focus

- A module-rolled unlinked save (depth > 0) is skipped, never intercepted twice.
- The same unlinked save rolled from the GM sheet is intercepted exactly once (one commit, one `spentLocally` entry).
- Two unlinked tokens of one actor in the same combat: no interception, one console debug line, the message untouched.
- A stale `speaker.token` (token left the combat): no interception and no actor fallback.
- A message on a scene with no module combat, or no `speaker.scene`: silent, as today.

---

### Task 1: Save-card interceptor uses the scene-scoped lookup

**Files:**
- Modify: `scripts/reaction-intercept.mjs` (`interceptSaveMessage`, lines ~438-452)
- Test: `tests/reaction-intercept-save.test.mjs` (extend)

**Interfaces:**
- Consumes: `findSceneCombatantForSpeaker(message, isModuleCombat, combats?) -> { combat, combatant } | null` (existing).
- Produces: nothing new. Task 2 repeats the same replacement in the other two interceptors.

- [ ] **Step 1: Confirm the live shape** with the ops-verifier (read-only query of the table above); note it in the test file header. Check whether `reaction-intercept.mjs` already imports from `./save-speaker-combatant.mjs` and record the answer for the architecture-doc line in Global Constraints.
- [ ] **Step 2: Write the failing tests** in `tests/reaction-intercept-save.test.mjs` (reuse its builders):
  - An unlinked agentControlled saver (`speaker.actor` only, one combatant of that actor) on a GM-sheet save with an eligible reactor: intercepted exactly once; the commit's `saverId` is that combatant.
  - The same message while `isModuleRollingSave()` is true: nothing happens.
  - Two combatants of the actor: no interception, `console.debug` called once, `message.updateSource` not called.
  - Stale `speaker.token`: no interception.
  - Linked token: behaviour identical to today (existing cases stay green).
- [ ] **Step 3: Run** `npx vitest run tests/reaction-intercept-save.test.mjs`. Expected: the new unlinked case FAILS.
- [ ] **Step 4: Implement.** In `interceptSaveMessage`, drop the `saverTokenId` requirement and the two lookups; call `findSceneCombatantForSpeaker(message, isModuleCombat)`. Return when it is null, logging a `console.debug` line naming the ambiguity only when `speaker.actor` matched more than one combatant (the log needs the count, so count actor matches in the interceptor only on the null path). Keep the order: depth check first, own-flag guards next, lookup after.
- [ ] **Step 5: Run** the save test, `tests/reaction-intercept.test.mjs` and `tests/reaction-intercept-relay.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit** `fix(#3187): save-card interceptor finds an unlinked saver` (Refs #3187).

### Task 2: Strike and spell interceptors, scan guards, gate

**Files:**
- Modify: `scripts/reaction-intercept.mjs` (`interceptChatMessage` ~line 214, `interceptSpellMessage` ~line 354), `docs/architecture.md` only if Task 1 found the import new
- Test: `tests/reaction-intercept.test.mjs`, `tests/reaction-intercept-spell.test.mjs` (extend)

**Interfaces:**
- Consumes: the same helper as Task 1.
- Produces: nothing.

- [ ] **Step 1: Write the failing tests.** Strike: a human-driven unlinked attacker (speaker has `actor` only, one combatant) hitting a combatant with an AC-bonus reactor is intercepted once; the attacker is still required to be human-driven (an AI attacker is skipped). Spell: a human-driven unlinked caster with `speaker.actor` only reaches `collectPlayerSpellReactionOptions` once. Both: two matching combatants intercept nothing and log one debug line. The target lookup in the Strike path keeps using `targetTokenId` (a target uuid always names a token).
- [ ] **Step 2: Run** the two files. Expected: the unlinked cases FAIL.
- [ ] **Step 3: Implement** the same replacement in both interceptors; the Strike target and the spell `targets` lookups stay token-id based. Keep every guard after the lookup as is.
- [ ] **Step 4: Run** `tests/reaction-intercept*.test.mjs`, `tests/save-reaction-speaker-fallback.test.mjs`, `tests/speaker-combatant-audit-3154.test.mjs`, then the whole-`scripts/` scan guards through the flock. Expected: PASS. If the import was new, run the `update-architecture-docs` skill and include its prose edits.
- [ ] **Step 5: Commit** `fix(#3187): Strike and spell interceptors find an unlinked actor` (Refs #3187, stays open).

### Gate

World reload needed (Deployment impact). After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, rolls a save from the GM sheet on an unlinked AI creature that has a save-adjusting reaction available and confirms one offer, then a module-rolled save of the same creature and confirms no second offer. The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3187, stays open".

## Self-review

- Spec coverage: all three interceptors (Tasks 1-2), the ambiguity debug line, the kept `isModuleRollingSave` guard with its required test, live-shape fixtures.
- Types: one helper, one return shape `{ combat, combatant } | null`, used identically in both tasks.
- Proportion: two tasks, one replacement pattern repeated.
