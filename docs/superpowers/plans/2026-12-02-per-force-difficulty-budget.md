# Independent Difficulty Tier and Budget per Force Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a second budget mode to the Generate Encounter dialog, selectable with a switch: **"Set each force's tier"** gives every force its own difficulty tier whose PF2e budget is its cap, with an advisory **combined readout** (total XP, closest tier at or below it, warning above Extreme). "Split one budget" stays the default and shipped behavior is unchanged.

**Architecture:** Three pure helpers in `scripts/force-budget.mjs` (`perForceCaps`, `combinedBudget`, `tierForTotal`); `tier` on the force model (`defaultForce`/`normalizeForce` in `scripts/encounter-forces-dialog.mjs`) and `budgetMode` on the dialog result; the dialog gains the switch, a per-force tier select and a budget table (`refreshBudget`); `generateEncounter` (`scripts/encounter-generator.mjs`) chooses caps from `splitBudget(...)` (split) or `perForceCaps(...)` (perForce), then the existing #1222 pinned-XP subtraction applies in both modes.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 `DialogV2`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-per-force-difficulty-budget-design.md`

## Global Constraints

- **Existing facts (verified):** `scripts/force-budget.mjs` has only `splitBudget(totalXp, shares)` (floor of `total*share/100`, never negative) and `validateShares(shares) -> { ok, total }` (all finite and > 0, total exactly 100); `xpBudget(tier, partySize)` (`encounter-roster.mjs` line ~87; tiers from `XP_BUDGET_TIERS = { base, perExtraPc }` for trivial/low/moderate/severe/extreme, `Math.max(0, base + perExtraPc * (partySize - 4))`); `generateEncounter` validates shares (warns `ForceSharesInvalid` and returns on failure), computes `caps = splitBudget(xpBudget(difficulty, partySize), shares)`, and passes `caps[i]` as `xpCapOverride` with `depthBias: null` -- a force's tier therefore influences generation **only through its cap**; `chooseEncounterForces` (`encounter-forces-dialog.mjs` line 295) builds the dialog with `<select name="difficulty">`, a `<p class="pf2edc-force-budget">` line and a `refreshBudget` closure (computes shares validity and `splitBudget(xpBudget(tier, partySize), shares)`) wired to the difficulty select and the share inputs; the dialog result is `{ difficulty, forces, scene? ... }`; `equalShares(n)` and share reflow happen when forces are added/removed (lines ~141-143).
- **Model:** dialog result gains `budgetMode: "split" | "perForce"`; **a missing/unknown `budgetMode` reads as `"split"`** (pure `normalizeBudgetMode(raw)`). Force gains `tier: "trivial"|"low"|"moderate"|"severe"|"extreme"` default `"moderate"` (`TIERS` constant shared with `force-budget.mjs`; `defaultForce` and `normalizeForce` coerce unknown values to `"moderate"`); `share` is unchanged and **kept in the data in `perForce` mode** so switching back restores it.
- **Helpers (`force-budget.mjs`, pure):** `perForceCaps(tiers, partySize) -> number[]` (`xpBudget(tier, partySize)` per force; unknown tier -> moderate; never negative/NaN), `combinedBudget(caps) -> number` (sum of finite non-negative values), `tierForTotal(total, partySize) -> "under" | "trivial" | "low" | "moderate" | "severe" | "extreme" | "beyond"` (the highest tier whose budget is **at or below** `total`; `"beyond"` when `total` exceeds Extreme's budget; `"under"` when below Trivial's; non-finite -> `"under"`), plus exported `TIERS = ["trivial","low","moderate","severe","extreme"]`.
- **Dialog:** a **Budget** switch (two radio inputs `name="budgetMode"`, values `split`/`perForce`, localized labels "Split one budget" / "Set each force's tier", default `split`). **Split mode** = today's dialog exactly (overall difficulty select, share fields, shares total 100). **Per-force mode:** the overall difficulty select and the share fields are hidden (not removed from the DOM, so values persist); each force fieldset shows a tier select (`name="force-<id>-tier"`, localized tier names); on switching modes, forces whose tier **has not been touched** take the overall selector's current tier (track touched state per force with a `data-tier-touched` attribute set on the tier select's `change`; a freshly created force is untouched); switching back to split restores the (hidden, untouched) share values. The budget line becomes a table in per-force mode (one row per force: name, tier, XP; a **Combined** row with the sum, the closest tier at or below it ("`Severe`") and a warning "beyond Extreme (`<n>`)" above Extreme or "under Trivial" below) -- implemented as a pure `budgetTableModel({ forces, partySize, mode, difficulty }) -> { rows, combined: { xp, tier, warning } }` so the DOM code only renders it; `refreshBudget` also runs on tier-select changes and mode changes. `readForcesFromForm` reads `tier`; the dialog result carries `budgetMode`; in `perForce` mode the share-validity check is **skipped** (a shares total != 100 never blocks) and Generate is never blocked by the readout. Strings in `lang/en.json` (`PF2EDC.Encounter.BudgetMode`, `BudgetModeSplit`, `BudgetModePerForce`, `ForceTier`, `BudgetCombined`, `BudgetBeyondExtreme`, `BudgetUnderTrivial`, `BudgetRow`, tier names). **Keep `forceSectionHtml`'s positional signature**; the tier select is added like other labelled fields through `labels` and is rendered always but hidden by a class on the dialog root in split mode (so existing tests/regression of the section markup stay valid: assert the existing fields' markup unchanged).
- **Generation:** `split` -> unchanged (`validateShares` then `splitBudget(xpBudget(difficulty, partySize), shares)`); `perForce` -> `caps = perForceCaps(forces.map(f => f.tier), partySize)` and **`validateShares` is skipped**; each cap goes to the generator as `xpCapOverride`, as today; #1222's pinned-XP subtraction (`fillerCap`) applies to `caps[i]` in both modes (if #1222 has not merged yet at implementation time, leave a clearly commented seam: the loop uses a local `capFor(i)` so the later change is one line); a force whose cap is 0 behaves as an empty force exactly as in #1083 (`ForceEmpty`). The chat card states each force's tier and cap in `perForce` mode and one line gives the combined total and its tier position (`PF2EDC.Encounter.CombinedLine`); in `split` mode the card is unchanged.
- **Presets (#1223):** a saved force includes `tier`; the budget mode is not stored (spec) -- note for #1223's plan; loading a preset in per-force mode uses stored tiers, in split mode ignores them.
- **Errors:** unknown tier -> moderate; unknown `budgetMode` -> `split`; caps never negative/NaN; the combined readout is advisory and never blocks generation.
- **Out of scope:** changing the XP table or `xpBudget`, a cap on the combined total, the dungeon-room encounter path, free-form per-force XP numbers.
- **Architecture impact:** none expected (changes inside existing files); confirm with the `update-architecture-docs` import-graph check in Task 3.
- **Deployment impact:** none beyond Foundry's normal module reload (module code and `lang/` only; no `tools/agent-service/` change; no `ops` ticket).
- **Sequencing:** land after #1222 and before #1225/#1223 (see #1222's plan): all edit `defaultForce`/`normalizeForce`/`readForcesFromForm` and the `generateEncounter` loop.
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.45 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- `split` mode is byte-for-byte today's behavior: same caps, same `ForceSharesInvalid` gate, same dialog result apart from the additive `budgetMode: "split"` (Task 1 + 2 regression tests).
- In `perForce` mode a shares total that is not 100 (hidden, stale) never blocks Generate, and switching back to split restores the original share values (Task 2 + 3 tests).
- `tierForTotal` exactly at a tier boundary returns that tier, one XP below returns the lower, above Extreme returns `beyond`, below Trivial `under`, for party sizes != 4 (Task 1 test).
- A force at cap 0 (e.g. party of 1 with Trivial after the per-PC floor) is handled as an empty force and does not abort the other forces (Task 2 test).
- Untouched forces follow the overall tier on a mode switch while a touched force keeps its own (Task 3 test).

---

### Task 1: Pure helpers and model

**Files:**
- Modify: `scripts/force-budget.mjs` (`TIERS`, `perForceCaps`, `combinedBudget`, `tierForTotal`, `normalizeBudgetMode`, `budgetTableModel`), `scripts/encounter-forces-dialog.mjs` (`defaultForce`, `normalizeForce` for `tier`)
- Test: `tests/force-budget.test.mjs` (extend; `ls tests | grep force-budget`), `tests/encounter-forces-dialog.test.mjs` (extend)

**Interfaces:**
- As listed in Global Constraints.

- [x] **Step 1: Write failing tests**: `perForceCaps` per tier and party sizes 1, 4, 6 (matching `xpBudget`); `combinedBudget`; `tierForTotal` just below/at/above every boundary, `under`, `beyond`, non-finite; `normalizeBudgetMode` fallback; `budgetTableModel` rows and combined row in both modes; `defaultForce.tier === "moderate"`, `normalizeForce` coerces unknown tiers and keeps valid ones, `share` untouched; **regression**: existing `splitBudget`/`validateShares` tests and `defaultForce`/`normalizeForce` assertions unchanged.
- [x] **Step 2: Run** `npx vitest run tests/force-budget.test.mjs tests/encounter-forces-dialog.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1226: per-force budget helpers and tier on the force model"
```

---

### Task 2: Generation

**Files:**
- Modify: `scripts/encounter-generator.mjs` (`generateEncounter` cap selection by `budgetMode`, chat-card tier/cap and combined line), `templates/encounter-chat.hbs`, `lang/en.json`
- Test: `tests/encounter-generator*.test.mjs` (extend)

**Interfaces:**
- `generateEncounter` accepts `chosen.budgetMode` (default `"split"`).

- [x] **Step 1: Write failing tests (mocked generator)**: per-force caps reach `xpCapOverride`; `perForce` skips `validateShares` (a non-100 shares total does not warn or return); `split` identical to today (deep-equal args/warnings); pinned XP subtracts in both modes when #1222 is present (conditional test or a seam test on `capFor`); cap-0 force handled as `ForceEmpty` while the others proceed; chat card shows tier/cap per force and the combined line in `perForce` only.
- [x] **Step 2: Run** `npx vitest run tests/encounter-generator*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** `npx vitest run tests/encounter*.test.mjs tests/force-budget.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts templates lang tests
git commit -m "#1226: generate each force against its own tier budget"
```

---

### Task 3: Dialog, docs and version

**Files:**
- Modify: `scripts/encounter-forces-dialog.mjs` (switch, tier select, budget table, mode switching with untouched-tier tracking, `readForcesFromForm` tier, result `budgetMode`), `lang/en.json`, the module stylesheet (hide/show rules for the two modes), `docs/architecture.md` (only if the import graph changed), `module.json`
- Test: `tests/encounter-forces-dialog.test.mjs` (extend)

**Interfaces:**
- `forceTierSelectHtml(force, labels) -> string`, `applyBudgetMode(root, mode, { difficulty })` (DOM toggling; stub-DOM tested), `readBudgetMode(root) -> "split" | "perForce"`.

- [x] **Step 1: Write failing tests (pure helpers + stub DOM)**: the switch shows/hides the right fields and preserves share values; untouched forces take the overall tier on switching, touched ones keep theirs; the budget table and combined row render from `budgetTableModel` (including the beyond-Extreme warning); `readForcesFromForm` reads `tier`; the dialog result carries `budgetMode`; `perForce` never blocks on shares; **regression**: the section markup for existing fields and the split-mode budget line unchanged.
- [x] **Step 2: Run** `npx vitest run tests/encounter-forces-dialog.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4:** Run the `update-architecture-docs` import-graph check (refresh `docs/architecture.md` only if an edge changed); bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [x] **Step 5: Run** the full suite `npx vitest run`. Expected: PASS.
- [x] **Step 6: Commit**
```bash
git add scripts lang styles docs module.json tests
git commit -m "#1226: budget mode switch, per-force tier select and combined readout"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). A Moderate goblin force plus a Severe ogre force at four PCs: the dialog shows 80 and 120 XP with a combined 200 and the beyond-Extreme warning; generation respects each cap; switching back to split restores the shares and generation matches the old behavior.

## Self-review

- Spec coverage: model fields and fallbacks (Task 1); three pure helpers incl. `tierForTotal` semantics (Task 1); switch, per-force tier select, budget table, untouched-tier rule, shares kept (Task 3); generation caps by mode with pinned XP subtraction and cap-0 handling (Task 2); chat-card tier/cap and combined line (Task 2); presets note (Global Constraints); advisory-only readout (Tasks 2-3).
- Deviations (planning-time): `normalizeBudgetMode`, `budgetTableModel` and `applyBudgetMode` are added so the DOM code is thin and testable; the pinned-XP seam is a local `capFor(i)` so the plan works whether or not #1222 has merged; `forceSectionHtml` keeps its signature with the tier select always rendered and hidden by CSS in split mode.
- Names consistent: `TIERS`, `perForceCaps`, `combinedBudget`, `tierForTotal`, `normalizeBudgetMode`, `budgetTableModel`, `forceTierSelectHtml`, `applyBudgetMode`, `readBudgetMode`, `budgetMode`, `force.tier`, `data-tier-touched`, keys `PF2EDC.Encounter.Budget*`/`ForceTier`/`CombinedLine`.
