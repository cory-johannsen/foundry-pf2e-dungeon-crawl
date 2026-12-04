# NPC Save-Ability Overrides Batch (#1352) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Screen the top-ranked remainder save abilities against their real text, add an override for each that genuinely fits, and ticket every capability gap so none lives only in the audit file.

**Architecture:** Data-only change to the reviewed override table `scripts/npc-ability-overrides.mjs` (entry shape: `name`, `save`, `verifiedText`, `descriptor`, reviewer note) plus tests; then regenerate `tests/fixtures/npc-save-ability-audit.json`. Most of the work expected here is GitHub ticketing, because the planner's fit screen (below) found no candidate that fits.

**Tech Stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-03-npc-save-overrides-batch-design.md`

## Global Constraints

- Scope: `remainder.ranked` entries with `creatureCount >= 4`, excluding Trample (#986), Focus Beauty (#1214) and anything owned by #1102 (sustained), #1103 (afflictions), #1104 (area forced movement / zone-plus-save), #1105 (spell outcomes).
- Overrides only: no new effect kinds, no parser-grammar changes. An override supplies only the outcome (per-degree conditions/penalties, `immuneSeconds`, `targetFilter`, optional `shape`).
- Never offer an ability whose text an override models only partly. If none fit, the PR says so; do not ship an override to hit a number.
- PF2e rules as written; compendium misspellings are read as written, never fuzzy-matched.
- Tickets are filed BEFORE the final audit regenerate; their numbers go in the PR description.
- Patch bump `module.json` above the highest `version` on `origin/main`. Architecture and deployment impact: none.

## Planner's fit screen (read against the real compendium text in `tests/fixtures/npc-save-ability-slice.json`)

Current candidates (autoCount 58; Trample 43 and Focus Beauty 4 excluded by name): 

| Ability (creatures) | Verdict | Missing capability / owner |
|---|---|---|
| Diplomatic Solution (6) | does not fit | initiative-trigger reaction casting Calm (spell outcome, sustain-style break-on-hostile) — #1105 / #1102 |
| Petrifying Gaze (6) | does not fit | per-target history (Slowed 1, then Petrified if already slowed by this ability or Petrifying Glance) — new ticket |
| Shape Ice (6) | does not fit | terrain creation plus alternative Reflex-or-Acrobatics check — new ticket |
| Steal Knowledge (6) | does not fit | chosen skill, penalty on target plus matching bonus granted to the dragon — new ticket |
| Treasure Dive (6) | does not fit | Stride/Burrow through creatures, spell-slot regain, push on path — #1104 |
| Inexorable March (5) | does not fit | Stride pushing creatures, damage if barred, alternative to the save — #1104 |
| Corrupt Water (4) | does not fit | item/liquid effect; save only protects possessed liquids — new ticket |
| Desert Wind (4) | does not fit | Gust of Wind spell cone (forced movement) plus Blinded — #1104 |
| Entangling Rune (4) | does not fit | placed rune that triggers later, one target at a time — new ticket |
| Focus Gaze (4) | does not fit | counteract of magical disguise; save has no condition outcome — new ticket |
| Unveil Secret (4) | does not fit | reveal reaction with misfortune roll-twice, can't-reduce-frightened — new ticket |

Expected result: zero overrides. Task 1 re-verifies this on current `main` so a later PR cannot invalidate it silently.

---

### Task 1: Confirm the candidate list and verdicts

**Files:**
- Test: none (investigation; record verdicts in the PR description)

**Interfaces:**
- Consumes: `tests/fixtures/npc-save-ability-audit.json` `remainder.ranked`.
- Produces: final candidate list and verdicts used by Tasks 2-4.

- [x] **Step 1:** On a fresh `origin/main`, list `remainder.ranked` names with `creatureCount >= 4` and drop the excluded names. If the list differs from the table above, screen each new name the same way (read its real slice text; "fits" only if the whole effect is per-degree conditions/penalties, immunity, target filter and optional shape, with nothing else in the text).
- [x] **Step 2:** For each row of the table confirm the verdict against the item text with `node -e` over the slice (as the planner did). Any row you judge to fit goes to Task 2; otherwise it stays in the table.

### Task 2: Overrides for the candidates that fit (skip if none)

**Files:**
- Modify: `scripts/npc-ability-overrides.mjs`
- Test: `tests/npc-ability-overrides.test.mjs`

**Interfaces:**
- Consumes: the entry shape of existing entries (`Curse of Darkness`, `Unnatural Shriek`, `Bone-Chilling Screech`).
- Produces: one entry per fitting ability.

- [x] **Step 1:** For each fitting ability write failing tests: positive on the real slice item (`mode: "auto"`, expected descriptor degrees), near-miss negative (one changed word in the text disables it), and the existing changed-text guard case.
- [x] **Step 2:** Run `npx vitest run tests/npc-ability-overrides.test.mjs` — Expected: FAIL.
- [x] **Step 3:** Add the entry (`name`, `save`, `verifiedText` strings copied from the real text, `descriptor`, reviewer note naming source book and the PF2e rule read as written; `shape` only if the text states one).
- [x] **Step 4:** Run the same command — Expected: PASS. Commit `#1352: override for <name>`.

