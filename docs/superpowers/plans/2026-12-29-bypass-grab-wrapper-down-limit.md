# Bypass Grab With the Damage Wrapper Down: A Named Limit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Depends on:** #4263's code (Task 3 there routes the Crush Chitin bypass grab through `offerEnemyDamageReactions` with `{ iwrAdjustments, onReactionsSkipped }`; plan `docs/superpowers/plans/2026-12-29-swallow-and-bypass-damage-reactions.md`, patched in the same PR as this plan so its wrapper-down branch is bypass-only). The ticket carries `blocked` until that code is on `main`.

**Goal:** When a bypass-resistance grab runs with the #963 `applyDamage` wrapper not installed, the module says so once per session (console warning) and records "damage reactions skipped: the applyDamage wrapper is not installed" in the AI action record, and the limit is written down where a later change will see it. No safe path is built.

**Architecture:** The `onReactionsSkipped` seam #4263 added is filled by a small pure helper `reactionsSkippedNotice` in `scripts/iwr-bypass-damage.mjs` (a leaf with one import added: none; it only exports the notice factory) and wired at the one Crush Chitin call site in `combat-npc-abilities.mjs`. Prose in the file header and `docs/architecture.md` records the decision.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-bypass-grab-wrapper-down-limit-design.md` (#4294, PR #4295).

## Global Constraints

- Decision (owner-approved 2026-12-29): no wrapper-down safe path. With the wrapper down (an unverified PF2e version outside `VERIFIED_INTERCEPT_PF2E_VERSIONS` = `8.5.0`, `8.7.2`, or an install throw caught at `ready`; the kill-switch setting and another module's libWrapper layer do NOT count as down) the bypass grab applies Crush Chitin's reduction only and offers no damage reactions. Unreachable on 8.7.2.
- One console warning per session (module-level flag; text `pf2e-dungeon-crawl | #4294: damage reactions are skipped for resistance-bypass grabs because the applyDamage wrapper is not installed`), and every skipped grab adds the note "damage reactions skipped: the applyDamage wrapper is not installed" to the grab's AI action record line, GM-visible only (the same `gmLines`/`gmNote` channel the grab uses; never a player-visible result row).
- With the wrapper UP nothing changes: no warning, no note, reactions offered as #4263 builds them. The wrapper's state is read through `isDamageWrapperInstalled()` (`damage-wrapper-state.mjs`), never reimplemented.
- Revisit when the verified PF2e range grows or the wrapper moves to libWrapper only (recorded in the header prose). `scripts/dungeon-combat.mjs` is not edited (#2388). Foundry 14 only; agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Wrapper state | `isDamageWrapperInstalled(): boolean`, `iwrKeysSeen(): number` (`damage-wrapper-state.mjs`); `wrapperInstalled()` is injectable (`iwr-bypass-damage.mjs` deps) | read |
| Callback | `onReactionsSkipped(reason: string)` passed by the Crush Chitin call site into `offerEnemyDamageReactions(..., { iwrAdjustments, onReactionsSkipped })` (#4263 Task 3) | #4263 plan |
| AI action record | the grab's `gmLines`/`gmNote` array reaching `recordAgentAction` (the same channel #4190's geometry lines use) | `combat-npc-abilities.mjs`, #4190 plan |

Fixtures use the real installer's state through injected `wrapperInstalled`.

## Review Focus

- Wrapper down twice in one session: one console warning, two record notes (Task 1).
- Wrapper up: no warning and no note (Task 1).
- A throwing note sink never breaks the grab's damage (Task 1).
- The kill switch off with the wrapper still installed: no skip (Task 1).

## File Structure

- Modify `scripts/iwr-bypass-damage.mjs` (header prose; `reactionsSkippedNotice`, `resetReactionsSkippedNoticeForTests`).
- Modify `scripts/combat-npc-abilities.mjs` (the Crush Chitin call site passes `onReactionsSkipped`).
- Modify `docs/architecture.md` (prose only).
- Test: `tests/bypass-grab-wrapper-down.test.mjs`.

### Task 1: The notice, the call site and the prose

**Files:**
- Modify: `scripts/iwr-bypass-damage.mjs`, `scripts/combat-npc-abilities.mjs`, `docs/architecture.md`
- Test: `tests/bypass-grab-wrapper-down.test.mjs`

**Interfaces:**
- Produces: `reactionsSkippedNotice({ warn = console.warn, note }): (reason: string) => void` — a closure that warns once per module session (shared flag) and calls `note(NOTE_TEXT)` every time inside a try; `NOTE_TEXT = "damage reactions skipped: the applyDamage wrapper is not installed"`; `resetReactionsSkippedNoticeForTests()`.

- [ ] **Step 1: Write the failing tests:** wrapper down (`wrapperInstalled: () => false` through the #4263 helper with the real `reactionsSkippedNotice`): the bypass applies (today's args and key), no reaction is offered, `warn` is called once across two grabs and `note` twice with the exact text; wrapper up: neither is called; a throwing `note` or `warn` does not throw and the damage still applies; the kill-switch setting off with the wrapper installed gives no skip; a source-pin that the file header names the limit (`#4294`) and that `docs/architecture.md` mentions "wrapper is not installed" for the bypass grab.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/bypass-grab-wrapper-down.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the notice factory and pass `onReactionsSkipped: reactionsSkippedNotice({ note: (m) => gmLines.push(m) })` (or the grab's own GM-note array: use the channel `applyNpcGrabSave` already feeds into the record; if it has none, add the line to the grab result's `gmNote`) at the Crush Chitin call site. Write the header prose: when the wrapper is down (unverified PF2e version or install throw; not the kill switch), why a safe path is not built (the reactor's effect re-prepares the IWR arrays, wiping the held view), and when to revisit. Add the same limit to `docs/architecture.md`'s prose for the bypass grab; do not touch the generated graph.
- [ ] **Step 4: Run** the new test, `tests/bypass-damage-reactions.test.mjs` and `tests/iwr-bypass*.test.mjs` (from #4263), `tests/damage-reaction-sites-guard.test.mjs`, the source-pin tests of `combat-npc-abilities.mjs` (`grep -ln "readFileSync" tests/*.test.mjs` naming it) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `docs(#4294): a bypass grab with the damage wrapper down stays bypass-only, and says so`.

## Gate

- The new test and the neighbouring bypass and guard tests pass; the source-pin tests and scan guards pass.
- **Architecture impact:** none (prose in `docs/architecture.md` only; no import change).
- **Deployment impact:** `scripts/` and docs change, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4294, stays open").
- No live check: the wrapper-down case does not occur on a supported install (PF2e 8.7.2); the unit tests cover it.

## Self-review

- **Spec coverage:** no new code path beyond the notice (Constraints, Task 1); one warning per session plus an AI-record note, GM-only (Task 1); the limit documented in the header and architecture prose (Step 3); revisit conditions recorded (Step 3); tests as listed; the companion patch to #4263's plan makes its wrapper-down branch bypass-only so the two plans agree.
- **Decisions beyond the spec:** the skip is reported through #4263's `onReactionsSkipped` callback so the notice stays out of the helper leaf; the note goes through the grab's existing GM-note channel; the plan patch to #4263 (same PR) removes its held-window merge.
- **Type consistency:** `reactionsSkippedNotice`, `onReactionsSkipped`, `NOTE_TEXT`, `isDamageWrapperInstalled` named the same throughout.
- **Proportion:** one small task.
