# Choice Socket Owner Note Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record that `registerChoiceSocket` is registered by the sibling module `deck-of-many-more-things` (so this module must not call it), correct the allowlist reason, and add a guard so every exported `register*Socket` has a caller or a reasoned allowlist entry. No behaviour change.

**Architecture:** A header comment in `scripts/player-choice.mjs`; a changed reason string and a new guard `describe` in `tests/socket-registration-ready.test.mjs` (the file's own `src`, `ALLOWLIST`, `offendingCalls` helpers).

**Tech Stack:** Vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-choice-socket-owner-design.md` (#2644)

## Global Constraints

- Do NOT call `registerChoiceSocket` or `askPlayer` from this module: the deck module (0.74.0, `scripts/module.mjs` line 7 import by relative path from `../../pf2e-dungeon-crawl/scripts/player-choice.mjs`, line 210 `Hooks.once("ready", registerChoiceSocket)`) registers it on every client; a second registration gives two dialogs and two `choice-response` messages per `choice-request`. Do not remove the code (the deck module uses it) and do not touch the deck repo.
- Header note text (above `export const SOCKET` in `scripts/player-choice.mjs`, after the existing shared-channel comment): `registerChoiceSocket and askPlayer are consumed by deck-of-many-more-things, which owns their registration (module.mjs Hooks.once("ready", registerChoiceSocket)); this module must not register them (#2644: a second listener would double every dialog).`
- The allowlist reason for `registerChoiceSocket` becomes: `player-choice.mjs: registered by the sibling module deck-of-many-more-things 0.74.0 (its module.mjs, Hooks.once("ready", registerChoiceSocket)); never called here on purpose (#2644)`.
- Guard (new `describe("exported register*Socket functions (#2644)", ...)`): collect every `export (async )?function register\w*Socket` in `scripts/*.mjs` (reuse `src`); each one must either have a call somewhere in `scripts/` (a line that mentions the name and is not a comment, an import/import-list member, or its own `function` declaration) or be a key of `ALLOWLIST` with a non-empty string reason; every `ALLOWLIST` key must still be an exported `register*Socket` (stale entries fail). The guard is a pure function `checkSocketExports(srcMap, allowlist): { unregistered: string[], emptyReason: string[], stale: string[] }` in the test file so it can be tested on injected inputs.
- Deployment impact: a comment and a test only; no world reload. Targeted tests only; no `module.json` edits (the comment edit is under `scripts/`, so the release job versions it).

## Live data shape

Not a live-data change: the evidence is the installed sibling module's source, checked by the specifier in the live world. Task 1 Step 1 re-confirms it read-only (`grep -n registerChoiceSocket` in the installed deck module's `scripts/module.mjs`); if the line is gone, stop and message the planner.

## Review Focus

- A newly exported `register*Socket` with no caller and no allowlist entry fails the guard naming it. Task 1.
- An allowlist entry with an empty reason fails. Task 1.
- A stale entry (function no longer exported) fails. Task 1.
- The real tree passes: every other `register*Socket` (Flurry, Triangle Shot, Devoted Guardian, Battle Medicine, Monster Hunter, No Cause for Alarm, Room Description, Unveil Secret, Strategic Assessment, Physical Dice, Dungeon Action) has a caller. Task 1.

---

### Task 1: Note, reason and guard

**Files:** Modify `scripts/player-choice.mjs` (comment only), `tests/socket-registration-ready.test.mjs`.

- [ ] **Step 1:** Confirm read-only that the installed deck module still imports and ready-registers `registerChoiceSocket` (see Live data shape).
- [ ] **Step 2: Write the failing tests** in `tests/socket-registration-ready.test.mjs`: `checkSocketExports` on injected sources: an exported `registerXSocket` with no caller and no allowlist → in `unregistered`; with an allowlist reason → clean; with reason `""` → in `emptyReason`; an allowlist key not exported → in `stale`; a called one → clean. Plus the real-tree test: all three arrays are empty for `src` and `ALLOWLIST`.
- [ ] **Step 3: Run to verify failure:** `npx vitest run tests/socket-registration-ready.test.mjs` (the real-tree test fails or the helper is undefined). **Step 4: Implement** the helper and describe block, update the allowlist reason, add the header note. **Step 5: Run, PASS.** Also run the ~31 whole-`scripts/` scan guards, `tests/combat-module-cycles.test.mjs` and `tests/dungeon-combat-reexports.test.mjs` through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. **Commit** `test(#2644): record who registers the choice socket and guard register*Socket exports`.
- [ ] **Step 6:** PR "Refs #2644, stays open" (no closing keyword), automerge with explicit `--subject/--body`; #2644 to `in review`, then `verification`. No live check is needed beyond the read-only grep; deployment impact none.

## Self-review

Spec design 1, 2, 3 and 4 each map to Task 1 (comment, reason, guard, no behaviour change); testing paragraph Step 2; architecture none.
