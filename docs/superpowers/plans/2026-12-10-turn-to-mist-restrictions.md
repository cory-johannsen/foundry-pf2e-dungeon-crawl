# Turn to Mist: Fast Healing and the Remaining Restrictions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The four `turn-to-mist|*` prose entries (vampire, Lenore, Zinogyvaz, Ezio Gaeta; 14 stat blocks, one text) lose fast healing while in the form and carry Vapor Form's restrictions (no spells, item activation or manipulate actions).

**Architecture:** `assumeForm` gains an optional `suspends: ["fast-healing"]` field (validated in `scripts/npc-prose-table.mjs`, case at line 96). `scripts/form-state.mjs` gains pure helpers to find and restore suspended rules and `leaveForm` restores them on every exit; `scripts/npc-prose-execute.mjs` (`case "assumeForm"`, line 215) suspends them on entry and stores what it suspended in the form record. A world-load sweep restores stale records. The restriction half reuses #1554's `restricts` values and `formDropsCandidate`; the four entries in `data/npc-prose-abilities.json` just list them.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-turn-to-mist-restrictions-design.md` (#1556; the restriction half depends on #1554)

## Global Constraints

- `suspends` is validated against the closed list `["fast-healing"]`; while the form lasts the module sets `ignored: true` on the actor's own `FastHealing` rule elements with `type: "fast-healing"` (regeneration is left alone). The form record stores which items and rules were suspended. Every form exit restores them: Dismiss, Revert, combat end, the effect deleted by hand, and a stale record found at world load (restored first, so a crash cannot leave a vampire without healing). No other entry has `suspends`.
- All four `turn-to-mist|*` entries get `suspends: ["fast-healing"]` and `restricts: ["melee-attack", "ranged-attack", "cast-spell", "activate-item", "manipulate-action"]`; their `limitations` shrink to the Dismiss cost note; each stays pinned by `descriptionHash`. Everything else is as shipped (physical resistance 8, precision immunity, fly 10, unlimited duration, Dismiss costing 1 action).
- The transformation audit fixture shows the Turn to Mist rows as fully modeled.
- **Depends on #1554 for Task 3 only** (`cast-spell`, `activate-item`, `manipulate-action` in `FORM_RESTRICTS` and `formDropsCandidate`). Tasks 1-2 have no dependency.
- Foundry 14 only. Deployment impact: none. Architecture impact: none expected (edits to existing files); Task 4 runs `update-architecture-docs` and commits only if it changes.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **What `ignored` is:** PF2e rule elements honor an `ignored` property on the rule source (set on the item's `system.rules[i]`), so suspension is an `item.update({ "system.rules": rulesWithIgnored })`, one update per affected item. The worker confirms against `RuleElementPF2e` in the installed pf2e that a source rule with `ignored: true` is not run, and that FastHealing then does not tick; the test pins the written shape.
- **Record shape:** the form record gains `suspended: [{ itemId, ruleIndexes: number[] }]` (only rules that were not already ignored, so restoring never un-ignores a rule the GM disabled by hand).
- **Restore path:** `restoreSuspended(actor, record)` in `form-state.mjs` reads the record's `suspended`, sets `ignored` false on exactly those rules (skipping missing items), and is called from `leaveForm` BEFORE the effect item is deleted, inside the existing `LEAVING` claim so racing exits restore once. `leaveForm` is the single funnel for Dismiss (`npc-prose-execute.mjs:308` via `endForm`), Revert (`:247`), combat end (`endForms`) and the effect-deleted hook (`onFormEffectDeleted`, `:89`), so no other call site changes.
- **Stale record at world load:** `currentForm` (`form-state.mjs:36`) already clears a record whose effect item no longer exists; it now also restores `suspended` in that branch (fire-and-forget like the existing unset). Plus a `ready` sweep `restoreStaleSuspensions()` registered in `module.mjs` beside the other `Hooks.once("ready", ...)` lines (702-708) that visits every actor with a form record and runs the same check, GM client only.
- **Suspend order on entry:** create the form effect, enter the form record, THEN suspend and write `suspended` into the record (so a crash between leaves a record with no suspension; the reverse could leave suspended rules with no record, which the sweep could not find). The sweep also restores any rule whose item carries a `flags.pf2e-dungeon-crawl.suspendedBy` marker with no matching form record: the suspension step writes that marker on each affected item.
- **Actors with no fast healing:** `suspends` finds nothing and records an empty list; nothing is written.

## Review Focus

- A vampire with fast healing 10 enters the form: the FastHealing rule is ignored and the next tick heals nothing; Dismiss, Revert, combat end, hand-deleting the effect each restore it exactly once.
- A creature with regeneration and fast healing: only fast healing is suspended; regeneration still ticks.
- A rule the GM had already ignored stays ignored after the form ends.
- A crash after entering the form: the world-load sweep restores the rules and clears the stale record.
- Re-entering Vapor Form while already in it (replacement) does not double-suspend or lose the original rules.
- A creature in the form cannot cast, activate items or take manipulate/attack actions (Task 3), yet can Dismiss and move.
- Other forms (Crystalline Dust Form, Sand Form) have no `suspends` and are unchanged.

---

### Task 1: `suspends` validation and the pure suspend/restore helpers

**Files:**
- Modify: `scripts/npc-prose-table.mjs` (`PROSE_SUSPENDS = ["fast-healing"]`, validator at the `assumeForm` case near line 120), `scripts/form-state.mjs` (`fastHealingRules(actor)`, `suspendRules(actor)`, `restoreSuspended(actor, record)`)
- Test: `tests/npc-prose-table.test.mjs` (add), `tests/form-state-suspends.test.mjs` (new)

**Interfaces:**
- Produces: `fastHealingRules(actor): { item, indexes }[]` (rules with `key === "FastHealing"`, `type === "fast-healing"`, not already ignored); `suspendRules(actor): Promise<{ itemId, ruleIndexes }[]>`; `restoreSuspended(actor, suspended): Promise<void>`.

- [x] **Step 1: Write failing tests:** the validator accepts `suspends: ["fast-healing"]` and rejects `["regeneration"]` and a non-list; `fastHealingRules` finds fast healing and not regeneration (`type: "regeneration"`) and skips an already-ignored rule; `suspendRules` writes `ignored: true` on exactly those rules (and a `suspendedBy` item flag) and returns the record; `restoreSuspended` clears them, skips a deleted item, and leaves a hand-ignored rule alone; an actor with none writes nothing.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/npc-prose-table.test.mjs tests/form-state-suspends.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.** Confirm the pf2e `ignored` behavior as noted above.
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: assumeForm suspends fast healing helpers (Refs #1556)"
```

### Task 2: Enter, exit and stale-record restoration

**Files:**
- Modify: `scripts/npc-prose-execute.mjs` (`assumeForm` case: suspend after `enterForm`, store `suspended` in the record), `scripts/form-state.mjs` (`leaveForm` restores before deleting the effect; `currentForm`'s stale branch restores; `restoreStaleSuspensions(actors)`), `scripts/module.mjs` (the `ready` sweep)
- Test: `tests/npc-prose-turn-to-mist-suspend.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** entering a `suspends` form suspends and records; each exit (Dismiss, Revert, combat end, effect deleted, replacement by another form) restores exactly once even when two exits race; the stale-record read restores and clears; the `ready` sweep restores a marked item with no record; a form without `suspends` writes nothing.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-prose-turn-to-mist-suspend.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command plus the #1077 form tests (`tests/form-state*.test.mjs`, `tests/npc-prose*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: fast healing is suspended in a form and restored on every exit (Refs #1556)"
```

### Task 3: The four entries and the restrictions (needs #1554 merged)

**Files:**
- Modify: `data/npc-prose-abilities.json` (the four `turn-to-mist|*` entries: `suspends`, full `restricts`, trimmed `limitations`, updated `summary`/`reviewer`), `tests/fixtures/npc-transformation-audit.json` (Turn to Mist rows modeled)
- Test: `tests/npc-prose-turn-to-mist.test.mjs` (new)

- [ ] **Step 1: If `formDropsCandidate` is not on `origin/main` (#1554 unmerged), stop and tell the dispatcher; Tasks 1-2 may merge alone with the entries unchanged.**
- [ ] **Step 2: Write failing tests:** each of the four entries validates, keeps its `descriptionHash` and carries `suspends` and the five restrictions; in the form, spell, item-activation and manipulate/attack candidates are dropped and Dismiss and movement remain; fast healing is ignored then restored; the audit rows read modeled.
- [ ] **Step 3: Run to verify failure:** `npx vitest run tests/npc-prose-turn-to-mist.test.mjs` Expected: FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify pass:** same command plus `tests/npc-prose*.test.mjs`, `tests/npc-transformation-audit*.test.mjs`. Expected: PASS. Commit:
```bash
git add data tests
git commit -m "feat: Turn to Mist loses fast healing and its restrictions apply (Refs #1556)"
```

### Task 4: Architecture check, full suite, version, PR

- [ ] **Step 1:** Run `update-architecture-docs`; commit its output only if it changes `docs/architecture.md`.
- [ ] **Step 2:** `npx vitest run` Expected: PASS.
- [ ] **Step 3:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 4: PR.** Body says "Refs #1556" (no closing keyword) and records the confirmed `ignored` behavior. It needs a live check (a vampire in mist form stops regenerating and cannot cast; returning restores healing), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open.
```bash
git add docs scripts data tests module.json
git commit -m "chore: bump version for #1556"
```
