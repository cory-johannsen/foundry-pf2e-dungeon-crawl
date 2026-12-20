# Magus and Gunslinger Review Record Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The empty Magus and Gunslinger allowlist is recorded as correct: a reviewed fixture gives every one of the 88 audited feats an outcome, a route and a one-line reason, a ratchet test fails on an unreviewed feat, and the stale comment points at the record. No behaviour changes.

**Architecture:** A new fixture `tests/fixtures/magus-gunslinger-review.json` beside the audit fixture `tests/fixtures/magus-gunslinger-feat-audit.json` (88 `entries`: 38 `override`, 21 `partial`, 29 `unsupported`, none `parses`); a new test `tests/magus-gunslinger-review.test.mjs`; the comment in `scripts/feat-action-allowlist.mjs` (line ~59) replaced.

**Tech Stack:** Vitest, JSON fixtures.

**Spec:** `docs/superpowers/specs/2026-12-20-magus-gunslinger-review-design.md` (#3148)

## Global Constraints

- Fixtures, one test and a comment only: no world reload (deployment impact none); still a tests/scripts-comment change, so it gets a version from the release job. No allowlist entry is added; `magusGunslinger` stays `new Set([])`.
- Record rows (one per audited entry, keyed by `slug`): `{ slug, name, outcome: "handled" | "not offered", route, shape?, reason }`. `handled` rows are the 38 `override` entries and copy their `shape` from the audit (route `handled-elsewhere`, reason "handled by <shape>"). `not offered` rows take a route from the closed list `reaction-or-initiative`, `strike-sequence`, `reload-composition`, `strike-rider`, `tracked-state`, `magus-recharge-or-special`, `choice-effect`, `handled-elsewhere` and a one-line reason from the spec.
- The 50 non-override feats by route (names from the spec; the worker maps each to its audit slug and the test checks the union is exactly the audit's non-`override` rows; if a name does not map, stop and message the planner):
  - `reaction-or-initiative` (9): Dazzling Block, Greenwatch Veteran, Into the Fray, One Shot One Kill, Spell Retaliation, Spring the Trap, Stolen Spell, Sustaining Steel, Ten Paces. Reason: the trigger (a block, a spell, rolling initiative) belongs to the reaction and initiative families.
  - `strike-sequence` (13): Bullet Split, Rebounding Assault, Drifter's Juke, Two-Weapon Fusillade, Finish The Job, Stab and Blast, Triggerbrand Salvo, Triggerbrand Blitz, Break Them Down, Wind Them Up, Touch and Go, Dance of Thunder, Drifter's Wake. Reason: several Strikes in order, two-weapon or combination-weapon mode and loaded-firearm state.
  - `reload-composition` (7): Covered Reload, Raconteur's Reload, Thoughtful Reload, Quick Draw, Spinning Crush, Clear a Path, Black Powder Boost. Reason: an Interact or reload combined with another action.
  - `strike-rider` (4): Flesh Wound, Ricochet Shot, Ghost Shot, Deadeye. Reason: a single Strike with a rider the shape does not carry.
  - `tracked-state` (8): Blood in the Air (a foe damaged in the last minute and now concealed), Seize an Advantage (last action was Dirty Trick), Cauterize (an ally taking persistent bleed damage), Grim Swagger (a check against every creature's Will DC), Blast Lock (a lock), Surface Tension (a broken weapon), Bullet and a Broadside (a siege weapon), Shattering Shot (an alchemical bomb).
  - `magus-recharge-or-special` (7): Recharging Flurry, Spell Crash, Unsheathing the Sword-Light, Running Recharge, Whirlpool's Pull (Spellstrike state), Halyard Strike (a rope or grappling target), Cannonball Fall (a fall rider).
  - `choice-effect` (1): Pistolero's Challenge (also a candidate in #3147's audit).
  - `handled-elsewhere` (1): Spellstrike ("unsupported" by shape but handled by `scripts/spellstrike.mjs`).
  The spec's group counts (9+13+7+4+8+7+1) total 49 plus Spellstrike; the audit's non-override count is 50; if the mapping shows a different set, reconcile in Task 1 Step 1 and message the planner with the difference.
- Follow-up tickets (the reporter's, after the record lands, one per route with clear AI value): strike sequences with firearm state, reload compositions, the Spellstrike-recharge feats. Say so in the PR body; this plan builds no override.
- Left out: building any override, the 38 handled feats' own tests, Spellstrike itself.
- The comment in `scripts/feat-action-allowlist.mjs` (`// #997: magus and gunslinger feats. Empty: ...`) is replaced by: `// #997/#3148: empty on purpose: none of the 88 audited feats classifies "parses"; every other feat's route and reason is in tests/fixtures/magus-gunslinger-review.json.`; keep the #3134 sentence about Arcane Cascade intact.

## Live data shape

Not a live-data change: the fixture is derived from `tests/fixtures/magus-gunslinger-feat-audit.json` (real 8.7.2 feat texts, entries `{ name, slug, pack, type, actionType, actions, traits, frequency, selfEffect, description, outcome, reason, shape }`), the same compendium shape every audit fixture uses; no live actor or item field is read.

## Review Focus

- A newly audited feat with no review row fails the test naming it. Task 1.
- A `not offered` row with an empty route or reason, or a route outside the closed list, fails. Task 1.
- A non-empty `magusGunslinger` set without a matching `parses` audit row fails; the set equals the audit's `parses` slugs (today none). Task 1.
- The 38 overrides' shapes in the record equal the audit's. Task 1.

---

### Task 1: The record, the ratchet and the comment

**Files:**
- Create: `tests/fixtures/magus-gunslinger-review.json`, `tests/magus-gunslinger-review.test.mjs`
- Modify: `scripts/feat-action-allowlist.mjs` (the comment only)

- [ ] **Step 1: Write the failing test** `tests/magus-gunslinger-review.test.mjs`: every audit `entries[].slug` has exactly one review row and no review row is orphaned; `handled` rows are exactly the audit's `override` entries with equal `shape`; every `not offered` row has a `route` from the closed list and a reason of more than 10 characters; the route group sizes equal the spec's counts (9, 13, 7, 4, 8, 7, 1, 1) unless Step 1's reconciliation changed them (then the test carries the reconciled numbers and a comment naming the difference); the `magusGunslinger` allowlist (`FEAT_ACTION_ALLOWLISTS` or the export the existing `tests/feat-action-allowlist.test.mjs` reads at line ~74) equals the audit's `parses` slugs, which is empty; a synthetic extra audit entry makes the first assertion fail (test the pure checker on an injected audit, so no real file is edited).
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/magus-gunslinger-review.test.mjs`, FAIL (fixture missing).
- [ ] **Step 3:** Write the fixture: list every audit entry's slug and name with a script-free, reviewed record (rows for the 38 overrides copy their `shape`; the 50 others follow the Global Constraints' routes and reasons; keep rows sorted by slug). **Step 4:** Replace the stale comment. **Step 5: Run** the new file plus `tests/feat-action-allowlist.test.mjs tests/feat-population-audit.test.mjs tests/feat-audit-report.test.mjs`, PASS. **Commit** `test(#3148): a reviewed record for the Magus and Gunslinger feats`.

### Task 2: Gate and PR

- [ ] **Step 1:** Run the four files through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` together with the ~31 whole-`scripts/` scan guards (the comment edit touches `scripts/`); green.
- [ ] **Step 2:** PR "Refs #3148, stays open" (no closing keyword), automerge with explicit `--subject/--body`; the body lists the three follow-up routes for the reporter; #3148 to `in review`, then `verification` (the ops-verifier confirms the test is green on main; no live check). Deployment impact: none.

## Self-review

Spec design 1 Global Constraints and Task 1; 2 Task 1; 3 Task 1 Step 4; 4 Global Constraints (follow-ups). Testing paragraph: Task 1 Step 1. Architecture impact none.

## Review notes

- The spec's route counts sum to 49 plus Spellstrike (50); Step 1's reconciliation against the audit decides any difference.
