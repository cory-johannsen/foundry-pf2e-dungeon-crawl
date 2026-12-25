# Hazard GM Flags: a Named Hint on the GM Card Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a hazard's routine stays a GM card because a GM-set flag is missing, the card names the flag, its shape, its current state ("2 of 4 valid") and a paste-able `setFlag` console line for the hazard token's own actor; one registry lists every GM-set hazard flag, and the README gets a "Hazard GM flags" table.

**Architecture:** A new pure leaf `scripts/hazard-flag-hints.mjs` (the registry and the hint builders); `roomStepsProblems(row, actor, deps): string[]` in `scripts/hazard-routine-room.mjs` with `roomStepsUnwired` rewritten as `roomStepsProblems(...).length > 0`; `hazardTurn`'s GM card (`scripts/hazard-turn.mjs`) appends the hint; `floodCardHtml`'s hint line is rebuilt from the registry with the same words. #3689 (disable control) and #3708 (silent trigger gates) can reuse the registry.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-hazard-flag-hints-design.md` (Refs #3678, #3448, #3606, #3689).

**Depends on:** nothing unmerged.

## Global Constraints

- **Registry entries (`HAZARD_FLAGS`):** `channels` (actor flag, `[{ x, y, disabled? }]`, four points in scene pixels, a point may carry `disabled: true`; hazards: Lava Flume Tube), `disabledParts` (actor flag, a non-negative number: how many spouts or channels are blocked, each costs one action; hazards: Lava Flume Tube, Drowning Pit), `floodKind` (actor flag, one of `FLOOD_KINDS`; hazard: Perilous Flash Flood), `hazardPartDisabled` (a TOKEN flag, boolean; hazards with parts, #3451). Each: `{ key, scope: "actor"|"token", shape, example, hazards, effect }`. Module id `pf2e-dungeon-crawl`.
- **The hint text** per flag: the name and shape ("`channels`: four points `{ x, y }` in scene pixels; a point may carry `disabled: true`"), the current state ("2 of 4 valid", from `channelsOf`/`validChannel`; "0 of 4" with none; `disabledParts`: its current number or "not set (0)") and one paste-able console line using the hazard TOKEN's own actor so it works for an unlinked hazard: `canvas.scene.tokens.get("<tokenId>").actor.setFlag("pf2e-dungeon-crawl", "channels", [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }])` (a token flag uses `canvas.scene.tokens.get("<tokenId>").setFlag(...)`). Task 1 confirms the readers see what that line writes.
- **Flood hint unchanged:** `floodCardHtml`'s kind-hint sentence keeps its exact words (its existing tests pin it); it is built from the registry entry's data.
- **`roomStepsProblems`:** returns `["channels"]` when `needsChannels` and fewer than four valid points, `["saveCore"]` when a `channelBurst` step has no `deps.saveCore.rollSave`; `[]` otherwise; `roomStepsUnwired` is behaviour-preserving (the existing tests pass unchanged). A `saveCore` problem gets no flag hint (it is not a flag).
- **Card:** `hazardTurn` appends the hint for a flag problem of the hazard's own routine row (`channels`), and for a room-routine hazard (Lava Flume Tube, Drowning Pit) always names `disabledParts` with its current number. It appends nothing for a hazard whose routine runs. The "run it and end the hazard's turn" wording is unchanged.
- **README:** a "Hazard GM flags" table (name, where it is set, shape, effect) generated from the same registry data in a test that fails when the README table and the registry differ.
- **Left out:** a hazard-sheet field hint; a card button that fills `channels` from selected tokens (the reporter is asked to ticket it as low priority when the dispatcher says).
- `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| hazard flags | `flags["pf2e-dungeon-crawl"].<key>` on the hazard token's own (synthetic, unlinked) actor, read by `readHazardFlag` (`getFlag` else `flags`) | n/a | hazard-room-state.mjs:20 |
| channels | `[{ x, y, disabled? }]` an Array of objects, pixels | n/a | hazard-routine-room.mjs `channelsOf`, `validChannel` |
| token id | `combatant.token.id` on the scene | n/a | hazard-turn.mjs:312 |
| row | `found` routine row `{ steps, needsChannels?, room? }` | `data/hazard-routines.json` | hazard-routine-room.mjs:85 |

## Review Focus

- No channels: the card's hint has the token id and "0 of 4"; 2 valid points plus 1 malformed one: "2 of 4"; four valid points run the routine and post no hint.
- The Drowning Pit card names `disabledParts` with its value; a non-room hazard's card gets no `disabledParts` line.
- The pasted line works on an unlinked hazard (Task 1) and its output is read back by `channelsOf`.
- The flood hint's text is unchanged byte for byte; `roomStepsUnwired` returns what it returned for every existing case.
- A token-scoped flag (`hazardPartDisabled`) gets the token form of the line, not the actor form.
- An unreadable or malformed flag never throws in the card (the hint says "not readable").

## File Structure

- Create `scripts/hazard-flag-hints.mjs`, `tests/hazard-flag-hints.test.mjs`.
- Modify `scripts/hazard-routine-room.mjs`, `scripts/hazard-turn.mjs`, `scripts/hazard-flood-exposure.mjs`, `README.md`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS; extend `tests/hazard-turn-room-state.test.mjs`, `tests/hazard-flood-exposure.test.mjs`.

---

### Task 1: Live shape of an unlinked hazard token's flags

**Files:** none (read-only; results go in the PR body).

- [ ] **Step 1: Read-only live check** (ops-verifier or a read-only REST query, no writes): on a scratch unlinked Lava Flume Tube token, that `canvas.scene.tokens.get(id).actor.getFlag("pf2e-dungeon-crawl", "channels")` and `.actor.flags["pf2e-dungeon-crawl"]` return the same value after a `setFlag` (the ops-verifier performs the one scratch write under its own approval), that `readHazardFlag` and `channelsOf` see it, and that the token's `getFlag` form works for `hazardPartDisabled`. Record whether the actor flag survives the combat's synthetic-actor copy (read it from the combatant's actor).

### Task 2: The registry and the hints

**Files:** Create `scripts/hazard-flag-hints.mjs`, `tests/hazard-flag-hints.test.mjs`.

**Interfaces:**
- Produces: `HAZARD_FLAGS` (frozen array of the four entries above); `flagHintHtml(key, { tokenId, actor, hazardName }): string` (name, shape, current state, console line, HTML-escaped); `consoleLineFor(entry, tokenId): string`; `channelsState(actor): { valid: number, total: 4 }`; `readmeTable(): string` (the README table text).

- [ ] **Step 1: Write the failing tests** (an unlinked Lava Flume Tube and a Drowning Pit actor in the live shape): "0 of 4" with no channels, "2 of 4" with 2 valid and 1 malformed point, the token id in the console line, the token form for `hazardPartDisabled`, `disabledParts` shows its number or "not set (0)", HTML in a hazard name is escaped, an unreadable flag says "not readable" and does not throw, `readmeTable()` lists every registry entry and equals the table between the README markers (`<!-- hazard-gm-flags -->`).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-flag-hints.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (imports `readHazardFlag` from `hazard-room-state.mjs` only; the valid-channel check is injected or re-imported from `hazard-routine-room.mjs` if that creates no cycle, else a small local copy covered by a parity test).
- [ ] **Step 4: Run to verify pass:** the same file. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3678): a registry of the GM-set hazard flags and their hints"`.

### Task 3: The card, `roomStepsProblems`, the flood hint and the README

**Files:** Modify `scripts/hazard-routine-room.mjs`, `scripts/hazard-turn.mjs`, `scripts/hazard-flood-exposure.mjs`, `README.md`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`; Test `tests/hazard-turn-room-state.test.mjs`, `tests/hazard-flood-exposure.test.mjs`.

- [ ] **Step 1: Write the failing tests:** `roomStepsProblems` returns `["channels"]`, `["saveCore"]`, both, and `[]`; `roomStepsUnwired` equals `problems.length > 0` over every case of the existing tests; the Lava Flume Tube card with no channels carries the hint (token id, "0 of 4", the paste-able line); four valid channels run the routine and post no hint; the Drowning Pit card names `disabledParts` with its value; a hazard with no GM flags gets no hint; `floodCardHtml`'s existing assertions pass unchanged.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/hazard-turn-room-state.test.mjs tests/hazard-flood-exposure.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** `roomStepsProblems`; `roomStepsUnwired` over it; the hint appended in `hazardTurn`'s GM-card whisper (beside the flood block, escaped); `floodCardHtml` built from the registry entry with identical output; the README section between the markers.
- [ ] **Step 4: Run to verify pass:** the two files, `tests/hazard-*.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `hazard-flag-hints.mjs` imported by `hazard-turn.mjs` and `hazard-flood-exposure.mjs`, `GROUPS` entry, the #3448 and #3606 prose; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Lava Flume Tube with no channels takes its turn: the GM card shows the hint; paste the line (the ops-verifier's own write), the next turn runs the routine and the hint is gone.
- [ ] **Step 7: Commit** `git commit -m "feat(#3678): the hazard GM card names the missing flag"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the registry leaf (Task 2); `roomStepsProblems` behaviour-preserving (Task 3); the GM-card hint with the paste-able line for the token's own actor (Tasks 2-3); `disabledParts` on room routines (Task 3); the README table with a drift test (Tasks 2-3); the first task on the live token-flag shape (Task 1); the five spec tests (Tasks 2-3).
- Found beyond the spec: `hazardPartDisabled` is a token flag, so its console line differs from the actor flags'; `roomStepsProblems` may return `saveCore`, which is not a flag and gets no hint.
- Left to code reads at implementation: Task 1's result and whether `channelsOf`/`validChannel` can be imported by the leaf without a cycle.
- Types: `HAZARD_FLAGS`, `flagHintHtml`, `consoleLineFor`, `channelsState`, `readmeTable`, `roomStepsProblems` are named the same in every task.
