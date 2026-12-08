# selfEffectOutsideGrammar Gap Screen: Per-Ability Annotation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record the #1589 screen in the #1024 golden audit: each of the 29 `selfEffectOutsideGrammar` abilities names its owning capability ticket(s) (#1743, #1744, #1590, #1685, #1674, #1671, #1700, #1672, #1747, #1748), with a coverage test. No offered count or `MIN_OFFERED_COUNT` change.

**Architecture:** Data-only extension of the existing mechanism in `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS`, `SCREENED_SHAPES`, `isOwned`, sorted multi-owner arrays from #1587): add `"selfEffectOutsideGrammar"` to `SCREENED_SHAPES`, the entries below to `SCREEN_ABILITY_TICKETS`, regenerate the golden.

**Tech Stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-self-effect-outside-grammar-screen-design.md`

## Global Constraints

- #1584 to #1588's plans must be implemented on `origin/main` (`SCREENED_SHAPES` lists `conditionalRider`; `isOwned` and array owners exist). If not, stop and report on #1589; never reimplement them. Never run in parallel with any ticket that regenerates `tests/fixtures/npc-self-ability-audit.json`; rebase and regenerate, never hand-merge the golden.
- Map is keyed by ability NAME across shapes. New entries (ability strings exactly as in the golden; 29 abilities, 37 rows). A bracket is an array of owners, stored sorted ascending:
  - **#1743 (form swaps and teleport):** Death Gasp, Change Shape, Fold Form, Shed Armor, Metabolize Mutagen, Change Characters, Shadow Step.
  - **#1744 (item/scene-gated heals):** Rebuild, Dunk in Wax, Consume Berries, Absorb the Bloom, Silver Sustenance, Water Healing. **Swig is already mapped to 1744 by #1588; do not touch it.**
  - **#1590 (allies and groups):** Artificer's Command, Enraging Whistle, Call Dancers.
  - **Owned elsewhere:** Claim Corpse **[1674, 1685]**; Bully the Departed **[1671, 1700]**; Shadow Rapier 1700; All Are One 1672.
  - **#1747 (vocabulary gaps):** Harden Chitin, Crimson Shroud, Beseech the Spirits, Pray to the Rotting God, Recalibrate, Defensive Slam.
  - **#1748 (casts a spell):** Don Mask 1748; Telepathic Ballad **[1590, 1748]**.
  - Count check: 7 + 6 + 3 + 4 + 6 + 2 = 28 new plus Swig = 29; the coverage test enforces that every `selfEffectOutsideGrammar` ability in the golden is owned.
- Where one of these names is already in the map from an earlier screen (check before editing: any name appearing in two shapes keeps its single entry, and a conflicting existing owner is merged into a sorted array, never overwritten), the worker reports the merge on #1589.
- `shapeTickets.selfEffectOutsideGrammar` stays 1589 (tracker).
- Test/tool-fixture only: no `scripts/` change, no offered-count change, `MIN_OFFERED_COUNT` stays 97. The regenerated golden changes ONLY by new `abilityTickets` entries and the per-entry `ticket`/`tickets` fields of these abilities; every `rows` entry and count is unchanged (verify by diff).
- Regenerate with `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`.
- Patch bump `module.json` above `origin/main`'s at merge. Architecture impact: none. Deployment impact: none. The worker leaves #1589 OPEN as a tracker: merge with explicit `--subject/--body` using only "Refs #1589" (no close/fix/resolve words before an issue number, even negated); remove `in progress`/`claimed`; comment pointing at #1747 and #1748. #1747 and #1748 need their own specs and are not part of this plan.

## Review Focus

- A `selfEffectOutsideGrammar` ability with no owner fails the coverage test (Task 1).
- Multi-owner abilities (Claim Corpse, Bully the Departed, Telepathic Ballad) render as sorted `tickets` arrays with no `ticket` key (Task 1 test).
- Swig keeps its #1588 owner and earlier annotations are untouched (Task 1 test).
- The golden diff is only the annotations (Task 1 verification).

---

### Task 1: Annotate the 29 abilities

**Files:**
- Modify: `tools/npc-self-audit.mjs` (`SCREENED_SHAPES` gains `"selfEffectOutsideGrammar"`; `SCREEN_ABILITY_TICKETS` gains the entries), `tests/npc-self-parse-coverage.test.mjs`, `tests/npc-self-audit.test.mjs` (only if its screened-shape assertions enumerate shapes), `tests/fixtures/npc-self-ability-audit.json` (regenerated), `module.json`

**Interfaces:** Consumes the existing `buildAudit(rows, tickets, abilityTickets)`, `SCREENED_SHAPES`, `isOwned`.

- [ ] **Step 1: Write failing tests**: every `selfEffectOutsideGrammar` ability in the golden is owned (fails today); spot checks Death Gasp 1743, Rebuild 1744, Enraging Whistle 1590, Shadow Rapier 1700, All Are One 1672, Harden Chitin 1747, Don Mask 1748; Claim Corpse `[1674, 1685]`, Bully the Departed `[1671, 1700]`, Telepathic Ballad `[1590, 1748]`; Swig still 1744; the other screened shapes' annotations unchanged; `buildAudit(liveRows, golden.shapeTickets, golden.abilityTickets)` equals `golden`.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-audit.test.mjs tests/npc-self-parse-coverage.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the data and regenerate the golden; diff it (only the allowed changes).
- [ ] **Step 4: Run** `npx vitest run tests/npc-self*.test.mjs` — Expected: PASS. Bump `module.json` (patch) after re-reading `origin/main`'s.
- [ ] **Step 5: Commit** `git add tools tests module.json && git commit -m "#1589: per-ability owners in the self-parse audit"`

### Planner decisions (spec was silent)

- Multi-owner abilities use the spec's own listing order, stored sorted ascending.
- Swig is left to #1588's entry rather than re-asserted here, so a merge-order slip cannot create two different owners.
- No live playtest; #1589 stays open as a tracker with no lifecycle label after merge.
