# Wasshoi! Wasshoi!: Cost-Scaled Area Save With a Push Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Dancing Night Parade's Wasshoi! Wasshoi! runs as a once-per-round, cost-scaled adjacent-creature basic Reflex save (DC 41) that pushes each creature that fails its save 10 feet.

**Architecture:** One reviewed entry in `data/npc-cost-scaled-area-saves.json` (the #2230 family) plus a new optional entry field `pushOnFailure: { feet }`, validated in `npc-cost-scaled-area-save.mjs` and its schema. A new leaf `scripts/cost-scaled-push.mjs` pushes every id in `failedIds` through `core.pushTokenAway`; `executeCostScaledAreaSave` (`mandible-frenzy.mjs:92`) gains one line calling it.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-wasshoi-wasshoi-push-design.md` (Refs #3840, #3735, #2230, #3270).

**Depends on:** nothing unmerged (#2230, #3270 and #3735 are on `main`; the #3735 grant row for Wasshoi! already exists in `data/npc-ally-reaction-grants.json`).

## Global Constraints

- **Rules text (pack, `fists-of-the-ruby-phoenix-bestiary/book-3-king-of-the-mountain/dancing-night-parade.json`, once per round):** damage to each adjacent creature (DC 41 basic Reflex), and any creature that fails its save is pushed 10 feet in any direction. 1 action: 1d10+7 bludgeoning; 2: 4d10+14; 3: 6d10+14. The structured action count is 1 but the text says "1 to 3".
- **Entry:** name "Wasshoi! Wasshoi!", `descriptionHash` computed by a throwaway script from the real item (never typed), `emanationFeet 5`, `save "reflex"`, `dc 41`, `oncePerRound true`, three `costs` rows (`1d10+7`, `4d10+14`, `6d10+14`, bludgeoning, `recordsFailures false`), `heldBy ["Dancing Night Parade"]`, `pushOnFailure { feet: 10 }`. Changed pack text switches the entry off.
- **`pushOnFailure`** (optional, any entry): `feet` a positive multiple of 5; validator and `data/schema/npc-cost-scaled-area-saves.schema.json` accept it and reject anything else. **Unit (Task 1 confirms):** `pushTokenAway(combat, attacker, target, distanceSquares)` (`combat-leaves-4.mjs:2035`) takes SQUARES, so the leaf converts feet by the scene's `grid.distance` (`combat.scene?.grid?.distance ?? 5`).
- **Push rule:** a failure and a critical failure both push; a success and critical success do not. Direction is the specifier's call (flagged for the owner in the PR body): straight away from the parade, one of the "any direction" choices; the chat line says so. The push's own walls, occupants and fall checks stay; a blocked push leaves the victim in place with a note. A troop caster pushes each victim away from its nearest segment (as `segmentEnemiesInEmanation` does). Chat line: "Goblin fails and is pushed 10 feet."
- **Left out:** the GM or planner choosing the direction. Seiya! Soiya! and Mandible Frenzy / Crush Skulls are unchanged. `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| entry | `{ name, descriptionHash, emanationFeet, save, dc, oncePerRound, costs:[{ actions, formula, type, recordsFailures }], heldBy }` | data/npc-cost-scaled-area-saves.json |
| result | `executeCostScaledAreaSave` resolves `{ performed, results, failedIds, ... }` (victim combatant ids) | mandible-frenzy.mjs:90 |
| push | `pushTokenAway(combat, attackerCombatant, targetCombatant, distanceSquares)` | combat-leaves-4.mjs:2035 |
| once per round | actor flag `areaUsedRound` (`usedThisRound`, `stampRound`) | npc-cost-scaled-area-save.mjs:109 |

## Review Focus

- Each cost offers its formula; the entry is not offered again in the same round.
- A failure and a critical failure push 10 ft (2 squares at 5 ft/square); a success and a critical success do not.
- A blocked push leaves the victim in place with a note; one failing push never stops the next victim.
- A changed text switches the entry off; Mandible Frenzy and Crush Skulls are unchanged.

## File Structure

- Create `scripts/cost-scaled-push.mjs`, `tests/cost-scaled-push.test.mjs`.
- Modify `data/npc-cost-scaled-area-saves.json`, `data/schema/npc-cost-scaled-area-saves.schema.json`, `scripts/npc-cost-scaled-area-save.mjs` (validator), `scripts/mandible-frenzy.mjs` (one line), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Confirm the push signature and unit

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read `pushTokenAway` and `pushTokenAwayWithSteps` (`combat-leaves-4.mjs:2035-2080`) and the `core` object `executeCostScaledAreaSave` receives as `deps`: confirm `distanceSquares` is squares (the straight eight-way `planStraightPush`, #1631), whether `core`/`deps` already exposes `pushTokenAway` (else add it as an injected dep in the existing core object, one line), and what it returns for a blocked push (the `WithSteps` variant returns the cells walked; empty means not moved, used for the note). Read the real item's text and hash.

### Task 2: The field, the leaf and the entry

**Files:** Create `scripts/cost-scaled-push.mjs`; Modify the validator, schema, entry table and `mandible-frenzy.mjs`; Test `tests/cost-scaled-push.test.mjs`, `tests/npc-cost-scaled-area-save.test.mjs`, `tests/dungeon-combat-mandible-frenzy.test.mjs`.

**Interfaces:**
- Produces: `pushFailed(combat, combatant, entry, failedIds, deps): Promise<{ pushed: string[], blocked: string[], text: string }>`; entry field `pushOnFailure`.

- [ ] **Step 1: Write the failing tests** (an unlinked Dancing Night Parade with its real item, live-shaped): each cost offers the right formula; not offered again the same round; a failure and a critical failure push 10 ft (squares computed from the scene grid) while a success and a critical success do not; a blocked push leaves the victim and adds a note; one throwing push does not stop the next; the validator accepts `pushOnFailure { feet: 10 }` and rejects 0, 7 or a non-number; a changed text switches the entry off; an entry without the field and Mandible Frenzy / Crush Skulls are unchanged.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/cost-scaled-push.test.mjs tests/npc-cost-scaled-area-save.test.mjs tests/dungeon-combat-mandible-frenzy.test.mjs tests/mandible-frenzy-record.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the validator and schema field, the leaf (no combat-core import, #2388; the push is injected), the one call in `executeCostScaledAreaSave` after the damage (its text gains the push line) and the data entry with the Task 1 hash.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/npc-ally-reaction-grants*.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `cost-scaled-push.mjs` imported by `mandible-frenzy.mjs`, the #2230 paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Dancing Night Parade with two adjacent scratch creatures uses Wasshoi! at 2 actions: damage once, the failing creature lands 10 ft away, the saving one stays, a second use the same round is not offered; a Laruhao-style command reaches it through #3735.
- [ ] **Step 7: Commit** `git commit -m "feat(#3840): Wasshoi! Wasshoi! pushes what fails its save"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the entry (Task 2); `pushOnFailure` in validator and schema (Task 2); the leaf and the one-line call (Task 2); straight-away direction and the troop case (Task 2); the chat line (Task 2); Task 1's signature and unit read; the spec tests (Task 2).
- Found beyond the spec: `pushTokenAway` takes squares, so the leaf converts 10 ft by the scene grid; the #3735 grant row for Wasshoi! already exists, so nothing there changes.
- Left to code reads at implementation: whether `core` already exposes `pushTokenAway` and the blocked-push return (Task 1).
- Types: `pushOnFailure`, `pushFailed`, `failedIds` are named the same in every task.
