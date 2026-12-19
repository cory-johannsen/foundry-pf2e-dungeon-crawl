# Derghodaemon's Stare Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Derghodaemon uses Stare against one non-evil enemy it can see at any distance (owner ruling 2026-12-19): Will DC 32 or Confused for 1 round (1 minute on a critical failure), 10 minutes immune afterwards.

**Architecture:** One reviewed row in `data/npc-save-overrides.json` (pinned by `descriptionHash`, `excludeTraits: ["evil"]`, `immuneSeconds: 600`) plus the smallest engine change that lets a single-target save override have **no distance cap**: a descriptor key `lineOfSightOnly: true` (validator `DESCRIPTOR_KEYS`, `npc-save-overrides-table.mjs` ~20) read by the candidate builder, which then requires `hasLineOfSight` (and, for the `visual` trait, that the target can see: not Blinded) but no range. The save's incapacitation handling is the engine's existing one (the item carries the trait), verified in Task 1 Step 1.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-derghodaemon-stare-design.md`. Refs #2885, #2450, #1613, #1574, `docs/superpowers/specs/2026-12-18-burst-no-range-design.md` (which left this text out because it states no range).

## Global Constraints

- **Pack text (8.7.2), quoted, with plain-text `descriptionHash` (printed by the planner; the worker re-prints in Task 1 Step 1):** **Derghodaemon's Stare** `0c65360b1386db` (Derghodaemon, level 12; 1 action; traits divine, emotion, incapacitation, mental, visual): "A non-evil target must succeed at a Will save (DC 32) or become Confused for 1 round, or 1 minute on a critical failure. It is temporarily immune for 10 minutes." (The ticket's claim that the item lacks the visual trait is wrong: it carries `visual`, as the spec records.)
- **Owner ruling (2026-12-19, recorded in the spec):** reach is **line of sight with no distance cap**; the visual trait requires only that the target can see the derghodaemon; no number is invented; a GM can change it with a house rule. Not a deviation from the text (the text states no range).
- **Row (Task 1):** `save-override|derghodaemons-stare-0c65` with `save: "will"`, `descriptionHash: "0c65360b1386db"`, descriptor `{ immuneSeconds: 600, lineOfSightOnly: true, targetFilter: { excludeTraits: ["evil"], excludeNames: [], livingOnly: false }, degrees: { criticalSuccess: { none: true, ... }, success: { none: true, ... }, failure: { conditions: [{ slug: "confused", durationSeconds: 6 }] }, criticalFailure: { conditions: [{ slug: "confused", durationSeconds: 60 }] } } }` (the text states no effect for a success or critical success). DC 32 is read from the text's own check (the engine reads it; Step 1 confirms), not duplicated in the row. `reviewer` records the owner ruling and the visual-trait reading; `fixture { name, descriptionHash }`. A changed text disables the row.
- **Targeting (Task 2):** one enemy, non-evil (trait `evil` on `actor.traits`, a Set live, an Array in compendium fixtures), alive, in line of sight of the derghodaemon (`hasLineOfSight`, the builder's existing check, `agent-candidates.mjs`/#91) at **any distance**, and not already immune to this ability; because the ability is **visual** a target that cannot see the derghodaemon is not offered: Blinded (read from the target's actor conditions, `actorHasCondition(actor, "blinded")`) or line of sight blocked (already excluded). No other condition is guessed (Dazzled does not stop seeing; a creature in darkness is not modelled beyond line of sight).
- **Incapacitation:** the item carries the trait, so a target of higher level than the derghodaemon (12) improves its save result by one degree through the engine's existing handling (#915's save roll passes the item's traits, `rollNpcAbilitySave`); Task 1 Step 1 confirms for a single-target override. If it does not, the plan adds the trait pass-through from the system's own implementation rather than reimplementing the rule.
- **AI:** offered when at least one eligible enemy is in line of sight and not immune, preferring one not already Confused. **Display:** the card names the target, the DC and the result and notes "reach: line of sight, owner ruling".
- **Left out:** a distance cap (ruled out); the other save-remainder rows.
- Runtime change (`data/`, plus a small `scripts/` addition): world reload. Agents do not bump `module.json` (#2386). Refs #2885, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability item | `type: "action"`, `actions.value` 1, traits array | same live, traits on `item.system.traits.value` (Array); Task 1 Step 1 prints the hash and traits on a live Derghodaemon |
| target traits | `system.traits.value` Array | `actor.traits` a Set on prepared actors (the fixture carries both) |
| conditions | `system.slug` | `actorHasCondition(actor, "blinded")` over live condition items |
| level | `system.details.level.value` | `actor.level`; the incapacitation comparison reads it (engine) |
| override row | `data/npc-save-overrides.json` | the Stunning Screech row is the live shape (descriptor keys `degrees`, `shape`, `targetFilter`, `immuneSeconds`, `rechargeFormula`); a row without `shape` is the new single-target form |

Type branches: evil versus non-evil; in line of sight versus blocked; Blinded versus not; immune versus not; each save degree; a target of higher level.

## Review Focus

- A non-evil enemy in line of sight is offered at **any** distance; an evil one never; one behind a wall or unable to see (Blinded) is not (Task 2).
- Failure gives Confused for 1 round, critical failure for 1 minute, success nothing; 10 minutes of immunity is recorded once the save is attempted (Task 1).
- A higher-level target improves its result by one degree (Task 1).
- A changed text disables the row (Task 1).

## Wiring-red and mutation requirement

- **Wiring red:** Task 3's test loads the real table and runs the real candidate builder and executor on a live-shaped Derghodaemon and targets (stubbed save and line of sight); it must **fail** while the row or the `lineOfSightOnly` handling is absent.
- **Mutations (each turns the named test red, run once, noted on the ticket):** adding a distance cap (Task 2); offering an evil target (Task 2); applying Confused on a success (Task 1); changed hash (Task 1).

---

### Task 1: The row and the descriptor key

**Files:** Modify `data/npc-save-overrides.json` (the row), `scripts/npc-save-overrides-table.mjs` (`DESCRIPTOR_KEYS` gains `lineOfSightOnly`, validated as `true` only, rejected with `shape`). Test: `tests/derghodaemon-stare.test.mjs`; regression `tests/npc-save-overrides*.test.mjs`.

- [ ] **Step 1 (live gate, read-only):** print the hash on a live Derghodaemon (expect `0c65360b1386db`; a mismatch stops the task), the descriptor `parseSaveAbility` returns for this text today and the exact gate that rejects it (missing range), and whether a single-target save passes the item's `incapacitation` trait to the roll; paste on #2885.
- [ ] **Step 2: Write the failing tests** (live-shaped traits Set beside the compendium Array): the row validates; `lineOfSightOnly` with `shape` is rejected; each degree's effect and the 600 s immunity; the incapacitation degree improvement for a level 13 target; a changed text drops the row. FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/derghodaemon-stare.test.mjs tests/npc-save-overrides*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2885: Derghodaemon's Stare row`).

