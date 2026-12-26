# Tide Giant's Cloak of High Tide State Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Tide Giant's Cloak of High Tide flips at the start of each of its turns in combat and is off outside combat, by driving pf2e's own `cloak-of-high-tide` roll-option toggle; Tine and Tide reads the state (15-ft cone or 5-ft burst inactive, 30-ft cone or 10-ft burst active), and Blood Tide's "Swims twice" is wired if the move plan allows.

**Architecture:** A new leaf `scripts/cloak-of-high-tide.mjs` exports `cloakActive(actor)` (reads `actor.rollOptions.all["cloak-of-high-tide"]`) and `toggleCloak(actor, item, on)` (`toggleRollOption` injected). A hash-pinned reviewed `turnStart` row in `data/npc-trigger-abilities.json` (the #2166 trigger, `turn-start-feat-trigger.mjs`) flips it before the AI plans; a combat-end hook switches it off. Tine and Tide is a basic-burst row with four `modes`, each carrying an optional `when: { cloak: boolean }` filter read through `cloakActive`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-cloak-of-high-tide-state-design.md` (Refs #3729, #3650, #2166, #1858, #3481).

**Depends on:** the basic-burst family on `main` (`modes`, #3650, has merged; confirm with `git log origin/main -- scripts/npc-basic-burst.mjs`).

## Global Constraints

- **State is pf2e's own toggle:** the item's RollOption rule `cloak-of-high-tide` (`toggleable: true`) and the Aura rule gated on it; the module stores nothing of its own. `toggleCloak(actor, item, on)` calls `actor.toggleRollOption("all", "cloak-of-high-tide", item.id, on)`; a missing or throwing `toggleRollOption` is logged and returns false, never throws.
- **Turn start:** a reviewed `turnStart` row hash-pinned (`descriptionHash`, computed by a throwaway script from the real Cloak of High Tide text, never typed) to the cloak's text; a free automatic effect with no action cost; it flips (`!cloakActive`), logs to the GM "Tide Giant's cloak of high tide: active" or "ended", and runs before the AI plans so Tine and Tide sees the new state that turn. A defeated giant is not toggled; a changed cloak text disables the row.
- **Outside combat:** when combat ends, or the giant leaves it, the toggle is switched off (the same helper with `on = false`); a giant outside combat reads inactive; the first turn in combat finds it inactive and turns it on.
- **Tine and Tide:** the row uses `modes` (#3650): two modes for the inactive state (`cone` 15, `burst` 5 within 100 feet) and two for the active (`cone` 30, `burst` 10 within 100 feet), 9d8 bludgeoning, Reflex DC 33 basic, each carrying `when: { cloak: false }` or `{ cloak: true }`. A `when` is validated in `npc-basic-burst.mjs` (an object with only `cloak`, a boolean), a mode whose `when` does not match `cloakActive(combatant.actor)` is not offered, and execution re-reads the row and the state so a stale mode is a no-op (the #3650 rule).
- **Blood Tide:** reads `cloakActive` for "Swims twice"; the plan's Task 3 checks whether the move plan has a count field. If it has none, that part is sent to the reporter as a File request (enhancement, 1.0.0) and NOT guessed; Blood Tide then stays a GM card.
- **Left out:** the aura's healing (5 HP vitality to a non-tide-giant entering or starting its turn in the aura, once per round per creature), ticketed through the reporter as its own capability; the pf2e Aura rule still draws the aura.
- `dungeon-combat.mjs` gets no logic (frozen, #2388). Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| the toggle | `actor.rollOptions.all["cloak-of-high-tide"]` boolean (a record on the prepared actor); item rule `RollOption` `{ domain: "all", option: "cloak-of-high-tide", toggleable: true }` | the rules array on the pack item | Task 1; combat-leaves-3.mjs:1088 (`nimbusActive`) |
| the call | `await actor.toggleRollOption(domain, option, itemId, value)`; may resolve null on a no-diff update | n/a | hazard-part-state.mjs:143 |
| Tide Giant | `pathfinder-monster-core-2/tide-giant.json`: Cloak of High Tide (aura), Tine and Tide, Blood Tide | same | Task 1 |
| turn start | `emitTurnStart(combat)` once per combatant turn, agent-controlled combatants only | n/a | turn-start-feat-trigger.mjs:48 |
| trigger row | `{ key, name, descriptionHash, trigger: "turnStart", reviewer, ... }` in `data/npc-trigger-abilities.json` `entries` | n/a | npc-trigger-abilities.json:218 |

## Review Focus

- Turn 1 turns the cloak on, turn 2 off, turn 3 on; combat end turns it off; a giant outside combat reads inactive.
- Tine and Tide offers 15/5 inactive and 30/10 active, never both sets; a stale mode (state flipped between offer and execution) is a no-op.
- A defeated giant is not toggled; changed cloak text disables the trigger row; a player-controlled Tide Giant is untouched (turnStart is agent-only).
- `toggleRollOption` missing or failing never breaks the turn start.
- The aura healing is not claimed anywhere (the GM card and the plan say so).

## File Structure

- Create `scripts/cloak-of-high-tide.mjs`, `tests/cloak-of-high-tide.test.mjs`.
- Modify `scripts/turn-start-feat-trigger.mjs` (the cloak executor via `withTurnStartExecutors`), `scripts/npc-trigger-abilities.mjs` (the row's executor kind, if the vocabulary is closed), `data/npc-trigger-abilities.json`, `scripts/npc-basic-burst.mjs`, `scripts/npc-basic-burst-execute.mjs`, `data/npc-basic-burst-saves.json`, the combat-end handler (found by Task 2), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Live check of the toggle

**Files:** none (results go in the PR body).

- [ ] **Step 1: Check live** (ops-verifier, zz scratch scope, one scratch write): on an unlinked Tide Giant token actor, read `actor.rollOptions.all["cloak-of-high-tide"]`, call `actor.toggleRollOption("all", "cloak-of-high-tide", item.id, true)`, read again in the same tick, then `false`; record whether the read reflects it at once, what the call resolves to (value or null on a no-diff), and that the pf2e Aura rule follows the option. Read the real Cloak, Tine and Tide and Blood Tide texts and compute their `descriptionHash` values.

### Task 2: The leaf, the turn-start row and combat end

**Files:** Create `scripts/cloak-of-high-tide.mjs`, `tests/cloak-of-high-tide.test.mjs`; Modify the trigger vocabulary/executor files, `data/npc-trigger-abilities.json`.

**Interfaces:**
- Produces: `cloakActive(actor): boolean`; `toggleCloak(actor, item, on): Promise<boolean>`; `flipCloak(combat, combatant): Promise<{ on: boolean } | null>`; the `turnStart` row executor.

- [ ] **Step 1: Write the failing tests** (the real Tide Giant on an unlinked actor, the toggle read from a stub `rollOptions.all` that `toggleRollOption` flips): turn 1 on, 2 off, 3 on with the GM log lines; a defeated giant is not toggled; a failing `toggleRollOption` returns false and logs; combat end (and leaving combat) switches it off; changed cloak text disables the row; `cloakActive` reads false for a missing actor or option.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/cloak-of-high-tide.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (no combat imports), register the executor in `withTurnStartExecutors`, add the row, and hook combat end/leave (find the existing combat-end and combatant-delete handlers with `grep -n "deleteCombat\|deleteCombatant" scripts/module.mjs`).
- [ ] **Step 4: Run to verify pass:** the same file, `tests/turn-start*.test.mjs`, `tests/npc-trigger-abilities*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3729): the cloak of high tide toggles each turn"`.

### Task 3: The readers and docs

**Files:** Modify `scripts/npc-basic-burst.mjs`, `scripts/npc-basic-burst-execute.mjs`, `data/npc-basic-burst-saves.json`, `tools/audit-basic-burst-saves.mjs`; Test the `npc-basic-burst*` tests and `tests/cloak-of-high-tide.test.mjs`.

**Interfaces:**
- Consumes: `cloakActive`; Produces: mode field `when: { cloak: boolean }`.

- [ ] **Step 1: Write the failing tests:** the validator accepts `when: { cloak }` on a mode and rejects other keys or a non-boolean; `basicBurstEntries` offers the 15/5 modes inactive and the 30/10 modes active and nothing else; a stale `modeIndex` after the state flipped is a no-op; the Tine and Tide row validates, its hash matches the real item, changed text disables it; Blood Tide's count field is present (wire it) or absent (the test asserts the GM card and the File request text recorded in the PR body).
- [ ] **Step 2: Run to verify failure:** the same files. Expected: FAIL.
- [ ] **Step 3: Implement** the `when` filter in the validator, offer loop and execution re-check; add the Tine and Tide row; wire Blood Tide only if the move plan has a count field.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/combat-module-cycles.test.mjs`, `tests/npc-basic-burst*.test.mjs`, the source-pin tests that `readFileSync` `dungeon-combat.mjs`, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `cloak-of-high-tide.mjs` imported by the trigger and basic-burst modules; the trigger and basic-burst paragraphs and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Tide Giant in a combat: its cloak is on at its first turn, off at the second; the aura shows only while on; Tine and Tide offers the cone 15 or burst 5 when off and cone 30 or burst 10 when on; ending the combat leaves it off.
- [ ] **Step 7: Commit** `git commit -m "feat(#3729): Tine and Tide reads the cloak"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the toggle driven at turn start with the log line, off outside combat and for a defeated giant (Task 2); the shared `cloakActive` read (Task 2); Tine and Tide's four modes keyed on the state (Task 3); Blood Tide checked and ticketed if it cannot be wired (Task 3); the aura healing left out and named; the live toggle check first (Task 1); the five spec tests (Tasks 2-3).
- Found beyond the spec: #3650's `modes` have no condition field, so Task 3 adds the `when` filter (offer loop and execution re-check); the turn-start trigger is agent-controlled combatants only.
- Left to code reads at implementation: Task 1's same-tick read, the trigger vocabulary's executor registration point, and the combat-end hook.
- Types: `cloakActive`, `toggleCloak`, `flipCloak`, `when`, `cloak-of-high-tide` are named the same in every task.
