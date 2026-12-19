# Requirements-Gate Abilities (Extract Memory; Smother and Hydraulic Asphyxiation already built) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Nymolus's Extract Memory is offered when an adjacent opponent is Grabbed, Paralyzed, Restrained or Unconscious. Smother and Hydraulic Asphyxiation, the other two abilities of #1350, are **already built** and only need a live confirmation.

**Plan-time finding (corrects the spec):** #2382 (PR #2921, merged) already ships both: Smother (Omox, DC 32) is the grab-save row `grab-save|smother-omox-0c03` (`requires: "heldGrabbedOrRestrained"`, hash `0c03ca5c770500`), and Hydraulic Asphyxiation (Merfolk Wavecaller) is the ended-by row `ended-by|hydraulic-asphyxiation|merfolk-wavecaller-088b` (hash `088b98579fdd5d`, `requires: "submergedBreathHolding"`, checked in `npc-ended-by-execute.mjs` ~90 through `submergedAir(target.actor)`, 30 ft single target, Fortitude DC 18, Immobilized 1 round, `airLoss` 1d4 x1 / x2). So the spec's Smother entry and its new `submergedBreathHolderInRange` gate case are **not built again**: the existing `submergedBreathHolding` requirement is the gate the spec describes. This plan adds nothing for them beyond a live check.

**Architecture:** Extract Memory becomes one more row of the ended-by table (`data/npc-ended-by-abilities.json`, `scripts/npc-ended-by.mjs`, `npc-ended-by-execute.mjs`) with a new target-level `requires: "helplessTarget"`, evaluated by #2944's `isHelplessTarget` (`scripts/npc-helpless-target.mjs`, already merged). `dungeon-combat.mjs` gets no new line (the table already has its candidate wiring).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-requirements-gate-abilities-design.md`. Refs #1350, #987, #2944, #2382, #1684, #1574.

## Global Constraints

