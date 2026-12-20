# Emotion and Mental Heal Immunity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** There, There and Inspiring Display honour emotion and mental immunity (and There, There skips a full-HP held creature), at offer and again at execution.

**Architecture:** A new pure helper `scripts/effect-trait-immunity.mjs` (`immuneToEffectTraits(actor, traits)`) beside `scripts/blood-target.mjs`, reading live `Immunity` objects through `test()` and plain `{ type, exceptions }` rows, failing closed. `heldHealTargets` and `applyHeldHeal` (from #3121) and Inspiring Display's ally-single target list use it.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-emotion-mental-heal-immunity-design.md (#3122)`

**Depends on:** PR #3121 (#3041 implementation: `scripts/npc-held-heal.mjs`, `scripts/npc-held-heal-apply.mjs`) merged. Read the merged files before Task 2; names below are from the open PR.

## Global Constraints

- Rule (Player Core p. 408, Immunity): "If you have immunity to effects with a certain trait ..., you are unaffected by effects with that trait", with no beneficial/healing exception; applied as written, not a deviation.
- `immuneToEffectTraits(actor, traits): boolean`: true when any trait in `traits` is covered by one of the actor's immunities; unreadable list = true (fail closed). The traits checked are the ability item's own `system.traits.value` intersected with `["emotion", "mental"]`, so a trait the ability does not carry never blocks it.
- Live shape: `actor.attributes.immunities` is an Array of pf2e `Immunity` objects answering `test(rollOptionSet)`; compendium/plain shape is `{ type, exceptions }` (an exception covering the trait means not immune). `blood-target.mjs` reads both for bleed; reuse its row-reading approach. The roll option(s) an effect trait produces for `Immunity#test` are read from the pf2e 8.7.2 source in Task 1 (record the file and line on #3122); do not guess `damage:type:<t>`.
- There, There: a held creature that is immune is dropped from `heldHealTargets`; a held creature at full HP (`attributes.hp.value >= attributes.hp.max`, read live) is dropped; with none left the ability is not offered; `applyHeldHeal` re-checks both so a stale offer cannot heal an immune or full-HP creature.
- Inspiring Display (4 temp HP to another kobold; traits auditory, emotion, linguistic, mental): an immune ally is dropped from its target list (single-ally table, `scripts/npc-ally-single-table.mjs` target path); temp HP is not healing, so no full-HP skip.
- Left out: the other emotion/mental buffs (that is #3130) and non-mental heals' offer rules.
- Runtime change (`scripts/`): world reload. No `module.json` version edits; targeted tests only.

## Live data shape (per field)

| Field | Live shape | Plain shape | How checked |
|---|---|---|---|
| immunities | Array of `Immunity` objects with `test(set)`, `type`, `exceptions` | `[{ type, exceptions }]` | `scripts/blood-target.mjs`; Task 1 prints a live NPC's `attributes.immunities` read-only and pastes the shape on #3122 |
| hp | `actor.attributes.hp.value` / `.max` (live derived) | `system.attributes.hp.value/max` | existing reads in `combat-leaves-3.mjs` |
| item traits | `item.system.traits.value` (Array) | same | held-heal entry's item |

Fixtures carry a live `Immunity`-like object with `test()` beside the plain row, and live `hp.value/max` beside the compendium form.

## Review Focus

- An immunity whose exceptions cover the trait does not block. Task 2.
- A creature immune only to `emotion` is not blocked by an ability carrying only `mental`. Task 2.
- Unreadable immunities exclude the target (fail closed) and say nothing misleading on the card. Task 2.
- A stale offer cannot heal at execution. Task 3.

---

### Task 1: The helper

**Files:**
- Create: `scripts/effect-trait-immunity.mjs`
- Test: `tests/effect-trait-immunity.test.mjs`

**Interfaces:**
- Produces: `immuneToEffectTraits(actor, traits: string[]): boolean`; `abilityEffectTraits(item): string[]` (the item's traits intersected with emotion/mental).

- [x] **Step 1:** Read pf2e 8.7.2's `Immunity` class (`grep -n "class Immunity" -A30` in the pf2e source or `~/pf2e-data`) and how a trait-typed immunity tests an effect's traits; record the roll option(s). Print one live NPC's immunities read-only.
- [x] **Step 2: Write the failing tests:** a live-shaped `Immunity` with `test()` true/false; a plain `{ type: "mental" }`, `{ type: "emotion" }` row; a plain row whose `exceptions` include the trait; an unreadable list (undefined, or a throwing `test`) returns true; a trait the ability lacks never blocks; `abilityEffectTraits` intersects.
- [x] **Step 3: Run to verify failure:** `npx vitest run tests/effect-trait-immunity.test.mjs`. **Step 4: Implement. Step 5: Run, PASS. Commit** `feat(#3122): an effect-trait immunity reader`.

### Task 2: There, There

**Files:**
- Modify: `scripts/npc-held-heal.mjs` (`heldHealTargets` drops an immune or full-HP held creature, using `abilityEffectTraits` of `deps`' item or the entry's pinned traits: the Demom's There, There carries emotion, healing and mental), `scripts/npc-held-heal-apply.mjs` (`applyHeldHeal` re-checks both and returns `{ performed: false }` with a GM note when a target turned immune or full)
- Test: `tests/npc-held-heal-table.test.mjs`, `tests/npc-held-heal-apply.test.mjs` (extend)

- [x] **Step 1: Write the failing tests:** a held creature immune to `mental` or to `emotion` is not offered; immunity with an exception covering the trait does not block; a held creature at full HP is not offered; a hurt non-immune one still is; execution refuses an immune target and a full-HP one with no HP change; the existing There, There tests still pass.
- [x] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run** the two files plus `tests/npc-grab-save-offer.test.mjs tests/npc-grab-save-execute.test.mjs`, PASS. **Commit** `feat(#3122): There, There honours immunity and full HP`.

### Task 3: Inspiring Display and gate

**Files:**
- Modify: the single-ally target path (`scripts/npc-ally-single-table.mjs` / the target selection it feeds; find with `grep -rn "Inspiring Display" data scripts`) so an ally immune to a trait the ability carries is dropped; re-checked at apply
- Test: `tests/npc-ally-single-table.test.mjs`, `tests/dungeon-combat-ally-single-exec.test.mjs` (extend)

- [x] **Step 1: Write the failing tests:** Inspiring Display skips a kobold immune to `mental` (and one immune to `emotion`), reaches a non-immune kobold; a stale offer is refused at apply; other single-ally rows are unchanged (their behaviour is #3130's).
- [x] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run, PASS. Commit** `feat(#3122): Inspiring Display skips immune kobolds`.
- [x] **Step:** (skipped: live gate, left to the ops-verifier; PR step skipped: PR left to the dispatcher/worker) Run every new and touched test file through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` together with the ~31 whole-`scripts/` scan guards, `tests/combat-module-cycles.test.mjs` and `tests/dungeon-combat-reexports.test.mjs`; green. PR "Refs #3122, stays open" (no closing keyword), automerge with explicit `--subject/--body`; #3122 to `in review`, then `verification`. Deployment impact: `scripts/`, a world reload. The ops-verifier checks live in the zz scratch scope: a Demom holding a mental-immune creature is not offered There, There; a hurt non-immune one is healed 10.

## Self-review

Spec design 1 Task 1; 2 Task 2; 3 Task 3. Testing paragraph: Tasks 1-3. Architecture impact: one new pure file (`scripts/effect-trait-immunity.mjs`); run `update-architecture-docs`.