### Task 2: Line-of-sight targeting

**Files:** Modify the candidate builder or the override offer seam Step 1 of Task 1 names (`scripts/agent-candidates.mjs` or `scripts/combat-leaves-4.mjs`; **a call-through line only** in `dungeon-combat.mjs`). Test: `tests/derghodaemon-stare-targeting.test.mjs`; regression `tests/agent-candidates*.test.mjs`.

- [ ] **Step 1: Write the failing tests:** Review Focus line 1 (any distance offered, evil excluded, Blinded and blocked-sight excluded, an immune target skipped, preference for a non-Confused one). FAIL.
- [ ] **Step 2: Implement.** **Step 3: Run:** `npx vitest run tests/derghodaemon-stare-targeting.test.mjs tests/agent-candidates*.test.mjs`. PASS.
- [ ] **Step 4: Commit** (`#2885: Stare targets by line of sight`).

### Task 3: Wiring and live check

**Files:** Modify `docs/architecture.md` only if imports changed (run `update-architecture-docs`); Test `tests/derghodaemon-wiring.test.mjs`.

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 2:** fix gaps.
- [ ] **Step 3: Run:** the wiring test, Tasks 1-2 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [ ] **Step 4: Mutations** (above), run once, noted on the ticket. **Step 5: Architecture:** run `update-architecture-docs`; no new file expected.
- [ ] **Step 6 (live, verification):** a Derghodaemon and PCs across a long hall: Stare is offered at distance to a non-evil PC in sight, never to an evil one or one behind a wall; Will DC 32, Confused 1 round (1 minute on a critical failure), 10 minutes of immunity. Note results on the ticket. **Step 7: Commit** (`#2885: wire Stare`).

---

## Gate

- **Architecture impact:** none (no new file); Task 3 Step 5 refreshes `docs/architecture.md` only if imports changed.
- **Deployment impact:** `data/` and a small `scripts/` addition: a world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 3 Step 6.
- **Design points (review notes):** (1) the spec said "no engine change", but a single-target override with no range needs the small `lineOfSightOnly` descriptor key, since the engine rejects a text with no range (Task 1 Step 1 confirms the exact gate); (2) the reach is the owner's 2026-12-19 ruling, not an invented number; (3) a Blinded target is not offered because the ability is visual.
- **Ordering:** 1, 2, 3 in order. `agent-candidates.mjs` and `npc-save-overrides-table.mjs` seams overlap #2874's Task 1: run one at a time.
