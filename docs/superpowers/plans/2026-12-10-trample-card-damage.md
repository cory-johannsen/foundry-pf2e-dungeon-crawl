# Trample Result Card Per-Creature Damage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Trample result card and AI Action Log show the scaled rolled damage each trampled creature took, for example "Goblin 9 damage (half, success)".

**Architecture:** A pure `describeTrampleResult({ name, outcome, amount })` in `scripts/npc-trample.mjs` next to `trampleMultiplier`; `executeNpcTrample` (`scripts/dungeon-combat.mjs:15920`) records `amount` on each `result.results` entry and builds the rider line with the formatter. No new file.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-trample-card-damage-design.md` (#1347; follow-up to #986)

## Global Constraints

- The number is the scaled rolled damage (`scaled.total`: the shared base roll at x1, `damageRoll.alter(multiplier, 0)` otherwise), not HP lost; resistances, weaknesses and temp HP are not reflected, and the card says "damage". A critical success records 0.
- An unreadable total (not a finite number) omits `amount`, and the old text ("half damage") stands for that creature.
- The "no save, resolve by hand" and failure lines (`lines`) and the failed-damage-roll path are unchanged.
- Formatter output: `"<name> <amount> damage (<half|full|double|none>, <outcome words>)"`: "Goblin 9 damage (half, success)", "Ogre 0 damage (none, critical success)". Failure is "(full, failure)", critical failure "(double, critical failure)".
- Where it shows: the rider text feeds the result card and the AI Action Log; the worker confirms in `scripts/ui/ai-action-log-core.mjs` (`buildAiLogContext`) and `templates/ai-action-log.hbs` that riders render as plain text and no template change is needed (a grep for `riders` in `scripts/ui` and `templates` found no consumer by that name, so the worker finds where the result's `riders` array is displayed and verifies there).
- Out of scope: HP-lost reporting (declined by the owner).
- Foundry 14 only. Deployment impact: none. Architecture impact: none.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Review Focus

- A shared base roll at x1 and a doubled one at critical failure: both report their own `total`.
- A critical success: "0 damage (none, critical success)" even though no damage was applied.
- `scaled.total` undefined or NaN: the line falls back to the old "half damage" text for that creature only.
- Fractional halves: `alter(0.5, 0)` totals are whatever the roll reports (no rounding added here).
- A victim whose save throws: its failure line is unchanged and the others still list amounts.

---

### Task 1: The formatter

**Files:**
- Modify: `scripts/npc-trample.mjs` (new export beside `trampleMultiplier`)
- Test: `tests/npc-trample.test.mjs` (add)

**Interfaces:**
- Produces: `describeTrampleResult({ name, outcome, amount }): string`. With a finite `amount`: the spec format above; without: `"<name> <old text>"` where old text is the existing `no damage / half damage / full damage / double damage` mapping (move `TRAMPLE_OUTCOME_TEXT` here, exported, and have `dungeon-combat.mjs` import it).

- [ ] **Step 1: Write failing tests:** each of the four outcomes with an amount (the four example strings); `amount: 0` on success still reads "0 damage (half, success)"; missing, NaN and non-number amounts fall back to the old text; unknown outcome falls back to "full damage".
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-trample.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the formatter and move the outcome-text table.
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/npc-trample.mjs scripts/dungeon-combat.mjs tests/npc-trample.test.mjs
git commit -m "feat: describeTrampleResult formatter (Refs #1347)"
```

### Task 2: Record and show the amount

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeNpcTrample`: the `result.results.push` near line 15992 records `amount`; the rider line near line 16006 uses `describeTrampleResult`)
- Test: `tests/dungeon-combat-npc-trample.test.mjs` (add)

- [ ] **Step 1: Write failing tests:** with a shared base roll total 18, victims at success, failure, critical failure and critical success get amounts 9, 18, 36 and 0 on `result.results` and in the rider line; an unreadable `alter` total keeps the old text for that victim; the no-save and failure `gmNote` lines and the failed-roll path match their current output.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-npc-trample.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** For the critical success branch (no `scaled`), record `amount: 0`.
- [ ] **Step 4: Run to verify pass:** same command plus `tests/npc-trample*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs tests/dungeon-combat-npc-trample.test.mjs
git commit -m "feat: Trample card lists the scaled damage per creature (Refs #1347)"
```

### Task 3: Full suite, version bump, PR

- [ ] **Step 1:** `npx vitest run` Expected: PASS.
- [ ] **Step 2:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 3: PR.** Body says "Refs #1347" (no closing keyword). It changes card text only and is unit-tested; a quick live look (one Trample, read the card and the AI log) is worth doing, so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, and keeps the issue open.
```bash
git add module.json
git commit -m "chore: bump module version for #1347"
```
