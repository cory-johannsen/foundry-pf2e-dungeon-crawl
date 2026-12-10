# Carrying a Grabbed Creature While Swimming Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A drthak, platecarpus, tylosaurus, shui gui or Old Thrasher that holds a grab and swims takes the captive along, instead of releasing it.

**Architecture:** #1385's carry executor already handles Stride and Fly. This adds the `swim` mode to it: `CARRY_MODE_OF` maps the swim move to the table's `swim` key, and `carryActionDescriptor` offers the swim part of an `action` entry (Slither). The swim entries already exist in `data/npc-carry-abilities.json`. Breath is left to #1201's submerged-region reconcile. No new file.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-npc-carry-swim-design.md` (#1906; builds on #1385, #1201, #1095)

## Global Constraints

- Entries carried: Drthak's Pull Under, Platecarpus and Tylosaurus's Aquatic Drag, Shui Gui's Drag Under, Old Thrasher's Into the Deep, and the swim part of the Slither items (`mode: ["stride","swim"]`). Graem and Grinlowe's Pull Under is a maze spell, not a carry: it must stay unmatched (its `descriptionHash` is not in the table).
- Speed cap: 0.5 for Pull Under, Aquatic Drag and Drag Under; 1 for Into the Deep; applied by the existing `carryCappedBudget`.
- Each entry's `conditions` is respected. Drthak's compendium text says Grabbed or Restrained; the worker checks its table entry against the real text and corrects the table if they differ.
- Placement at the end of the move is #1385's `finishCarry` (open adjacent square, `{ teleport: true }`, release and log when none). Swim paths are two-dimensional: elevation is not changed beyond `finishCarry`'s existing behavior, and `restoreElevation` is recorded and restored as today.
- Breath: no new breath code (owner decision). The captive's settled position is reconciled by #1201's `reconcileSubmersion` through the existing token-update hook; a test pins that a swim-carry placement fires it.
- A drifted entry text, an unreadable size or a missing grab record means no carry and the grab releases as today. Non-carriers' swim moves still release the grab.
- Foundry 14 only. Deployment impact: none. Architecture impact: none (no new file or import edge).
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **Three places hard-code Stride and Fly**, all in `scripts/dungeon-combat.mjs`: `CARRY_MODE_OF` (line 15058: add `swim: "swim"`), the per-key mode mapping inside `carryActionDescriptor` (near line 15107: `key === "swim" ? "swim"`, so a Slither action offers its swim move), and the literal `"land"` carry lookup at line 15792 (the worker checks whether it needs a swim sibling or is Stride-only by purpose). The move-time sites (lines 15317, 15933, 16425) already pass `budget.mode`, so a `swim` budget reaches `beginCarryOrRelease` without edits.
- **The Fly restriction** (`carryForbidsFly`) is keyed on `key === "fly"` only and is not touched.
- **Audit:** `tests/fixtures/npc-carry-ability-slice.json` and the prose audit mark the swim rows modeled following #1385's pattern; the hash assertion makes a drifted description fail.

## Review Focus

- A swim move by a non-carrier or a carrier whose entry does not list swim (Haul Away is Stride only): the grab releases.
- Slither on stride and on swim both carry; a Fly move for a Slither creature does not.
- Old Thrasher's Into the Deep moves at full Speed with the captive; Pull Under, Aquatic Drag and Drag Under at half.
- No open adjacent square at the end of a swim: the grab releases and the GM is told.
- The captive placed inside a submerged Region starts Remaining Air; placed outside one, air resets (the #1201 reconcile; no module code added here).
- Graem's maze-spell Pull Under: unmatched, no carry.

---

### Task 1: The swim mode in the carry executor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`CARRY_MODE_OF`, `carryActionDescriptor`, the line-15792 lookup if needed), `data/npc-carry-abilities.json` (the Drthak correction only if its conditions differ from the real text)
- Test: `tests/npc-carry-move.test.mjs` (add swim cases), `tests/npc-carry-vocabulary.test.mjs` (add: the swim move label "carrying X", Slither offered as a swim move)

**Interfaces:**
- Consumes: `carryAllowance({ ..., mode: "swim" })` (already supports `swim`), `beginCarryOrRelease(combat, combatant, "swim", { speedSquares })`.

- [ ] **Step 1: Write failing tests:** a swim move with a live grab for each named entry keeps the grab and caps the budget (0.5 and 1); Slither carries on stride and swim but not fly; Restrained and Grabbed captives per entry conditions (Pull Under carries a Restrained captive); a non-listed swimmer releases; a drifted `descriptionHash` releases; Graem's Pull Under text does not match; the carry action descriptor for Slither lists `swim` among its modes; the move label reads "carrying <captive>".
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-carry-move.test.mjs tests/npc-carry-vocabulary.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the three edits above and the Drthak check against the fixture text.
- [ ] **Step 4: Run to verify pass:** same command plus `tests/npc-carry.test.mjs tests/dungeon-strike-riders-carry.test.mjs`. Expected: PASS (existing release tests unchanged).
- [ ] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs data tests
git commit -m "feat: carry a grabbed creature through a swim move (Refs #1906)"
```

### Task 2: Placement, breath reconcile and audit

**Files:**
- Modify: `tests/fixtures/npc-carry-ability-slice.json` and the prose audit fixture (`tests/fixtures/npc-prose-audit.json`) only where swim rows change status
- Test: `tests/npc-carry-swim-placement.test.mjs` (new), `tests/npc-carry-audit.test.mjs` (the existing carry audit; add swim rows)

- [ ] **Step 1: Write failing tests:** `finishCarry` after a swim places the captive on an open adjacent square at the carrier's elevation with `{ teleport: true }`, and the `updateToken` it fires reaches `reconcileSubmersion` (inject the deps and assert it is called for the captive's token); no open square releases and whispers the GM; the audit marks every swim row modeled and fails on a changed hash.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-carry-swim-placement.test.mjs tests/npc-carry-audit.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the fixture updates; if the reconcile does not fire from a `teleport` token update, tell the dispatcher and the specifier rather than adding breath code (owner decision).
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add tests
git commit -m "test: pin swim-carry placement, breath reconcile and audit rows (Refs #1906)"
```

### Task 3: Full suite, version bump, PR

- [ ] **Step 1:** `npx vitest run` Expected: PASS.
- [ ] **Step 2:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 3: PR.** Body says "Refs #1906" (no closing keyword). It needs a live check (a tylosaurus grabbing and swimming off with a PC; the captive's Remaining Air), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open.
```bash
git add module.json
git commit -m "chore: bump module version for #1906"
```
