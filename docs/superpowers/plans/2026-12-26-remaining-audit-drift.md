# Remaining Audit Drift: Marked-Toggle Slug Fallback and Two Unmapped Creatures Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The marked-toggle audit tool stops writing `slug: null` and regenerates its fixture with only `totalEffects` 850 to 878 changed; the two creatures new in pf2e 8.7.2 (Vexgit, Nuglub) are mapped to an environment only if the owner accepts it.

**Architecture:** `tools/audit-toggle-marked-effects.mjs` reads the shared `sluggify` (exported from `tools/lib/choice-effect-classify.mjs`, landed with #2700) as its slug fallback (`doc?.system?.slug ?? sluggify(doc?.name)`) at every slug read (lines ~63, ~90-91); the fixture is regenerated once; the environment merge is a separate owner-gated task.

**Tech Stack:** Node ESM tools, vitest, pf2e 8.7.2 packs at `~/pf2e-data/packs/pf2e`.

**Spec:** `docs/superpowers/specs/2026-12-26-remaining-audit-drift-design.md` (Refs #2182, #1909, #2180, #2700, #1046, #1272).

**Depends on:** #2700 (the shared `sluggify` helper): CLOSED and on `main` (`tools/lib/choice-effect-classify.mjs:13`), so no helper is added here. Task 3 additionally waits on an owner decision (see below).

## Global Constraints

- **Finding (specifier's runs against 8.7.2):** character reactions: no drift (2 offered, 2 in fixture). Marked toggles: the five audit rows identical in content, but the tool wrote `slug: null` on every row and an empty `effects` list because the checkout's JSON has no `system.slug` (same root cause as #2700); real change: `totalEffects` 850 to 878 (new effects, none marked-toggle rows). Environments: Vexgit and Nuglub (Bestiary 2) are unmapped; the tool's `--merge` maps both to `planar` with source `audit` (reverted: a mapping is an owner review item).
- **Slug fallback:** `sluggify(name)` (drop `'` and `’`, then slug), imported from `tools/lib/choice-effect-classify.mjs`; applied everywhere the tool reads `system.slug` (the row's `slug`, the `kept` set and the `effects` filter/map at ~90-91, which also use `e.system.slug`) so the five rows and their `effects` list populate. A document that has a real `system.slug` keeps it.
- **Fixture:** regenerate `tests/fixtures/marked-toggle-audit.json` once (`PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-toggle-marked-effects.mjs`, see the tool header for the exact script/npm name); the diff may change ONLY `totalEffects` (850 to 878): same five rows, same slugs, same `effects`. **Caution:** the committed fixture holds real slugs, so a regeneration that still shows `slug: null` or an empty `effects` means the fix did not take; any other movement fails review (stop and report).
- **Environments (owner-gated, Task 3):** merge Vexgit and Nuglub through `tools/audit-creature-environments.mjs --merge` ONLY after the owner accepts `planar` for them; the owner's answer is recorded on the ticket (asked through the ops-verifier, never by the worker). If declined they stay unmapped (today's behaviour) and Task 3 is skipped; the ticket then closes on Tasks 1-2.
- **No reviewed table is re-pinned** (no `descriptionHash` table changes). **Left out:** the feat audits (#2700), the transformation audit (#2180), the six #1909 fixture tools (no drift). Agents never bump `module.json`. Deployment impact: none for Tasks 1-2 (tool and fixture); Task 3 changes `data/` and needs a world reload.

## Live data shape

| Field | Shape | How checked |
|---|---|---|
| pack effect doc | JSON with `name`, `system.rules`, NO `system.slug` in the checkout (live items derive it) | tools/audit-archetype-feats.mjs:251, #2700 |
| audit row | `{ slug, markSlug, classification, actions, reason }` | tools/audit-toggle-marked-effects.mjs:63 |
| fixture | `{ totalEffects, rows[5], effects[{ slug, rules }] }` | tests/fixtures/marked-toggle-audit.json |
| environment map | creature-to-environment table with `source: "audit"` entries | tools/audit-creature-environments.mjs |

## Review Focus

- A document with no `system.slug` gets the sluggified name; one with a slug keeps it.
- The regenerated marked-toggle fixture differs only in `totalEffects`.
- `tests/marked-toggle-effects.test.mjs` passes against the regenerated fixture.
- The environment merge touches only Vexgit and Nuglub and only with the owner's acceptance.

## File Structure

- Modify `tools/audit-toggle-marked-effects.mjs`, `tests/marked-toggle-effects.test.mjs` (or the audit tool's test), `tests/fixtures/marked-toggle-audit.json`; Task 3: the environments data file the tool's `--merge` writes.

---

### Task 1: Confirm the helper and read the two creatures

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Confirm `sluggify` is exported from `tools/lib/choice-effect-classify.mjs` on `main` and read its exact behaviour; list every `system?.slug` read in `tools/audit-toggle-marked-effects.mjs`. Read Vexgit's and Nuglub's pack entries and name the rule in `tools/creature-environment-patterns.mjs` that yields `planar` (a fiend or celestial trait, or habitat prose); post that on the ticket for the owner's decision through the ops-verifier.

### Task 2: The slug fallback and the fixture

**Files:** Modify the tool, its test and the fixture.

- [ ] **Step 1: Write the failing test:** the tool writes the sluggified slug for a document with no `system.slug` (an apostrophe name too), keeps a real slug, and the five rows plus their `effects` list come out populated; `tests/marked-toggle-effects.test.mjs` against the new fixture.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/marked-toggle-effects.test.mjs $(ls tests | grep -i "audit-toggle" | sed 's#^#tests/#')` Expected: FAIL.
- [ ] **Step 3: Implement** the fallback at every slug read and regenerate the fixture; `git diff` must show only `totalEffects` moving.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/dungeon-combat-marked-toggle.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "fix(#2182): the marked-toggle audit reads a sluggified slug"`.

### Task 3: Merge Vexgit and Nuglub (only after the owner accepts planar)

**Files:** the environments data file written by `--merge`.

- [ ] **Step 1:** Proceed only when the ticket records the owner's acceptance of `planar` (else skip this task and say so in the PR body). Run `node tools/audit-creature-environments.mjs --merge`, confirm the diff adds exactly Vexgit and Nuglub (`source: "audit"`), and run the environments tests (`ls tests | grep -i environment`). Expected: PASS.
- [ ] **Step 2: Commit** `git commit -m "feat(#2182): map Vexgit and Nuglub to planar"`.

## Gate

- Targeted tests and the whole-`scripts/` scan guards pass; the regeneration diff is only `totalEffects`; CI `test` is green.
- **Deployment impact:** none for Tasks 1-2; Task 3 (if run) needs a world reload. Architecture impact: none.
- No live check; the ticket may close on CI once Tasks 1-2 merge and Task 3 is merged or declined.

## Self-review

- Spec coverage: the slug fallback through the shared helper (Task 2; the helper has landed, so none is added); the one-time fixture regeneration with the `totalEffects`-only rule (Task 2); the environments merge behind the owner decision (Task 3); the two tests (Task 2); the reading of the `planar` rule (Task 1).
- Found beyond the spec: #2700 is closed and the helper exists, so the spec's "if not landed" branch does not apply; the tool reads `system.slug` in three places (row, kept set, effects map), not one.
- Left to code reads at implementation: the exact list of slug reads and the environments file path (Task 1).
- Types: `sluggify` is named the same in every task.
