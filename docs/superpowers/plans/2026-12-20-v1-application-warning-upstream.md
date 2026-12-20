# V1 Application Warning Guard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record that the console "V1 Application framework is deprecated" warning is pf2e's own (`CheckModifiersDialog`), guard against the module ever adding a V1 class, note it in the docs, and audit module-initiated check rolls that could open that dialog on an NPC turn.

**Architecture:** A scan-guard test `tests/no-v1-application.test.mjs` (readdirSync over `scripts/`, like the other whole-scripts guards); one documentation paragraph; a read-only audit whose findings go to the reporter. No `scripts/` change and no suppression.

**Tech Stack:** Vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-v1-application-warning-upstream-design.md` (#2350)

## Global Constraints

- No suppression and no patching of pf2e's dialog; nothing in the module is V1 (the spec's finding; the guard re-proves it).
- Guard patterns, matched on non-comment lines of every `scripts/**/*.mjs` (also `scripts/` subfolders if any): `extends\s+(foundry\.appv1\.api\.)?(Application|FormApplication)\b`, `\bnew\s+Application\s*\(`, `\bFormApplication\b`, `foundry\.appv1`, `\bnew\s+Dialog\s*\(`. `DialogV2` and `ApplicationV2` must not match (`new foundry.applications.api.DialogV2(`, `extends ApplicationV2`, `HandlebarsApplicationMixin` are fine). The failure message names the file:line and points at the spec.
- The pure checker is `findV1Usage(srcMap): string[]` exported from the test file's local helper (or `tools/lib/v1-usage.mjs` if a test helper is wanted by another test; keep it in the test file otherwise), so the planted-class case runs on injected input.
- Docs note: add a short "Known console warnings" paragraph to `docs/architecture.md` (the plan checked: the README has no known-limits section; `grep -n "known limit" README.md docs/architecture.md` returned nothing): the "V1 Application framework is deprecated" warning on a human check dialog comes from pf2e 8.7.2's `CheckModifiersDialog` (a `foundry.appv1.api.Application`) opened by `Check.roll`; our frame `check-roll-intercept.mjs` is the #1034 pass-through; V1 support is removed in Foundry 16; Shift skips the dialog. A `docs/`-only edit is docs-only for versioning; with the new test file the PR is not docs-only and the release job versions it.
- The audit's "dialog-safe" notions in this codebase: a roll call is safe when it passes `skipDialog: true`, or runs inside `withDialogsSuppressed(...)` (`scripts/combat-primitives.mjs`; confirm its definition and what it sets), or is a player-initiated roll. Eight scripts pass `skipDialog` directly (`flurry-of-blows`, `combat-primitives`, `dungeon-scene`, `vicious-swing`, `defensive-advance`, `triangle-shot`, `dungeon-combat`, `combat-leaves-4`).
- Deployment impact: none (a test and docs). Targeted tests only; no `module.json` edits.

## Review Focus

- A planted `class X extends Application`, `FormApplication`, `foundry.appv1` or `new Dialog(` fails the guard naming the file. Task 1.
- `DialogV2`/`ApplicationV2` usage and a V1 name in a comment do not fail. Task 1.
- The repo passes today. Task 1.
- The audit lists each unsafe-looking roll with file:line, who triggers it (AI/agent or a player), and a verdict; none is silently dropped. Task 2.

---

### Task 1: The guard and the docs note

**Files:** Create `tests/no-v1-application.test.mjs`; Modify `docs/architecture.md`.

- [ ] **Step 1: Write the failing tests:** `findV1Usage` on injected sources: each of the five patterns is reported with `file:line`; `new foundry.applications.api.DialogV2(`, `extends foundry.applications.api.ApplicationV2`, and a comment mentioning FormApplication are not; plus the real-tree test (`findV1Usage` over the actual `scripts/` is `[]`). Before the helper exists the file fails to import, which is the expected failure.
- [ ] **Step 2:** `npx vitest run tests/no-v1-application.test.mjs`, FAIL. **Step 3: Implement** the helper and tests; add the docs paragraph. **Step 4:** run it plus the ~31 whole-`scripts/` scan guards, `tests/combat-module-cycles.test.mjs` and `tests/dungeon-combat-reexports.test.mjs` through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`; PASS. **Commit** `test(#2350): guard against V1 Application classes; note the pf2e warning`.

### Task 2: Read-only audit of module-initiated rolls

**Files:** none changed; findings go in the PR body and a comment on #2350.

- [ ] **Step 1:** List every pf2e statistic/check roll call in `scripts/` that is not a player action: `grep -nE "\.roll\(\s*\{|\.roll\(\)|statistic\.roll|\.check\.roll" scripts/*.mjs` (26 object-literal calls lack `skipDialog` today; the specifier counts eight scripts that pass it). For each, read the surrounding code and mark: `skipDialog` present; inside `withDialogsSuppressed`; player-initiated (the roll is for a PC's own action the player triggers); or **unsafe** (a module/AI/agent roll on an NPC or hands-off turn that could open the dialog on the GM's client).
- [ ] **Step 2:** Put the table (file:line, caller, verdict) in the PR body. Send each **unsafe** row to the reporter as a File request (title, file:line, why it can open the dialog, which actor kind); do not create tickets here and do not fix them in this PR. If there are none, say so.
- [ ] **Step 3:** PR "Refs #2350, stays open" (no closing keyword), automerge with explicit `--subject/--body`; comment the finding on #2350 (the pf2e-owned warning, the guard, the audit result). #2350 goes to `in review`; it closes when the guard test and note merge (the reviewer closes it, with a verification comment first).

## Self-review

Spec design 1 Task 1; 2 Task 1; 3 Task 2; 4 Task 2 Step 3; testing paragraph Task 1; architecture documentation line Task 1; deployment none.
