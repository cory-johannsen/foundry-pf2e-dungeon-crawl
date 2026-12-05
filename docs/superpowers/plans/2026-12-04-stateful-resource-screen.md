# statefulResource Gap Screen: Per-Ability Annotation and Chromatic Aegis Reason Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record the #1585 screen in the #1024 golden audit using the per-ability ticket map introduced by #1584: each `statefulResource` ability names its owning capability ticket (#1671 to #1675), and Chromatic Aegis is recorded as correctly never offered with a reason instead of a ticket. A coverage test asserts every `statefulResource` ability has an owner or a reason. No offered count or `MIN_OFFERED_COUNT` change.

**Architecture:** Data-only extension of #1584's mechanism: add `"statefulResource"` to `SCREENED_SHAPES` and six entries to the per-ability map in `tools/npc-self-audit.mjs`/the audit regenerate path; regenerate the golden.

**Tech Stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-stateful-resource-screen-design.md`

## Global Constraints

- **Depends on #1584's plan being merged first** (it introduces `abilityTickets`, `SCREENED_SHAPES` and the `{ neverOffered }` entry form in `buildAudit`). If those do not exist on `origin/main` when work starts, stop and report on #1585 (do not reimplement them; the dispatcher should hold this ticket until #1584 merges).
- Map entries (exact ability strings from `tests/fixtures/npc-self-ability-audit.json`): `Forced Regeneration` -> 1671; `Stitch Skin` -> 1672; `Interpose` -> 1673; `Abandon Body` -> 1674; `Undying Myth` -> 1675; `Chromatic Aegis` -> `{ neverOffered: "a unique, GM-narrated adventure-ending scene (destroys a hazard, becomes immune, vanishes)" }`. Shape ticket `shapeTickets.statefulResource` stays 1585 (tracker; #1585 stays open until its capability tickets close). The Chromatic Aegis ranked entry carries the reason and no `ticket`.
- Test/tool-fixture change only: no `scripts/` change, no offered-count change, `MIN_OFFERED_COUNT` stays 97. The regenerated golden changes ONLY by the six `abilityTickets` entries and the per-entry `ticket`/`neverOffered` fields of those six abilities; every `rows` entry and count is unchanged (verify by diff).
- Regenerate with `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`.
- Patch bump `module.json` above `origin/main`'s at merge time. Architecture impact: none. Deployment impact: none. The worker leaves #1585 OPEN as the tracker (merge with an explicit `--subject/--body`, no closing keyword; remove `in progress`/`claimed`; comment pointing at #1671-#1675).

## Review Focus

- Chromatic Aegis has a reason and no ticket; a `statefulResource` ability with neither fails the coverage test (Task 1 test).
- The golden diff contains only the six annotations (Task 1 verification).
- #1584's `characterLinkedEffect` annotations are untouched (Task 1 test).

---

### Task 1: Annotate the six abilities

**Files:**
- Modify: `tools/npc-self-audit.mjs` (`SCREENED_SHAPES` gains `"statefulResource"`; the seeded ability map gains the six entries), `tests/npc-self-parse-coverage.test.mjs`, `tests/npc-self-audit.test.mjs` (extend), `tests/fixtures/npc-self-ability-audit.json` (regenerated), `module.json`

**Interfaces:** Consumes #1584's `buildAudit(rows, tickets, abilityTickets)`, `SCREENED_SHAPES`, and `{ neverOffered }` entries.

- [x] **Step 1: Write failing tests**: every `statefulResource` ability in the golden has a numeric owner or a `neverOffered` reason (fails today); Chromatic Aegis's ranked entry has `neverOffered` and no `ticket`; the other five carry their tickets; `characterLinkedEffect` entries unchanged; `buildAudit(liveRows, golden.shapeTickets, golden.abilityTickets)` equals `golden`.
- [x] **Step 2: Run** `npx vitest run tests/npc-self-audit.test.mjs tests/npc-self-parse-coverage.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** the data and regenerate the golden; diff it (only the allowed changes).
- [x] **Step 4: Run** `npx vitest run tests/npc-self*.test.mjs` — Expected: PASS. Bump `module.json` (patch) after re-reading `origin/main`'s.
- [x] **Step 5: Commit** `git add tools tests module.json && git commit -m "#1585: per-ability tickets and Chromatic Aegis reason in the self-parse audit"`

### Planner decisions (spec was silent)

- Serialization: this must merge after #1584 (shared mechanism and the same golden file); both edit `tests/fixtures/npc-self-ability-audit.json`, so never run them in parallel.
- No live playtest; #1585 stays open as a tracker with no lifecycle label after the PR merges.
