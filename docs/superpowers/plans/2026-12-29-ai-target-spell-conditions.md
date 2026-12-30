# Conditions From a Player's Plain Spell on an AI Target Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When #4259 rolls an AI-controlled target's save for a player's spell, the spell's own conditions for that degree are applied to the target (a reviewed degree row first, then the parsed condition tags), with immunities and reactions respected, a troop's single-target immunity honoured, and a GM-only note when neither source reads the spell.

**Architecture:** A pure chooser `pickSpellConditions` in `scripts/spell-save-auto.mjs` (no imports) decides row vs tags vs nothing; an applier `applyAiSpellConditions` in `scripts/reaction-intercept.mjs`, called inside `rollAiSpellSaves`' per-target loop right after that target's save outcome is known, does the writes through the existing helpers. Conditions are applied once per card because they ride the loop #4259 already guards with `aiSaveCards` and the persisted `aiSavesRolled` flag (written before the rolls).

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-ai-target-spell-conditions-design.md` (#4298, PR #4301).

## Global Constraints

- The conditions come from the spell's own text, per degree; the module invents none (PF2e rules are the source of truth). Order: (1) the reviewed row of `data/spell-degree-rows.json` (`lookupSpellDegreeRow(getSpellDegreeTable(), spell)`, hash-pinned, `row.save === stamp.save`; a stale or missing row is no row), its degree applied through `core.applyDegree(combat, caster, item, target, apply, { dc })` exactly as `castSpellDegreeRow` does (`spell-degree-cast.mjs` ~272: the degree's `gmNote`, `turnEndSave` and `hold` handled by the same code, not copied); (2) else `parseConditionsByOutcome(spell.system.description.value)[outcome]`, each `{ slug, value }` applied through `applyConditionWithReactions(combat, target, condition, { source: caster })` (`combat-base-reactions.mjs` ~1133; it returns "negated" or a boolean); (3) else a GM-only whisper naming the target and the degree ("<target>: <spell> <degree>: its conditions are not readable by the module; apply them by hand").
- A degree with no conditions in the source (a success with none) applies nothing and posts nothing.
- Troops: a single-target, non-damaging spell against a troop is dropped through `troopImmune({ type: "castDebuff" }, target.actor)` (`troop-segments.mjs`), with the existing troop note `troopImmuneNote` to the GM; an area spell (stamp `areaShape` set) applies to each segment through the same helpers (Task 1 confirms whether `applyNpcAbilityCondition`/`applyDegree` already fan out across segments; the plan adds no second fan-out if so).
- A reviewed row's temporary-immunity window (`core.getImmunityUntil`) is respected as `castSpellDegreeRow` does.
- pf2e's own card buttons: nobody clicks them in a GM-less run; the existing GM "do not click" whisper from #4259 stands. Task 1 confirms pf2e applies no spell condition from those buttons so nothing is applied twice; if it does, STOP and tell the dispatcher (the design changes).
- Out of scope: penalties, forced movement and anything the two sources cannot read (they stay in the GM note); a player-controlled target; damage (#4268). The conditions apply at save time, with or without a damage roll. The caster stays the source (never the target).
- Never throws out of the hook: a failing target logs `#4298` and the loop continues. `scripts/dungeon-combat.mjs` is not edited (#2388); source-pin tests that read `reaction-intercept.mjs` run after edits. Foundry 14 only; agents never bump `module.json`.
- Coordination: #4268 (damage) and #4297 (burst cover) also edit `rollAiSpellSaves`; whichever merges later rebases, and each adds its own lines inside the loop (this plan only adds one call after the outcome is known).

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Save outcome | `rollSaveWithReactions(...)` resolves `"criticalSuccess"\|"success"\|"failure"\|"criticalFailure"` (or null) | `castSpellDegreeRow` reads `row.degrees[outcome]` |
| Degree row | `row = { name, save, area: { kind }, degrees: { <outcome>: { ...apply, gmNote?, turnEndSave?, hold? } } }`, found by `lookupSpellDegreeRow(table, spell)` (name and description hash) | `spell-degree-cast.mjs` |
| Parsed tags | `parseConditionsByOutcome(html) -> { failure: [{ slug, value|null }], ... }`, only `@UUID[Compendium.pf2e.conditionitems.Item...]{Label}` tags | `agent-candidates.mjs` ~769 |
| Spell text | `spell.system.description.value` (HTML string); `message.item` is the live spell | #4259 |
| Targets | AI combatants with a token; a troop's actor is a troop (`isTroop`) with segment tokens; unlinked tokens' synthetic actors | `troop-segments.mjs` |

Fixtures give a degree row in its on-disk shape, a spell whose description holds tags, a spell with neither, a troop target and an unlinked-token target.

## Review Focus

- A spell with a reviewed row and tags: the row wins, the tags are not applied as well (Task 2).
- A condition negated by a reaction (Slough Skin): no condition, no note (Task 2).
- A troop against a single-target non-damaging spell: dropped with the troop note; an area spell reaches each segment (Task 2).
- A degree with no conditions: nothing applied, no note (Task 2).
- A spell neither source reads: the GM note, once, naming target and degree (Task 2).
- The same card handled twice (reload, second client): nothing applied twice (Task 2).

## File Structure

- Modify `scripts/spell-save-auto.mjs`: `pickSpellConditions`.
- Modify `scripts/reaction-intercept.mjs`: `applyAiSpellConditions` and its call in `rollAiSpellSaves`.
- Tests: `tests/spell-save-auto.test.mjs` (extend), `tests/ai-spell-conditions.test.mjs`.

