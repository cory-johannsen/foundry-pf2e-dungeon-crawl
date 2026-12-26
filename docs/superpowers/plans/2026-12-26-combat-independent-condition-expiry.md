# Combat-Independent Expiry for NPC Ability Conditions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A timed condition an NPC ability applies outside any combat (e.g. "Confused for 1 minute") ends on its own when the world clock reaches its duration, instead of leaving the GM a "remove by hand" whisper.

**Architecture:** A new actor flag `npcConditionExpiry` (a list of `{ slug, itemId, expiresAtWorldTime, source }`) and a new leaf `scripts/npc-condition-expiry.mjs` (`recordConditionExpiry`, `sweepConditionExpiry`, a registrar on `updateWorldTime` plus one sweep at `ready`), modelled on `scripts/drain-decay.mjs`. `applyConditionWithReactions` (`dungeon-combat.mjs:6573`, frozen #2388) gains a one-line call-through that writes an entry when there is no combat and the condition has a positive numeric `durationSeconds`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-combat-independent-condition-expiry-design.md` (Refs #2727, #2271, #911, #915, #1350, #2746).

**Depends on:** nothing unmerged.

## Global Constraints

- **One store per condition, chosen at application time:** the combat flag `npcAbilityExpiry` when a combat holds the actor (unchanged: round/turn limits and its two sweeps), the actor flag `npcConditionExpiry` when not. With a combat present nothing changes and the actor store is untouched.
- **Entry:** `{ slug, itemId, expiresAtWorldTime, source }`; `itemId` is the created condition item so the sweep deletes that item and not another copy. A re-application of the same condition outside combat replaces the old entry (as the combat store's replace rule does). Only a positive numeric `durationSeconds` is recorded; turn-marker durations (`untilNextTurn`, `actorNextTurnEnd`) cannot be expressed outside combat, record nothing and keep today's GM whisper for those only.
- **Sweep:** `sweepConditionExpiry(actors, now, deps)` active GM only; deletes the recorded item and drops the entry; a hand-deleted item drops the entry with no error; never throws (a failing write is logged and skipped); one GM whisper "<condition> ends on <creature>" per expiry. Runs on `updateWorldTime` and once at `ready` (to end what expired while the world was closed); the flag is an actor flag so it survives a reload. A combat that starts while an entry is live needs no migration (world-time only).
- **Item id (found in the code):** `applyNpcAbilityCondition` (`combat-leaves-2.mjs:3497`) returns a BOOLEAN (changed or not), not the created item, and callers (`dungeon-combat.mjs:2106, 3654, 4201, 6059`, `combat-leaves-3.mjs:1827`, `aura-linked-save.mjs`) rely on that. Task 1 decides the least invasive way to learn the item id: read `actor.getCondition(slug)?.id` right after the apply (preferred: no signature change) or add a sibling returning `{ changed, itemId }` with the boolean wrapper kept. A condition that was merely raised (not created by this call) is recorded against the existing item only if that item is the one the duration applies to, as the combat store does (Task 1 reads `recordNpcAbilityExpiry` callers to match).
- **Actor set (found in the code):** `drain-decay.mjs` (`liveActors`, ~116-121) scans the CURRENT scene's token actors plus the world actors; it does NOT reach unlinked tokens of other scenes, which the spec assumed. Task 1 confirms the unlinked-token flag path (flag on the token delta, read through `token.actor`) and the sweep uses the same set; the gap (an unlinked token on a scene nobody is viewing) is stated in the PR body and noted as the same limitation as drain decay, unless Task 1 finds a cheap all-scenes walk (`game.scenes` tokens with `actor`), which is then used by both.
- **Module-load rule:** the registrar is added through `safeRegister` in `module.mjs`, no `game` or socket read at load.
- **Left out:** moving existing combat-bound entries to the actor store; round-based durations outside combat. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| flag | `flags[MODULE_ID].npcConditionExpiry` array on the actor (unlinked token: on the token's synthetic actor delta) | drain-decay.mjs:16-60 |
| condition item | `actor.getCondition(slug)` returns the condition item (`.id`, `.value`) | combat-leaves-2.mjs:3498 |
| world clock | `game.time.worldTime` seconds; `updateWorldTime(worldTime)` | drain-decay.mjs:127 |
| duration | `condition.durationSeconds` (number) on the `applyConditionWithReactions` descriptor | dungeon-combat.mjs:6573 |

## Review Focus

- A 60-second duration outside combat is recorded and the condition ends when the clock reaches it; the entry survives a simulated reload.
- A hand-deleted condition leaves no error and no entry; a re-application replaces the entry.
- With a combat present the combat flag is used and the actor store is untouched.
- A turn-marker duration outside combat records nothing and whispers as before.

## File Structure

- Create `scripts/npc-condition-expiry.mjs`, `tests/npc-condition-expiry.test.mjs`.
- Modify `scripts/dungeon-combat.mjs` (one-line call-through, frozen), `scripts/module.mjs` (import and `safeRegister` line), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Two reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read `drain-decay.mjs` (`liveActors`, `runDrainDecay`, `markDrainDecay`) and confirm the actor set and the unlinked-token flag path; state the gap for other scenes and whether a shared all-scenes helper is cheap. Read `applyNpcAbilityCondition` and `increaseCondition` and choose how to learn the created item id (above); read where the no-combat whisper "remove by hand" is produced (`applyNpcAbilityDegree`) so the call-through removes it only for the recorded case.

### Task 2: The leaf, the call-through and the registrar

**Files:** Create `scripts/npc-condition-expiry.mjs`; Modify `scripts/dungeon-combat.mjs`, `scripts/module.mjs`; Test `tests/npc-condition-expiry.test.mjs`.

**Interfaces:**
- Produces: `recordConditionExpiry(actor, entry): Promise<void>`; `sweepConditionExpiry(actors, now, deps?): Promise<{ ended: number, dropped: number }>`; `registerConditionExpiryHooks(hooks, deps?)`.

- [ ] **Step 1: Write the failing tests** (an unlinked actor with the real Confused effect, outside any combat): a 60-second duration is recorded and the condition ends when the world clock reaches it with one whisper; the entry survives a simulated reload and the `ready` sweep ends an expired one; a hand-deleted condition leaves no error and no entry; a re-application replaces the entry; with a combat present the combat flag is used and the actor store untouched; a turn-marker duration outside combat records nothing and whispers as before; the sweep never throws on a failing write; only the active GM sweeps.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-condition-expiry.test.mjs tests/drain-decay*.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (no combat-core import), the one-line call-through in `applyConditionWithReactions` and the `safeRegister` line.
- [ ] **Step 4: Run to verify pass:** the same files, the source-pin tests that `readFileSync` `dungeon-combat.mjs` (`grep -ln readFileSync tests/*.test.mjs` filtered to `dungeon-combat`), the module-load test, `tests/npc-condition-clock*.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `npc-condition-expiry.mjs` imported by `dungeon-combat.mjs` and `module.mjs`, the clock paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** outside combat a scratch creature takes a 60-second condition from an NPC ability (e.g. Confused): advancing the world clock 60 s ends it with the whisper; a reload mid-way keeps it; with a combat running the combat store is used.
- [ ] **Step 7: Commit** `git commit -m "feat(#2727): NPC ability conditions expire without a combat"`.

## Gate

- Targeted tests, the source-pin tests, the module-load test, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the flag and leaf (Task 2); no-combat recording through the one-line call-through (Task 2); combat path unchanged (Task 2 tests); turn markers still whisper (Task 2); reload and `ready` sweep (Task 2); hand-deleted and replace (Task 2); the whisper at expiry (Task 2); Task 1's two reads.
- Found beyond the spec: `applyNpcAbilityCondition` returns a boolean, not the item id; `drain-decay`'s actor set is the current scene plus world actors, not unlinked tokens of other scenes.
- Left to code reads at implementation: Task 1's item-id route and all-scenes helper.
- Types: `recordConditionExpiry`, `sweepConditionExpiry`, `npcConditionExpiry` are named the same in every task.
