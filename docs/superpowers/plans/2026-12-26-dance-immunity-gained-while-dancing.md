# Dance of Death: A Creature That Gains the Immunity While Dancing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A creature already dancing (a `forcedActions` record) that gains the Dance of Death's immunity (auditory or mental, or Deafened) keeps dancing with its count frozen, and the GM gets one whisper per dancer per dance at the routine step saying so, with the paste-able call that clears that dance.

**Architecture:** The routine's save step (`runSaveStep`, `scripts/hazard-routine-save.mjs`, the #3682 immune filter at ~254) already reads each target's immunity through `immuneToAny`; at that point a target that is immune AND carries a dance record gets one note, remembered by a new `immuneNoted` field on the existing `forcedActions` record (`scripts/forced-actions.mjs`) so clearing the dance clears the memory. Release logic is out: this is the specifier's reading where the rules are silent.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-dance-immunity-gained-while-dancing-design.md` (Refs #3763, #3682, #3450).

**Depends on:** #3682 (merged: `hazard-immunity.mjs`, the filter in `runSaveStep`). Shares `forced-actions.mjs` with the #3701 plan (dancing Stride report: it edits `spendDancingActions`; separate functions, rebase only).

## Global Constraints

- **Reading (a ruling where the book is silent, recorded as the specifier's call, not RAW):** a permanent immunity gained mid-effect does not end the effect (Player Core, Temporary Immunity "doesn't prevent or end ongoing effects"; pf2e removes no existing condition). The dance continues: the creature keeps spending its dance actions and its count stays frozen (#3682 already drops it from the save). Nothing releases it.
- **The note:** at the routine save step, a target that is immune (by the same `immuneToAny` read #3682 uses, Deafened counted as in the Prelude) AND has a dance record (`readForcedActions(actor)` non-null) and no `immuneNoted` gets ONE GM whisper: "<name> is now immune to <type>; the rules don't say whether a gained immunity ends a dance already under way, so it keeps dancing. Release it by hand if you rule otherwise." plus the paste-able line that clears that dance (an empty-form write; never `actor.unsetFlag`, which does not clear on an unlinked token's synthetic actor: use the module's `clearForcedActions` call text as the other cards show it). Words in `lang/en.json`.
- **Memory:** `immuneNoted: true` on the `forcedActions` record, written with the record's own writer so every rebuild of the record keeps it (`setForcedActions`, `stampSpent` and any other rewrite of that flag must carry it); `clearForcedActions` removes the whole record, so a later dance notes again. `readForcedActions` returns it.
- **Unchanged:** the save, the troop's segments (the troop actor's immunities, as #3682), spending and the count of a not-immune dancer; a creature not dancing or not immune is untouched; no new hooks (detection only where the routine already reads immunity; a creature that gains the immunity and leaves before the next routine step is never noted).
- **Left out:** a release button and any release logic. `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| record | actor flag `pf2e-dungeon-crawl.forcedActions`: `{ source, count, kind, fraction, spent?, immuneNoted? }` | n/a | forced-actions.mjs:28-40 |
| immunities | `actor.system.attributes.immunities` (prepared; class instances with `type`), read by `immuneToAny(actor, types, { traits, onUnreadable })` | `system.attributes.immunities` plain objects | hazard-immunity.mjs:46 |
| the step | `runSaveStep`'s `.filter` at ~254 collects `immuneLines`; `deps.post`, `deps.whisper` | n/a | hazard-routine-save.mjs:254 |
| writers of the flag | `setForcedActions`, `stampSpent`, `clearForcedActions` (all in forced-actions.mjs) | n/a | forced-actions.mjs:35,173,52 |

## Review Focus

- A dancer who gained auditory immunity is noted once at the next routine step, keeps its count and spends its dance actions as before.
- A second round posts no second line (the memory survives `setForcedActions` and `stampSpent` rewrites).
- A Deafened dancer is noted the same way; a creature not dancing, or not immune, is untouched.
- Clearing the dance clears the memory, so a later dance notes again; an unreadable immunity list never notes or throws.

## File Structure

- Modify `scripts/forced-actions.mjs`, `scripts/hazard-routine-save.mjs`, `lang/en.json`; extend `tests/forced-actions.test.mjs`, `tests/hazard-forced-actions.test.mjs` and the `runSaveStep` immunity tests.

---

### Task 1: The memory field and the note

**Files:** Modify `scripts/forced-actions.mjs`, `scripts/hazard-routine-save.mjs`, `lang/en.json`; Test as above.

**Interfaces:**
- Produces: `markImmuneNoted(actor): Promise<void>` and `immuneNoted` on `readForcedActions`'s result (`forced-actions.mjs`); the note inside `runSaveStep`'s immune filter.

- [ ] **Step 1: Write the failing tests** (an unlinked dancing creature with a `forcedActions` record and a prepared `immunities` array in its live shape, class instances): a dancer with auditory immunity is noted once at the routine step (the whisper text and the clear call), keeps its count and still spends its dance actions through `spendDancingActions`; a second `runSaveStep` posts nothing more; `setForcedActions` and `stampSpent` rewrites keep `immuneNoted`; a Deafened dancer is noted; a non-dancing immune creature, a dancing non-immune one and a troop segment case are untouched; `clearForcedActions` then a new dance notes again; an unreadable immunity list adds no note and does not throw; the #3682 immune lines still read as before.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/forced-actions.test.mjs tests/hazard-forced-actions.test.mjs tests/hazard-routine-save*.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** `immuneNoted` on the record (read, write-preserving in every writer, `markImmuneNoted`) and the note in the immune filter through an injected `deps.noteDancingImmune` (so the leaf imports nothing new), and the lang keys.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/hazard-reactions.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch AI creature made to dance, then given auditory immunity: at the next routine step the GM sees exactly one note with the clear call; the creature still spends its dance actions; the next round adds none; clearing the dance and re-dancing notes again.
- [ ] **Step 6: Commit** `git commit -m "feat(#3763): note a dancer that gains the immunity"`.

## Gate

- Targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: none (a field on the existing record and a dep call; if an import changes, run `update-architecture-docs`).
- Live check (Step 5); the ticket goes to `verification`. The ruling is the specifier's reading where the book is silent: the dispatcher accepts or rules otherwise.

## Self-review

- Spec coverage: the dance continues (no release code); one note per dancer per dance with the clear call (Task 1); the memory on the existing record (Task 1); no new hooks; the five spec tests (Task 1).
- Found beyond the spec: `stampSpent` and `setForcedActions` rebuild the flag from named fields, so a new field is dropped unless every writer carries it (tested); the note is passed in as a dep because `hazard-routine-save.mjs` must not import combat code.
- Left to code reads at implementation: the exact whisper wiring in `runSaveStep`'s deps, the troop-segment actor the record lives on, and the clear-call text the other dance cards use.
- Types: `immuneNoted`, `markImmuneNoted`, `noteDancingImmune` are named the same in every step.