### Task 1: Read (no code): what pf2e does and what the helpers take

- [ ] **Step 1:** In the pf2e 8.7.2 source (`~/pf2e-data`, tag `pf2e-8.7.2`) and, for the live behaviour, a read-only look by the ops-verifier: confirm the spell cast card's buttons (the save button, "apply damage") apply no spell condition on their own, and that no pf2e hook applies a spell's condition from a save result. Record the result on #4298.
- [ ] **Step 2:** Read `core.applyDegree` (the `SPELL_DEGREE_CORE` in `dungeon-combat.mjs`), `applyConditionWithReactions` and `applyNpcAbilityCondition`: record (a) the exact `applyDegree` arguments for a player caster as source (the `item` from `degreeItemFor`), (b) whether each fans out across a troop's segments, (c) whether a condition applied to an unlinked token's synthetic actor lands on that actor (the empty-form flag rule is not involved: this is an item write). Record on #4298; a mismatch with this plan's Constraints stops the work.

### Task 2: The chooser and the applier

**Files:**
- Modify: `scripts/spell-save-auto.mjs`, `scripts/reaction-intercept.mjs`
- Test: `tests/spell-save-auto.test.mjs`, `tests/ai-spell-conditions.test.mjs`

**Interfaces:**
- Produces (`spell-save-auto.mjs`, no imports): `pickSpellConditions({ row, parsed, outcome, save }): { source: "row", degree } | { source: "tags", conditions } | { source: "none", reason: "empty" | "unreadable" }` — `row` wins when its `save` equals `save` and it has a degree for `outcome`; else `parsed[outcome]` when non-empty; "empty" when a source reads the spell but the degree has nothing; "unreadable" when neither source has anything for ANY degree.
- Produces (`reaction-intercept.mjs`): `applyAiSpellConditions(combat, caster, target, spell, stamp, outcome, deps = defaults): Promise<void>`; `deps = { lookupRow, parse, applyDegree, applyCondition, troopImmune, whisperGm, getImmunityUntil, now }` (production defaults from the combat core).

- [ ] **Step 1: Write the failing tests:** `pickSpellConditions`: row beats tags; a row for another save is ignored; tags used when no row; "empty" for a degree with nothing when the spell has other degrees; "unreadable" when neither source reads the spell. `applyAiSpellConditions`: a row's degree is applied through `applyDegree` with the caster as source and the stamp's DC; tags go through `applyCondition` once each with `source: caster` and "negated" posts nothing; the unreadable note once, naming target and degree, GM-only; a single-target non-damaging spell against a troop is dropped with `troopImmuneNote`; an area stamp does not drop it; the immunity window skips a row application; a throw for one target logs `#4298` and the next target still applies; in `rollAiSpellSaves` the call happens after each target's roll with that outcome, not for a null outcome, and the same card handled twice applies once.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/spell-save-auto.test.mjs tests/ai-spell-conditions.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** both; the production defaults take `applyDegree`, `applyConditionWithReactions`, `getImmunityUntil` and `lookupSpellDegreeRow`/`getSpellDegreeTable` from the same places the AI-caster degree path does (reaction-intercept.mjs already imports from the combat core; add imports only through the existing core object where one exists, so no new import cycle).
- [ ] **Step 4: Docs.** If an import edge was added, run `update-architecture-docs`; else record "no import change" in the PR.
- [ ] **Step 5: Run** the two test files, `tests/ai-spell-save*.test.mjs`, `tests/spell-degree*.test.mjs`, `tests/cast-debuff-degree*.test.mjs`, `tests/troop*.test.mjs`, `tests/combat-module-cycles.test.mjs`, `tests/module-load-safety.test.mjs`, the source-pin tests that read `reaction-intercept.mjs` (`grep -ln "readFileSync" tests/*.test.mjs` naming it) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4298): a player's plain spell applies its conditions to an AI target from the save outcome`.

## Gate

- All the test files above pass; the cycle test, module-load test, source-pin tests and scan guards pass.
- **Architecture impact:** none expected; Task 2 Step 4 confirms (update-architecture-docs only if an edge appears).
- **Deployment impact:** `scripts/` changes, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4298, stays open").
- **Live check (ops-verifier, scratch scope; the cast is the verifier's own, owner confirmation):** a player's reviewed-row spell (Paralyze class) and a tag-only spell at an AI creature in the GM-less scratch run: the failed save gives the degree's condition once, on the target; a negating reaction stops it; a troop target ignores a single-target spell with the note.

## Self-review

- **Spec coverage:** row first, then tags, through `applyConditionWithReactions` (Constraints, Task 2); the GM note for an unreadable spell (Task 2); troops via the existing immunity rule and per-segment for an area spell (Constraints, Task 2); once per card (Architecture, Task 2 test); pf2e card buttons verified first (Task 1); leftovers stay in the note (Constraints); tests as listed.
- **Decisions beyond the spec:** the row path reuses `core.applyDegree` so `gmNote`, `turnEndSave` and `hold` behave as they do for an NPC's cast; "once per card" rides the existing `aiSavesRolled` guard instead of a second flag; no dependency on #4268 or #4297 (they edit the same loop and rebase).
- **Type consistency:** `pickSpellConditions`, `applyAiSpellConditions`, the `source`/`reason` values and the deps keys are named the same throughout.
- **Proportion:** two tasks (a read, then the chooser and applier).