### Task 3: Ticket every gap (before regenerating)

**Files:** none (GitHub only)

- [x] **Step 1:** Per missing capability among non-fitting candidates, file one issue (label `enhancement`): list abilities, creature counts and the blocking text. From the table: Petrifying Gaze (per-target history); Shape Ice (terrain plus alternative check); Steal Knowledge (chosen skill with creature bonus); Corrupt Water (item effects); Entangling Rune (placed rune); Focus Gaze (counteract outcome); Unveil Secret (reveal reaction, misfortune). Merge capabilities that turn out identical.
- [x] **Step 2:** Where an existing ticket owns it, comment on it instead of filing: Diplomatic Solution on #1105 (and #1102), Treasure Dive / Inexorable March / Desert Wind on #1104. Do not duplicate.
- [x] **Step 3:** File one umbrella issue for the rest of `remainder.ranked` (names below the cut-off, 199 today), grouped by `shape` with counts from `remainder.shapeCounts`, linking `tests/fixtures/npc-save-ability-audit.json`.
- [x] **Step 4:** Record all issue numbers for the PR description.

### Task 4: Audit regenerate, floor, PR

**Files:**
- Modify: `tests/fixtures/npc-save-ability-audit.json` (only if Task 2 added entries), `tests/npc-ability-parse-coverage.test.mjs` (`MIN_AUTO_COUNT`, the count assertion and title), `module.json`

- [x] **Step 1:** If Task 2 added entries: `UPDATE_NPC_SAVE_AUDIT=1 npx vitest run tests/npc-ability-parse-coverage.test.mjs`, check only the intended rows moved, set `MIN_AUTO_COUNT` (58) and the `{ auto, reportOnly, none }` assertion to the new counts. If none were added: no regenerate and no floor change.
- [x] **Step 2:** `npm test` — Expected: PASS.
- [x] **Step 3:** Bump `module.json`, open the PR (description: verdict table, ticket numbers, and "no candidate fit" when so), automerge; a normal merge that closes #1352 is correct (no live test needed). If the PR changes only docs/tickets, there is no restart and no `ops` ticket.

## Self-review notes

Spec coverage: fit screen with recorded verdicts (table + Task 1), entries/tests (Task 2), audit and ratchet (Task 4), per-capability tickets, existing-ticket comments, umbrella issue (Task 3), tickets before regenerate (ordering Tasks 3 then 4).

## Execution record (2026-12-03)

Task 1: re-screened on main (v0.131.34). Focus Gaze dropped out of the list (now owned by #1097, aura-linked); the other ten verdicts stand: zero overrides. Task 2 skipped (no candidate fits; steps ticked as not applicable). Task 3 tickets: Petrifying Gaze #1607, Shape Ice #1608, Steal Knowledge #1609, Corrupt Water #1610, Entangling Rune #1611, Unveil Secret #1612, umbrella #1613. Comments on #1105/#1102/#1104 for Diplomatic Solution, Treasure Dive, Inexorable March, Desert Wind are left to the dispatcher. Task 4: no regenerate and no floor change; PR step left to the dispatcher.
