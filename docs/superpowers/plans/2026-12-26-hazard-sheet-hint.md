# Hazard Sheet: A Read-Only GM-Flags Block Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM opening a hazard actor's sheet sees a collapsed, read-only "Dungeon Crawl GM flags" block listing only the module flags that apply to that hazard (name, shape and example, current state, paste-able console line), built from #3678's `HAZARD_FLAGS` registry so the card, the README and the sheet cannot drift.

**Architecture:** A new leaf `scripts/hazard-sheet-hint.mjs` exports `renderHazardSheetHint(sheet, html, deps)`, registered once in `scripts/module.mjs` on `renderHazardSheetPF2e` beside the loot line (`renderLootStashButton`, module.mjs:2214); it reads `HAZARD_FLAGS`, `channelsState` and `flagHintHtml`-style pieces from `scripts/hazard-flag-hints.mjs` (#3678, merged) and `routineFor` from `hazard-turn.mjs` through an injected dep.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2 (`HazardSheetPF2e`, AppV1), ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-hazard-sheet-hint-design.md` (Refs #3759, #3678, #3757, #3689).

**Depends on:** #3678's registry (`hazard-flag-hints.mjs`), merged. Nothing unmerged.

## Global Constraints

- **Hook:** `Hooks.on("renderHazardSheetPF2e", (sheet, html) => renderHazardSheetHint(sheet, html))`, one line in `module.mjs`; the root is `html?.[0] ?? html ?? sheet?.element` (loot-sheet precedent).
- **Shows only** for a GM (`game.user.isGM`) and only on a hazard whose reviewed routine row exists (`routineFor(actor)` non-null); a player or a hazard with no row gets nothing.
- **Content:** only the registry entries whose `hazards` list the actor's name: per flag its `key`, `shape`, `example`, `effect`, the current state read from the actor (`channels`: "N of 4 valid", the same read `roomStepsProblems` makes via `channelsState`; `disabledParts`: its number; `floodKind`: its value or "not set") and the paste-able console line (`consoleLineFor`): the token id for a token actor (`actor.token?.id`), and `game.actors.get(<id>)` for a world actor. The token flag `hazardPartDisabled` is listed with the note that the token HUD sets it (#3689). All text is escaped and comes from the registry (a test pins block text = registry text).
- **Form:** a collapsed `<details data-pf2edc-hazard-flags>` titled "Dungeon Crawl GM flags", placed after the routine editor (Task 1 reads `sheet.hbs` to confirm the anchor, falling back to the end of `section.content`); idempotent (the marker attribute means a second render leaves one block); read-only: no inputs, no rolls, no writes.
- **Left out:** editable flag fields and any change to the pf2e template. Never throws (a sheet render is never worth a stall; errors are logged).
- `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| render hook | `renderHazardSheetPF2e(sheet, html)`; `html` a jQuery-like array, `html[0]` the root; `sheet.actor` | n/a | Task 1; module.mjs:2214 |
| sheet DOM | `section.content` containing the routine editor (`system.details.routine`) | `templates/actors/hazard/sheet.hbs` | Task 1 |
| registry | `HAZARD_FLAGS` entries `{ key, scope, hazards[], shape, example, effect, values? }` | n/a | hazard-flag-hints.mjs:22-47 |
| routine | `routineFor(actor)` matches by `actor.name` and the routine text hash | n/a | hazard-turn.mjs:186 |
| token vs world | `actor.token` (synthetic, unlinked) vs a world actor | n/a | Task 1 |

## Review Focus

- A GM sees the block, a player does not, and a hazard with no routine row has none.
- Only that hazard's flags are listed and the current state matches `roomStepsProblems`.
- A second render leaves one block; the console line uses the token id for a token actor and the world actor id otherwise.
- The block's text equals the registry's, so a registry edit changes it; a throwing read never breaks the sheet.

## File Structure

- Create `scripts/hazard-sheet-hint.mjs`, `tests/hazard-sheet-hint.test.mjs`.
- Modify `scripts/module.mjs` (one import, one hook line), `scripts/hazard-flag-hints.mjs` only if a helper must be exported (`entryOf`, `stateText`), `lang/en.json` (the title), `README.md` (one line), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Read the sheet anchor and the live render shape

**Files:** none (read-only; findings go in the PR body and the table above).

- [ ] **Step 1: Read** pf2e 8.7.2's `templates/actors/hazard/sheet.hbs` and `HazardSheetPF2e`: confirm `section.content`, locate the routine editor's container to place the block after it, and the render hook's `html` shape.
- [ ] **Step 2: Live read (ops-verifier, read-only):** open a scratch hazard sheet and record `sheet.element` / the hook's `html` root and the routine editor selector; also for an unlinked token actor's sheet (`actor.token`) and a world actor's.

### Task 2: The leaf, the hook and docs

**Files:** Create `scripts/hazard-sheet-hint.mjs`, `tests/hazard-sheet-hint.test.mjs`; Modify `scripts/module.mjs`, `lang/en.json`, `README.md`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`.

**Interfaces:**
- Produces: `hazardSheetHintHtml(actor, { found }): string` (pure); `renderHazardSheetHint(sheet, html, deps?): boolean` (true when a block was added).

- [ ] **Step 1: Write the failing tests** (a real hazard sheet root as AppV1 builds it: an element array with `section.content`, for an unlinked Lava Flume Tube hazard token's actor and a world Drowning Pit actor): a GM sees the block, a player does not, a hazard with no routine row has none; only that hazard's flags listed, `channels` state "2 of 4 valid" matching `roomStepsProblems`; a second render leaves one block; the console line uses the token id for the token actor and the world actor id otherwise; the block's text equals the registry's (and changes if the registry entry is changed); a throwing actor read adds no block and does not throw.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-sheet-hint.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf and the one-line registration; add the lang key and the README line.
- [ ] **Step 4: Run to verify pass:** the same file, `tests/hazard-flag-hints*.test.mjs`, `tests/combat-module-cycles.test.mjs`, the `module.mjs` wiring tests and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `hazard-sheet-hint.mjs` imported by `module.mjs` and reading `hazard-flag-hints.mjs`; the hazard paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope):** open the sheets of a scratch Lava Flume Tube token actor, a world Drowning Pit actor and a hazard with no routine row as the GM and as a player: the block appears collapsed only for the GM on the first two, lists the right flags with the right state and console line, survives a re-render once, and the sheet stays fully editable.
- [ ] **Step 7: Commit** `git commit -m "feat(#3759): the hazard sheet lists its GM flags"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the hook and GM-only gating (Task 2); registry-built, per-hazard content with state and console line (Task 2); collapsed idempotent `<details>` after the routine editor (Tasks 1-2); read-only; the five spec tests (Task 2).
- Found beyond the spec: #3678 has merged and exports the registry helpers; the hook line follows the loot-sheet line at `module.mjs:2214`; `stateText`/`entryOf` are private to `hazard-flag-hints.mjs` and may need exporting.
- Left to code reads at implementation: Task 1's anchor and `html` shape, and which helpers to export.
- Types: `hazardSheetHintHtml`, `renderHazardSheetHint`, `data-pf2edc-hazard-flags` are named the same in every task.
