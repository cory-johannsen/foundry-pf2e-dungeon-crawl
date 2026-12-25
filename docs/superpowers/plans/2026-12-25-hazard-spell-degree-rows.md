# Hazard Condition Spells: a Reviewed Spell-Degree Table Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Wheel of Misery's faces 1 (Sleep), 2 (Paralyze), 4 (Blindness) and 6 (Enfeeble) run: each face casts its spell at the nearest creature and applies the reviewed per-degree conditions, durations and expiry, so all six faces run instead of two.

**Architecture:** A hash-pinned table `data/spell-degree-rows.json` (one row per spell: save, area, four degree rows in the vocabulary `applyNpcAbilityDegree` already applies); a new module `scripts/spell-degree-cast.mjs` (`castSpellDegreeRow`) reaching the combat core through an injected `SPELL_DEGREE_CORE`; `runCastStep` (`scripts/hazard-routine-cast.mjs`) dispatches a new face kind `degreeSpell`; one core line in `dungeon-combat.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-hazard-spell-degree-rows-design.md` (Refs #3685, #3449).

**Depends on:** nothing unmerged (#3449's castSpell step and `applyNpcAbilityDegree` are on `main`).

## Global Constraints

- **Texts (pf2e 8.7.2; read each spell from the pack, never memory):** Sleep (5-ft burst, Will): success a -1 status penalty to Perception for 1 round; failure Unconscious for 1 minute; critical failure for 1 hour. Paralyze (1 creature, Will): success Stunned 1; failure Paralyzed 1 round; critical failure Paralyzed 4 rounds plus a new Will save at the end of each of its turns. Blindness (1 creature, Fortitude): success Blinded until its next turn begins (`targetNextTurnStart`); failure Blinded 1 minute; critical failure Blinded with no expiry; `immuneSeconds: 60`. Enfeeble (1 creature, Fortitude): success Enfeebled 1 until the start of the caster's next turn (`actorNextTurnStart`, the hazard's own turn); failure Enfeebled 2 for 1 minute; critical failure Enfeebled 3 for 1 minute. The wheel casts rank 3, DC 24, attack +14 (the step's own numbers).
- **Table:** `data/spell-degree-rows.json`, rows `{ key, spell, spellUuid, descriptionHash, save, area, degrees, reviewer, fixture }`; `descriptionHash` is the hash of the pack spell's text via `descriptionHash` (`npc-prose-table.mjs`), computed with a throwaway script from the pack, never typed; a changed text disables the row (whole-or-nothing). `area` is `{ kind: "single" }` or `{ kind: "burst", feet }` (Sleep: burst 5 centred on the nearest creature). `degrees` use the degree vocabulary of `npc-area-degree.mjs`' validator (conditions with `durationSeconds`, `rounds`, the `actorNextTurnStart`/`targetNextTurnStart` markers, timed penalties, `immuneSeconds`); the validator is reused, not copied.
- **Module `spell-degree-cast.mjs`:** `castSpellDegreeRow(core, caster, targets, spell, row): Promise<{ results }|null>` casts through the same proxy path as the other faces (`withProxyCaster`), rolls each target's save through `core.rollSaveWithReactions`, then `core.applyDegree(combat, caster, item, target, degree, { dc })` for that target's degree row. Every target rolls its own save; a failing target never stops the others; never imports `dungeon-combat.mjs` (#2388).
- **Core:** one frozen `SPELL_DEGREE_CORE = { castSpellEntry, rollSaveWithReactions, applyDegree: applyNpcAbilityDegree, ... }` line in `dungeon-combat.mjs` in the style of `AREA_DEGREE_CORE`; the exact member list is what Task 1 finds the cast needs; `module.mjs` wires it into the hazard cast core (`setHazardCastCore`). No logic in the frozen file; source-pin tests apply.
- **Faces:** the Wheel's faces 1, 2, 4, 6 become `kind: "degreeSpell"` (`CAST_KINDS` and `validateCastStep` accept it: `save` required, resolved from the table row, `areaFeet` optional); a face whose table row is missing or whose spell hash changed stays a GM card with the plain-words reason (`deps.report`, #3705). The unwired case (`castStepsUnwired`) includes a `degreeSpell` face without the new core. `GM_SPELL_TICKET` text updates.
- **Paralyze's recurring save** reuses the existing `repeat: { atTurnEnd: true }` ongoing record; Task 1 reads what that record automates for a non-NPC carrier (a hazard's proxy, a PC target) and writes it in the PR body; any part left to the GM becomes a card line. No new mechanism.
- **Left out:** a general spell engine, other spells (the table grows a row per spell when needed), creatures' spell debuffs (the bare-condition path stays). `dungeon-combat.mjs`: only the one core line. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| spell text | the pack spell item `system.description.value` HTML | the same | npc-prose-table.mjs `descriptionHash` |
| face | `{ face, name, spellUuid, kind, save?, areaFeet? }` in `data/hazard-routines.json` | n/a | hazard-routine-cast.mjs:5 |
| condition on a live actor | a condition ITEM (`actor.getCondition(slug)`, `slug` lowercase, `value` number) | pack condition slug | dungeon-combat.mjs applyNpcAbilityDegree |
| degree row | `{ conditions: [{ slug, value?, durationSeconds?|rounds? }], immuneSeconds?, none? }` | n/a | dungeon-combat.mjs:15769 |
| expiry | the `npcAbilityExpiry` combat store, advanced on turn change and the world clock | n/a | applyNpcAbilityDegree |
| ongoing record | `repeat: { atTurnEnd: true }` entries in `ongoing-schedule.mjs` | n/a | npc-ongoing-execute.mjs:281 |

## Review Focus

- Each face at each degree applies exactly the row's conditions, durations and expiry entries (Sleep, Paralyze, Blindness, Enfeeble).
- Sleep's burst catches an ally of the nearest creature, and each creature rolls its own save.
- Blindness records the 60-second immunity: a second cast inside it applies nothing.
- A changed Sleep text keeps face 1 a GM card with the plain-words reason; the other faces still run.
- A creature immune to a condition, or already holding a worse one, is reported and never errors; pack-shaped and live-shaped condition slugs both match.
- A target with no readable save or a throwing apply never stops the rest of the burst, and never throws out of the routine.

## File Structure

- Create `data/spell-degree-rows.json`, `data/schema/spell-degree-rows.schema.json`, `scripts/spell-degree-cast.mjs`, `tests/spell-degree-cast.test.mjs`, `tests/spell-degree-rows-table.test.mjs`.
- Modify `scripts/hazard-routine-cast.mjs`, `data/hazard-routines.json`, `scripts/dungeon-combat.mjs` (the core line), `scripts/module.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS; extend `tests/hazard-routine-cast*.test.mjs`.

---

### Task 1: Live reads

**Files:** none (read-only; results go in the PR body).

- [ ] **Step 1: Read-only code and live reads** (ops-verifier or a read-only REST query, no writes): (a) what the `atTurnEnd` ongoing record (`ongoing-schedule.mjs`, `npc-ongoing-execute.mjs`) automates for a hazard-cast Paralyze on a creature (the save, the stage change, the end) and what it leaves to the GM; (b) which collaborators `castSpellEntry`/`castAreaSpellAndApplySaves` and the area-degree executors need from the core (the exact `SPELL_DEGREE_CORE` members); (c) the live shape of a degree row's `durationSeconds` markers (`actorNextTurnStart`, `targetNextTurnStart`) when the actor is a hazard's proxy caster view; (d) the proxy caster's `item` for `applyDegree` (which item a hazard-cast degree is attributed to).

### Task 2: The table and the cast module

**Files:** Create `data/spell-degree-rows.json`, `data/schema/spell-degree-rows.schema.json`, `scripts/spell-degree-cast.mjs`; Test `tests/spell-degree-rows-table.test.mjs`, `tests/spell-degree-cast.test.mjs`.

**Interfaces:**
- Produces: `validateSpellDegreeTable(table): string[]`; `loadSpellDegreeTable(fetchJson): Promise<table>`, `getSpellDegreeTable()`; `spellDegreeRowFor(table, spellItem, hashOf): row | null` (hash-pinned); `castSpellDegreeRow(core, caster, targets, spell, row): Promise<{ results } | null>`.

- [ ] **Step 1: Write the failing tests** (unlinked Wheel of Misery with its real pack routine, creatures as live actors with conditions as items and saves as statistics, `core` spies): the table validates and every row's hash equals the pack spell's; each face at each degree applies exactly the row's conditions, durations and expiry entries; Sleep's burst catches an ally of the nearest creature and each creature rolls its own save; Blindness records `immuneSeconds: 60` and a second cast inside it applies nothing; a changed spell text returns no row (face stays a card); a target whose apply throws does not stop the others; slugs match in the pack and live shapes; malformed rows (unknown save, empty degrees, bad area) fail validation.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/spell-degree-rows-table.test.mjs tests/spell-degree-cast.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the schema, the loader and validator (reusing the area-degree degree validator), the four rows (hashes from the pack via a throwaway script; reviewer lines citing the pack text and this plan) and `castSpellDegreeRow`.
- [ ] **Step 4: Run to verify pass:** the same files. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3685): a reviewed spell-degree table and its cast module"`.

### Task 3: The faces, the core and the docs

**Files:** Modify `scripts/hazard-routine-cast.mjs`, `data/hazard-routines.json`, `scripts/dungeon-combat.mjs`, `scripts/module.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`; Test `tests/hazard-routine-cast*.test.mjs`.

- [ ] **Step 1: Write the failing tests:** `validateCastStep` accepts a `degreeSpell` face and rejects one with a bad save; `castStepsUnwired` is true for a `degreeSpell` face without the core; `runCastStep` on faces 1, 2, 4, 6 casts and applies the row (`deps.spellDegreeCore` spy) and returns 1; a missing row or changed hash returns null with the plain-words reason; faces 3 and 5 are unchanged; the real Wheel routine row in `data/hazard-routines.json` validates with the four faces switched.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/hazard-routine-cast*.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** the face kind and dispatch in `runCastStep`; the four faces switched in the data (hashes of the routine row unchanged); the `SPELL_DEGREE_CORE` line in `dungeon-combat.mjs` and its wiring in `module.mjs`; the table loaded at ready beside the other tables.
- [ ] **Step 4: Run to verify pass:** the cast tests, `tests/hazard-routines-data.test.mjs`, the `dungeon-combat.mjs` source-pin tests (`grep -ln "dungeon-combat.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `spell-degree-cast.mjs` imported by `hazard-routine-cast.mjs`, the new core in `dungeon-combat.mjs`/`module.mjs`, the #3449 paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Wheel Of Misery takes its turn on each face (the d6 forced by the ops-verifier's own scratch means): Sleep makes the burst Unconscious on a failure and the expiry is recorded; Paralyze, Blindness (with the 60-second immunity) and Enfeeble apply their conditions; a second Blindness inside 60 s applies nothing.
- [ ] **Step 7: Commit** `git commit -m "feat(#3685): the Wheel of Misery runs its condition-spell faces"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the hash-pinned table with four rows (Task 2); the cast module and its core (Tasks 2-3); the faces switched, a missing row or changed hash stays a card (Task 3); Paralyze's recurring save through the existing record, first read in Task 1; other users and a general engine left out; the five spec tests (Tasks 2-3).
- Found beyond the spec: `CAST_KINDS`, `validateCastStep` and `castStepsUnwired` need the new kind; the member list of `SPELL_DEGREE_CORE` is fixed by Task 1(b); `GM_SPELL_TICKET` text changes.
- Left to code reads at implementation: Task 1's four results and the pack text of the four spells.
- Types: `degreeSpell`, `SPELL_DEGREE_CORE`, `castSpellDegreeRow`, `spellDegreeRowFor`, `validateSpellDegreeTable` are named the same in every task.
