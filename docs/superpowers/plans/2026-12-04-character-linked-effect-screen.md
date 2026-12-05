# characterLinkedEffect Gap Screen: Per-Ability Ticket Annotation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record the #1584 screen in the #1024 golden audit: add a per-ability ticket map beside `shapeTickets` so each `characterLinkedEffect` remainder row names the ticket that owns its ability (#1668, #1669, #1586 or #1590) instead of only the shape ticket (#1584), and add a coverage test that every such ability has an owner. No offered count or `MIN_OFFERED_COUNT` change. #1585 reuses this mechanism (its own plan).

**Architecture:** `tools/npc-self-audit.mjs` `buildAudit(rows, tickets, abilityTickets)` gains an optional per-ability map `{ [abilityName]: number | { neverOffered: string } }` echoed into the golden as `abilityTickets` (only abilities present in the remainder) and applied to ranked remainder entries (`ticket` overrides the shape ticket; `neverOffered` replaces it with a reason and no ticket). The regenerate path in `tests/npc-self-parse-coverage.test.mjs` carries the map forward like it carries `shapeTickets`, and a new test asserts every ability in a screened shape has an owner or a reason.

**Tech Stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-character-linked-effect-screen-design.md`

## Global Constraints

- Test-fixtures-and-tools change only: no `scripts/` change, no parser change, no offered-count change. `MIN_OFFERED_COUNT` stays 97 and the ratchet passes unchanged. The regenerated golden changes ONLY by the new `abilityTickets` key and the per-entry `ticket` values of the 16 abilities; every `rows` entry and every count is byte-for-byte unchanged (verify with a diff before committing).
- The map for `characterLinkedEffect` (from the spec's screen; the sixteen abilities of the 37 rows): `Rage`, `Tainted Rage`, `Drunken Rage`, `Celestial Rage`, `Armag's Rage`, `Badger Rage`, `Ruinous Rage`, `Tempest Rage`, `Renewed Vigor`, `Fanatical Frenzy`, `Divine Frenzy`, `Scent of Blood` -> 1668; `Blood Frenzy`, `Poison Frenzy` -> 1669; `Stoke the Fervent` -> 1590; `Bully's Rage` -> 1586. Use the exact ability strings in `tests/fixtures/npc-self-ability-audit.json` (apostrophes as they appear there; they currently read `Armag's Rage` and `Bully's Rage`).
- Shape-level `shapeTickets.characterLinkedEffect` stays 1584 (the tracker; #1584 stays open until #1668 closes).
- The coverage test in `tests/npc-self-parse-coverage.test.mjs` (ability-owner test) is generic over `SCREENED_SHAPES = ["characterLinkedEffect"]` exported from `tools/npc-self-audit.mjs` so #1585 adds `statefulResource` by editing one constant.
- Regenerate with the existing flag: `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`; review the diff.
- Patch bump `module.json` above `origin/main`'s at merge time. Architecture impact: none. Deployment impact: none. The worker leaves #1584 OPEN (tracker): merge with an explicit `--subject/--body` and no closing keyword, and move the label to `verification`? No: no live playtest applies; remove `in progress`/`claimed`, leave the issue open with no lifecycle label and a comment pointing to #1668/#1669; do not close it.

## Review Focus

- A `characterLinkedEffect` ability missing from the map fails the coverage test (Task 1 test, by temporarily removing an entry in the test's own fixture, not the committed golden).
- The golden diff contains only the `abilityTickets` key and the ranked entries' `ticket` fields (Task 1 verification).
- Abilities outside the screened shapes keep their shape ticket exactly as before (Task 1 test).

---

### Task 1: Per-ability ticket map in the audit, golden and coverage test

**Files:**
- Modify: `tools/npc-self-audit.mjs` (`buildAudit`, `SCREENED_SHAPES`), `tests/npc-self-parse-coverage.test.mjs` (regenerate path carries `abilityTickets`, new owner test), `tests/fixtures/npc-self-ability-audit.json` (regenerated), `tests/npc-self-audit.test.mjs` (extend for `buildAudit` unit cases), `module.json`

**Interfaces:**
- Produces: `buildAudit(rows, tickets = {}, abilityTickets = {}) -> audit` where `audit.abilityTickets` is the input map restricted to abilities present in the remainder (sorted by key) and each `remainder.ranked[i]` gets `ticket` = `abilityTickets[ability]` when it is a number, else the shape ticket as before; `SCREENED_SHAPES: readonly string[]`.

- [ ] **Step 1: Write failing tests**: in `tests/npc-self-audit.test.mjs`: `buildAudit` with an `abilityTickets` entry overrides the shape ticket for that ability only, echoes the map, drops entries for abilities not in the rows, and with no third argument is identical to today's output (existing cases unchanged); in `tests/npc-self-parse-coverage.test.mjs`: `golden.abilityTickets` has an owner for every ability whose rows have `shape` in `SCREENED_SHAPES` (fails today), `buildAudit(liveRows, golden.shapeTickets, golden.abilityTickets)` equals `golden`.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-audit.test.mjs tests/npc-self-parse-coverage.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** `buildAudit`/`SCREENED_SHAPES`; update the regenerate block to read and pass `abilityTickets`; seed the 16-entry map in the test file's regenerate path (or a small `ABILITY_TICKETS` constant exported from `tools/npc-self-audit.mjs` used when the golden has none) so `UPDATE_NPC_SELF_AUDIT=1` produces it; regenerate the golden and diff it (only the allowed changes).
- [ ] **Step 4: Run** `npx vitest run tests/npc-self-audit.test.mjs tests/npc-self-parse-coverage.test.mjs tests/npc-self*.test.mjs` — Expected: PASS. Bump `module.json` (patch) after re-reading `origin/main`'s.
- [ ] **Step 5: Commit** `git add tools tests module.json && git commit -m "#1584: per-ability ticket map in the self-parse audit"`

### Planner decisions (spec was silent)

- The map is a top-level `abilityTickets` key (peer of `shapeTickets`), with `{ neverOffered: reason }` entries reserved for #1585's Chromatic Aegis (supported by `buildAudit` here so #1585 only adds data).
- `SCREENED_SHAPES` is one constant so #1585 is a one-line extension plus its map entries.
- No live playtest: #1584 stays open as a tracker with no lifecycle label after the PR merges.
