# Petrifying Gaze Per-Target History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Petrifying Gaze (Basilisk and the five Dracoliscks) becomes `auto`: a failed save with no tagged Slowed gives a tagged Slowed 1 for 1 minute; a failed save with a Slowed tagged as from Petrifying Gaze petrifies permanently; a Slowed from anything else never petrifies.

**Architecture:** One new entry in the #1097 aura-linked table (`scripts/npc-aura-linked-abilities.mjs`) using its `priorState` / `greater` machinery. `priorState` gains an optional `taggedBy`; `evaluatePriorState` (`scripts/aura-linked-save.mjs` ~line 36) then counts only a condition of that slug carrying `flags.pf2e-dungeon-crawl.sourceFamily === taggedBy`. A condition spec may carry `sourceFamily`; `applyNpcAbilityDegree` (`scripts/dungeon-combat.mjs` ~21217) passes it through `applyConditionWithReactions` so the created condition item is flagged. The tag lives on the condition, so it lapses with it.

**Tech Stack:** Node ESM, vitest, Foundry v14 / pf2e 8.5.

**Spec:** `docs/superpowers/specs/2026-12-04-petrifying-gaze-history-design.md`

## Global Constraints

- Entry: `name: "Petrifying Gaze"`, `save: "fortitude"`; ONE entry if the six creatures' texts share enough `verifiedText` strings (the Dracolisk text differs only in the blood-restoration sentence; the DC comes from the item), else one entry per differing text. **Read the real item text of all six creatures** (the fixture rows in `tests/fixtures/npc-save-ability-slice.json` and the pack items) and copy `verifiedText` verbatim from them, covering the "hasn't already gained the slowed condition from Petrifying Glance or this ability ... gains Slowed 1" sentence and the "permanently turned to stone" sentence; the table's matcher then picks by text.
- Descriptor: `priorState: { kind: "condition", slug: "slowed", taggedBy: "petrifyingGaze" }`; `degrees = failures(degree([cond("slowed", 1, 60)  with sourceFamily "petrifyingGaze"]))` (critical failure = failure; success and critical success none); `greater.failure = degree([cond("petrified")])` with a `gmNote` that the creature is permanently petrified (blood restoration is by hand; Dracolisk: "fresh dracolisk or basilisk blood no more than 1 hour old"); the save carries the `inflicts:slowed` and `inflicts:petrified` roll options (discover how the executor takes extra roll options from a descriptor; reuse it). No `immuneUntil`/once-per-turn (the text gives none).
- Slowed 1 lasts 1 minute (60 s): specifier's call following Petrifying Glance, recorded in the entry's reviewer comment.
- `cond(slug, value, durationSeconds)` helper gains an optional fourth argument `sourceFamily`; the condition object is `{ slug, value, durationSeconds, sourceFamily? }`. `priorState` WITHOUT `taggedBy` is byte-for-byte unchanged (Medusa's Focus Gaze and all #1097 tests pass unmodified).
- Tag writing: when the condition is applied (including via `applyConditionWithReactions`), set `flags.pf2e-dungeon-crawl.sourceFamily` on the created condition item. **Discover** how that function creates/increases conditions (pf2e may merge into an existing condition item or use `increaseCondition`); the tag must end on the item `getCondition(slug)`/the actor's `itemTypes.condition` returns. Check the tagged-lookup scans every condition item of that slug (not just the first).
- Untagged Slowed + failed save: apply nothing new beyond the rules above (Slowed already at least 1 is "already at least that" and is NOT re-tagged), and whisper/append the GM note: "Slowed present but not tagged as from Petrifying Gaze; if it came from Petrifying Glance, the creature is petrified." (spec item 6). Planner decision: an existing untagged Slowed >= the applied value is never retro-tagged, so a spell's Slowed cannot become a petrify trigger.
- Eligibility: the target must be able to see the creature, otherwise no save (spec item 7). **Discover** how the aura-linked/gaze flow filters targets (look for a visual/sight/`gaze` trait filter in `buildNpcAbilityCandidates`/the shape code); reuse it. If none exists for a single-target 30 ft ability, add the smallest filter in the entry's shape handling and say so in the PR.
- Out of scope: Petrifying Glance automation (#1646), blood restoration automation, changes to Focus Gaze.
- #935 audit: the six `Petrifying Gaze` rows (`tests/fixtures/npc-save-ability-audit.json`: the six per-creature rows plus the `blockedBy` summary entry "Petrifying Gaze creatureCount 6", and the aggregate counters) change from `reportOnly`/`unparsedInline` to `auto`/`auraLinked`. **Regenerate** the fixture exactly as #1097 did (find the generator in the audit test/script) and review that only these rows and counters move. The ratchet constants move up accordingly.
- Patch bump `module.json` above `origin/main`'s at merge time. Architecture impact: none (no new file or import edge; if `aura-linked-save.mjs` needs a new import for the tag constant, run `update-architecture-docs`). Deployment impact: none (`scripts/`, tests only).

## Review Focus

- A Slowed from a spell (untagged) followed by a failed Gaze save does NOT petrify and produces the GM note (Task 2 test).
- A tagged Slowed that expired or was removed no longer petrifies on the next failure; the next failure re-applies Slowed 1 (Task 2 test).
- A success or critical success changes nothing; a critical failure is treated as a failure (Task 2 test).
- `priorState` without `taggedBy` still counts any Slowed (Medusa's Focus Gaze petrifies on a plain Slowed; Task 1 test).
- A target that cannot see the source gets no save (Task 2 test).

---

### Task 1: `taggedBy` prior state and the condition tag

**Files:**
- Modify: `scripts/aura-linked-save.mjs` (`evaluatePriorState`), `scripts/dungeon-combat.mjs` (`applyNpcAbilityDegree` / `applyConditionWithReactions` tag pass-through)
- Test: `tests/aura-linked-save.test.mjs` (extend, or the file that tests `evaluatePriorState`), `tests/dungeon-combat-npc-save-outcomes.test.mjs`

**Interfaces:**
- Produces: `evaluatePriorState({ target, priorState: { kind: "condition", slug, taggedBy? }, source })` — with `taggedBy`, `affected` is true only if some condition item of `slug` on the target's actor has `flags["pf2e-dungeon-crawl"].sourceFamily === taggedBy`; without it unchanged. A condition spec `{ slug, value, durationSeconds, sourceFamily? }` results in the created condition item flagged `flags.pf2e-dungeon-crawl.sourceFamily`.

- [x] **Step 1: Write failing tests**: tagged Slowed -> affected; untagged Slowed -> not affected; Slowed tagged with another family -> not affected; no Slowed -> not affected; two Slowed items (one untagged, one tagged) -> affected; `priorState` without `taggedBy` and an untagged Slowed -> affected (unchanged); malformed actor -> `{ affected: false }` without throwing; applying a condition spec with `sourceFamily` leaves the flag on the created item (stub the condition creation seam the existing outcome tests use).
- [x] **Step 2: Run** `npx vitest run tests/aura-linked-save.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** the lookup and the tag pass-through (run the condition-creation discovery first and record the mechanism used in the PR).
- [x] **Step 4: Run** the same command plus `npx vitest run tests/npc-aura-linked-abilities.test.mjs` — Expected: PASS.
- [x] **Step 5: Commit** `git add scripts tests && git commit -m "#1607: tagged prior-state for aura-linked abilities"`

### Task 2: The Petrifying Gaze entry, notes and eligibility

**Files:**
- Modify: `scripts/npc-aura-linked-abilities.mjs` (entry, `cond` helper's `sourceFamily` argument, `CREATURES` mapping used by `auraLinkedAuditRows`), `scripts/dungeon-combat.mjs` (untagged-Slowed GM note; eligibility if needed), `tests/fixtures/npc-save-ability-audit.json` (regenerated), `tests/fixtures/npc-save-ability-slice.json` (expectations for the six rows if they are asserted there)
- Test: `tests/npc-aura-linked-abilities.test.mjs`, `tests/dungeon-combat-npc-save-outcomes.test.mjs`, the audit test

**Interfaces:**
- Consumes: Task 1's `taggedBy` and `sourceFamily`.
- Produces: the table entry; `auraLinkedAuditRows()` lists the six creatures for it (the `CREATURES` index mapping must stay aligned: extend it for the new entry's creatures rather than relying on array position alone, or the audit's creature names will be wrong).

- [x] **Step 1: Write failing tests**: all six creatures (real item texts from the fixtures) resolve to the entry via `findAuraLinkedAbility`, and a text whose `verifiedText` changed does not; first failure applies a tagged Slowed 1 with a 60 s expiry; failure with a tagged Slowed petrifies and notes the blood restoration; critical failure behaves as failure; success/critical success change nothing; untagged Slowed + failure -> no petrify, no new condition, GM note posted with the exact spec text; tagged Slowed removed -> next failure re-applies Slowed 1; an out-of-sight target gets no save; the save's roll options include `inflicts:slowed` and `inflicts:petrified`; `auraLinkedAuditRows` names the six creatures; audit fixture and ratchet counters updated and only these rows move.
- [x] **Step 2: Run** `npx vitest run tests/npc-aura-linked-abilities.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs` plus the audit test file — Expected: FAIL.
- [x] **Step 3: Implement** the entry (reviewer comment: DCs 22/28, Slowed 1 minute rationale, critical failure = failure, the Glance gap and #1646), the note, eligibility if needed, and regenerate the audit fixture.
- [x] **Step 4: Run** `npx vitest run tests/npc-aura-linked-abilities.test.mjs tests/aura-linked*.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs tests/npc-save*.test.mjs` and the audit test, then the full `npx vitest run` — Expected: PASS. Bump `module.json` (patch) after re-reading `origin/main`'s.
- [x] **Step 5: Commit** `git add scripts tests module.json && git commit -m "#1607: Petrifying Gaze history via a tagged Slowed"`

### Planner decisions (spec was silent)

- One table entry for all six creatures if the shared text allows (the DC is read from each item); otherwise one per differing text.
- An existing untagged Slowed at or above the applied value is never retro-tagged (otherwise a spell's Slowed could become a petrify trigger).
- The worker sends the ticket to `verification` after merge: a live check needs a Basilisk gaze on a PC twice, and once on a PC slowed by a spell. #1646 (Glance) is the follow-up that removes the GM note.
