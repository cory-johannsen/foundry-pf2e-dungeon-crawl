# Brand of the Impenitent: the Whole Aura, and the Player-Character Save Path Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (#3278) Brand of the Impenitent is offered against any creature in the Balisse's 20-foot Confessor's Aura (not only within reach); (#3279) record, with character-target tests, that Brand's single save and Suspend Soul's first and heal-triggered saves already use the module's own save path, so no flow change is needed.

**Architecture:** `brandTargets` in `scripts/brand-of-impenitent.mjs` drops the `Math.min(reachFeetOf(actor), entry.auraFeet)` cap and tests the gap against the entry's `auraFeet`, plus line of effect from the module's existing aura targeting helper. #3279 adds tests only.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-brand-aura-and-pc-save-path-design.md` (Refs #3278 and #3279, both stay open as trackers; from `docs/superpowers/specs/2026-12-19-suspend-soul-brand-design.md`, related #2381).

## Global Constraints

- Refs #3278, #3279, stay open: no closing keyword anywhere.
- Rule (pf2e 8.7.2, Balisse): Confessor's Aura is 20 feet; Brand of the Impenitent (2 actions, once per day) "marks a creature within their confessor's aura as irredeemable. They can do so only after a failed attempt to convince the creature to repent." It has no touch attack and no reach; "touched" is flavour: no Strike and no touch roll.
- The aura distance is `entry.auraFeet` from the reviewed Suspend/Brand entry (pinned to the Confessor's Aura text), never a hard-coded 20. The gap is measured edge to edge with the existing `gapFeet(combat, userToken, targetToken)` (`suspend-soul.mjs`).
- Unchanged gates: the user is not the target; the target has an actor and a token; is not defeated; carries the GM "refused to repent" toggle (`repentFailed`); is not already branded; and the daily use and 2-action cost gates in `brandEntries`.
- Line of effect uses the module's existing aura targeting helper (the `lineOfEffect(fromCell, toCell)` of the aura board in `aura-source.mjs` ~164-217, or the nearest equivalent the Step 1 read finds); the PR names it. If the helper needs a board that `brand-of-impenitent.mjs` cannot build without importing a combat module, pass it in through the existing `deps` bag (the file imports no combat module, #2388).
- The offer text changes from "within reach" to "in the aura"; the file header's NAMED LIMITS line ("'touched' is taken as within the balisse's reach") is rewritten to say "touched" is flavour and the target is any creature in the aura.
- #3279: no code change. #2381's GM-whisper flow is only for scheduled repeat saves; Brand's single save and Suspend Soul's first save go through `rollNpcAbilitySave`, which rolls a character's statistic automatically, and neither ability has a scheduled repeat save. Suspend Soul's new Will save on a magical heal goes through `deps.rollSave`.
- Agents never bump `module.json`.
- Architecture impact: none (an edit inside `brand-of-impenitent.mjs`; refresh `docs/architecture.md` only if the helper adds an import edge, using the `update-architecture-docs` skill).
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Balisse | NPC token with the Confessor's Aura item and the daily-use `system.frequency` on the Brand item | same | pack: Balisse |
| Reach | `actor.attributes.reach` (`manipulate` / `base`) | n/a | `reachFeetOf` (no longer used for Brand's range) |
| Character save | `actor.saves.will` (statistic with `.check.roll`) | n/a | Task 2 Step 1 read-only live query |
| Toggle | `repentFailed(combatant)` flag on the target's combatant | n/a | `brand-of-impenitent.mjs` |

Fixtures give a balisse and a target at 15 ft edge to edge (outside its reach), a character target for Brand's save and for Suspend Soul's heal-triggered save, and `auraFeet` read from the entry, alongside the pack shape.

## Review Focus

- A creature 15 ft away (outside reach, inside the aura) is offered; one at 25 ft (outside the aura) is not; the boundary at exactly `auraFeet` is offered.
- A creature in the aura behind a wall (no line of effect) is not offered.
- A creature without the "refused to repent" toggle, an already-branded creature, a defeated one and the Balisse itself are still not offered.
- A different `auraFeet` in the entry (a test entry with 30) moves the boundary: nothing is hard-coded.
- A player-character target rolls its Will save through the module's save path with no GM whisper, for both Brand and Suspend Soul's heal-triggered save.

---

### Task 1 (#3278): Brand targets the whole aura

**Files:**
- Modify: `scripts/brand-of-impenitent.mjs` (`brandTargets` ~121-125, `describeOffer` ~127, the header NAMED LIMITS ~17; `reachFeetOf` is removed if nothing else uses it)
- Test: `tests/brand-of-impenitent.test.mjs`, `tests/suspend-brand-wiring.test.mjs`, `tests/suspend-soul-table.test.mjs`

**Interfaces:**
- Consumes: `gapFeet`, `repentFailed`, `isBranded`, the reviewed entry's `auraFeet`, the aura line-of-effect helper (Step 1).
- Produces: `brandTargets(combat, combatant, entry, deps = {}) -> Combatant[]` (the same list shape as today; `deps.lineOfEffect(userToken, targetToken) -> boolean` is optional and, when absent, the helper's default applies; a throwing helper treats the target as not in line of effect and never throws).

- [ ] **Step 1: Read** how the aura targeting helper decides line of effect (`aura-source.mjs` ~164-217 and where `npc-aura-save.mjs` calls it) and how `brandEntries` / `executeBrand` receive `deps`; record the chosen helper in the PR. Live check, read-only (ops-verifier, zz scratch scope): the helper's line of effect between two zz tokens with and without a wall between them. Record in the test header.
- [ ] **Step 2: Write the failing tests:** a toggled target at 15 ft edge to edge (reach 5) is offered; at exactly `auraFeet` offered; beyond it not; a wall between them (helper false) not offered; a test entry with `auraFeet: 30` moves the boundary to 30; the user, an untoggled, an already-branded and a defeated creature are still excluded; a throwing helper yields no target and no throw; the offer summary says "in the aura" and no longer "within reach"; `executeBrand` resolves a target outside reach but inside the aura (re-read at execution).
- [ ] **Step 3: Run** `npx vitest run tests/brand-of-impenitent.test.mjs tests/suspend-brand-wiring.test.mjs tests/suspend-soul-table.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 4: Implement** the cap removal, the line-of-effect check, the text and header changes.
- [ ] **Step 5: Run** the three files, the cycle and export-pin guards and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `fix(#3278): Brand of the Impenitent targets any creature in the aura` (Refs #3278, stays open).

### Task 2 (#3279): character-target tests, no flow change

**Files:**
- Test: `tests/brand-of-impenitent.test.mjs`, `tests/suspend-soul.test.mjs` (add cases only)

**Interfaces:**
- Consumes: `executeBrand` and the Suspend Soul heal-triggered save path with their `deps.rollSave`.
- Produces: tests that pin the current behaviour; no production change.

- [ ] **Step 1: Live check, read-only (ops-verifier, zz scratch scope).** On a zz player character report `actor.saves.will` reads and that `rollNpcAbilitySave` rolls it without a GM prompt. Record in the test header.
- [ ] **Step 2: Write the tests:** a live-shaped character target (`type: "character"`, a `saves.will` statistic) in Brand's `executeBrand` goes through `deps.rollSave` once with that statistic, applies the outcome's duration, and posts no GM whisper (the whisper dep is never called); the same for Suspend Soul's first save and for its heal-triggered Will save; neither ability schedules a repeat save (assert no recurring-save record is created). If any of these fails, stop and message the planner: the premise "they already match" is then wrong.
- [ ] **Step 3: Run** `npx vitest run tests/brand-of-impenitent.test.mjs tests/suspend-soul.test.mjs`. Expected: PASS (they pin existing behaviour).
- [ ] **Step 4: Commit** `test(#3279): player-character targets use the module's save path for Brand and Suspend Soul` (Refs #3279, stays open).

### Gate

World reload needed (Deployment impact). After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, places a zz Balisse and a toggled zz target 15 ft away: Brand is offered and its Will save resolves with no GM whisper for a zz character target; a target at 25 ft or behind a wall is not offered. The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3278, #3279, stay open".

## Self-review

- Spec coverage: aura range from `auraFeet` with line of effect, text and header changes (Task 1); the no-flow-change finding with character-target tests for both abilities (Task 2).
- The helper choice is the spec's "left to the builder", pinned by a Step 1 read and named in the PR.
- Types: `brandTargets` gains one optional `deps` argument; no other signature changes.