- **Pack text (8.7.2), quoted, with plain-text `descriptionHash` (the worker re-prints in Task 1 Step 1):** **Extract Memory, Nymolus** `0d752c5c79d0b9` (3 actions, manipulate/mental): "Requirements The target creature must be Grabbed, Paralyzed, Restrained, Unconscious, or willing. Effect The nymolus reaches into an adjacent creature's memory and extracts up to 10 minutes of the target's experiences, forming them into a memory crystal within the nymolus's brain. The target creature must attempt a Will save (DC 27) to avoid losing its memory. Critical Success The creature is unaffected. Success The creature loses the target memory. Failure The creature loses the target memory and is Confused for 1 minute. Critical Failure As failure, but the creature can only roll to end this condition if it takes damage from the nymolus themself or if counteracted by an effect of at least 13th level or 7th rank."
- **Row (Task 1):** `ended-by|extract-memory|nymolus-0d75`, cost 3, `save { stat: "will", dc: 27 }`, `shape { type: "single", rangeFeet: 5 }` (adjacent), `requires: "helplessTarget"` (new, validator and `illegalReason` case: `!isHelplessTarget(target.actor, actorHasCondition)` returns `"notHelpless"`), `targetFilter: null`, `replaces: false`; degrees: critical success `none: true`; success `none: true` (no module effect: the memory loss is a card note); failure and critical failure `conditions [{ slug: "confused", durationSeconds: 60 }]`; `gmNotes`: "Extract Memory: the target loses up to 10 minutes of memory on a success, failure or critical failure (the module cannot remove memories)" and "On a critical failure the creature can roll to end Confused only if the nymolus damages it or an effect of at least 13th level or 7th rank counteracts it (the module's Confused has no roll to end)". **A willing creature is not supported** (owner-review point, as the spec: no willing signal in the data; a willing ally is not a tactical target for an AI nymolus and a willing player character is a GM call): the row's `limitations` say so. A changed text drops the row.
- **AI:** offered when a Grabbed, Paralyzed, Restrained or Unconscious opponent is adjacent, preferring one not already Confused by this ability (the table's `carriedFrom` rule). **Display:** the card names the save, the effect and the memory note.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #1350, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability item | `type: "action"`, `actions.value` 3 | same live; Task 1 Step 1 prints the hash on a live Nymolus |
| conditions | `system.slug` | `actorHasCondition(actor, slug)` reads live condition items (the same reader `helplessTargetInReach` uses) |
| existing rows | `data/npc-ended-by-abilities.json`, `data/npc-grab-save-abilities.json` | Task 1 Step 1 re-confirms both shipped rows on a live Omox and Merfolk Wavecaller |

Type branches: each of the four conditions; adjacent versus 10 ft away; a willing ally (never offered); success, failure, critical failure.

## Review Focus

- Extract Memory is offered only against an adjacent Grabbed, Paralyzed, Restrained or Unconscious opponent, never a willing ally or a healthy adjacent one (Task 1).
- Failure and critical failure apply Confused for 1 minute, success and critical success none, with the memory notes on the card (Task 1).
- Smother and Hydraulic Asphyxiation still offer correctly (Task 2, live).
- A changed text disables the row (Task 1).

## Wiring-red and mutation requirement

- **Wiring red:** Task 2's wiring test loads the real table and runs the real offer builder and executor on a live-shaped Nymolus and targets (stubbed saves); it must **fail** while the row or the `helplessTarget` case is absent.
- **Mutations (each turns the named test red, run once, noted on the ticket):** offering against a healthy adjacent creature (Task 1); applying Confused on a success (Task 1); changed hash (Task 1).

---

### Task 1: Extract Memory

**Files:** Modify `scripts/npc-ended-by.mjs` (`requires` vocabulary and message), `scripts/npc-ended-by-execute.mjs` (`illegalReason` case through #2944's `isHelplessTarget`), `data/npc-ended-by-abilities.json` (the row). Test: `tests/npc-extract-memory.test.mjs`; regression `tests/npc-ended-by*.test.mjs`, `tests/npc-helpless-target*.test.mjs`.

**Interfaces:** `illegalReason` returns `"notHelpless"` for a `helplessTarget` row when the target has none of grabbed, paralyzed, restrained, unconscious; no new exports.

- [ ] **Step 1 (live gate, read-only):** print the Extract Memory hash on a live Nymolus (expect `0d752c5c79d0b9`; a mismatch stops the task) and confirm on a live Omox and a live Merfolk Wavecaller that Smother and Hydraulic Asphyxiation are offered (the rows from #2382); paste on #1350.
- [ ] **Step 2: Write the failing tests** (live-shaped condition items beside the compendium shape): Review Focus lines 1, 2 and 4; the row validates and a missing note or wrong `requires` is rejected. FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/npc-extract-memory.test.mjs tests/npc-ended-by*.test.mjs tests/npc-helpless-target*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#1350: Extract Memory`).

### Task 2: Wiring and live check

**Files:** Modify `docs/architecture.md` only if imports changed (run `update-architecture-docs`); Test `tests/requirements-gate-wiring.test.mjs`.

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while the row is absent. **Step 2:** fix gaps.
- [ ] **Step 3: Run:** the wiring test, Task 1 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [ ] **Step 4: Mutations** (above), run once, noted on the ticket. **Step 5: Architecture:** run `update-architecture-docs`; no new file expected.
- [ ] **Step 6 (live, verification):** a Nymolus beside an Unconscious PC (offered, Will DC 27, Confused on a failure, notes on the card) and beside a healthy PC (not offered); an Omox holding a PC (Smother) and a Wavecaller with a submerged breath-holder in 30 ft (Hydraulic Asphyxiation). Note results on the ticket. **Step 7: Commit** (`#1350: wire Extract Memory`).

---

## Gate

- **Architecture impact:** none (no new file); Task 2 Step 5 refreshes `docs/architecture.md` only if imports changed (the spec said none expected).
- **Deployment impact:** `scripts/` and `data/`: world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 2 Step 6, covering all three abilities of #1350.
- **Design points (review notes):** (1) **Smother and Hydraulic Asphyxiation shipped in #2382**, so the spec's new Smother entry and `submergedBreathHolderInRange` case are not built: this plan reuses the existing rows and the existing `submergedBreathHolding` requirement; (2) willing creatures stay out of Extract Memory (no willing signal in the data; a separate ticket if wanted); (3) the memory loss and the critical-failure restriction are card notes.
- **Ordering:** 1, then 2. `npc-ended-by*.mjs` seams overlap other open plans only lightly: no collision expected.
