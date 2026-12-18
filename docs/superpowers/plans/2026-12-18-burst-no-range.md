# Bursts With No Stated Range Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two reviewed save-override rows state a 30-foot burst with its size as the range (`rangeFeet: 30`), so Stunning Screech (Vrock) and Otherworldly Laugh (Korred) are offered; the default parser still refuses a burst with no range and no entry; `evil` joins the target-filter traits.

**Architecture:** Data plus one constant. Nothing in the pipeline changes: the override table's `shape` already takes `{ areaType, distanceFeet, rangeFeet? }` (`npc-save-overrides-table.mjs` ~65), and `npc-ability-overrides.mjs` ~348 already carries a `burst` with `rangeFeet` (a precedent: `{ areaType: "burst", distanceFeet: 5, rangeFeet: 5 }`). `demon` and `fey` are already in `FILTER_TRAITS` (`npc-ability-parse.mjs` ~122), so the rows' filters need only `evil` added for the held-back #2885. No `dungeon-combat.mjs` change.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-burst-no-range-design.md`. Refs #2450, #1613.

## Global Constraints

- **Reading, recorded in each row's `reviewer` limitation text and flagged for the owner:** the text states a burst size ("distance:30") and no range; the rows read the burst's size as the range of its centre (`rangeFeet: 30`). A reading, not a rule. A burst with no stated range and no reviewed row stays not offered (a regression test).
- **Stunning Screech, Vrock** (level 9, 1 action, once per minute `{max 1, per PT1M}`, traits auditory, divine, incapacitation, sonic; hash `14c00c9731c628`). Pack text: "Frequency once per minute. Effect The vrock emits a shrill screech. Each non-demon creature within a @Template[burst|distance:30] must attempt a Fortitude DC 28 save. On a failure, the creature is Stunned 2, and on a critical failure, it's Stunned 3." Row: `save: "fortitude"`, `descriptor.shape: { areaType: "burst", distanceFeet: 30, rangeFeet: 30 }`, `targetFilter: { excludeTraits: ["demon"], excludeNames: [], livingOnly: false }`, critical success and success none, failure Stunned 2, critical failure Stunned 3, `durationSeconds: null` (Stunned counts down; the text gives no other duration), no immunity.
- **Otherworldly Laugh, Korred** (level 4, 2 actions, three times per day `{max 3, per day, value 3}`, traits auditory, fey, incapacitation, primal, sonic; hash `0eb60f756183f9`). Pack text: "Frequency three times per day Effect The korred unleashes an otherworldly laugh. Each non-fey creature within a @Template[burst|distance:30] must attempt a Fortitude DC 21 save. On a failure, the creature is Slowed 1 for 1 round (or Stunned 1 on a critical failure)." Row: fortitude, burst 30 with `rangeFeet: 30`, `excludeTraits: ["fey"]`, failure Slowed 1 with `durationSeconds: 6` (1 round), critical failure Stunned 1, `durationSeconds: null`, success none. The text says "Slowed 1 for 1 round (or Stunned 1 on a critical failure)": the planner reads the parenthesis as replacing the failure result on a critical failure (Stunned 1 only, not Slowed as well). The text is silent on a critical success and a success (the save outcome simply has no listed effect); both are none.
- **Filter:** add `"evil"` to `FILTER_TRAITS`. It is an alignment-style trait, not a creature type; the plan checks `CONFIG.PF2E.creatureTraits` / the actor's `system.traits.value` live (Task 1 Step 1) and the Set-versus-Array shape, because the filter reads the live traits.
- **Out of scope:** Derghodaemon's Stare (`0c65360b1386db`, #2885, awaiting an owner ruling on reach); a default range for every burst.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2450, stays open; after the last task merges the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| actor traits | `system.traits.value` array of strings | `actor.system.traits.value` is an Array on a compendium actor and a Set on a prepared live actor in this system (the module's existing filter code reads it; Task 1 Step 1 prints both for a demon, a fey and an evil creature) |
| `evil` as a trait | n/a | present in `actor.system.traits.value` of evil creatures; Task 1 Step 1 prints it for a Derghodaemon and confirms the filter's read |
| override row | `data/npc-save-overrides.json` entries `{ key, name, save, descriptionHash, descriptor { shape, targetFilter, degrees }, reviewer, approvedBy, fixture }` | the loader's validation is the only reader |
| item frequency | `system.frequency { max, per, value }` | read by the existing frequency handling (not touched) |

Type branches: a creature with and without the excluded trait, on a Set and an Array; a burst inside versus outside the range; a burst text with no row.

## Review Focus

- The two rows are offered and a burst centre within 30 feet is allowed (Task 2).
- A burst with no stated range and no row is still not offered (Task 2, regression).
- Demons are excluded from Stunning Screech and fey from Otherworldly Laugh, on both trait shapes (Task 2).
- The Korred's critical failure applies Stunned 1 only (Task 2).
- `evil` filters evil from non-evil on both trait shapes (Task 1).

## Wiring-red and mutation requirement

- **Wiring red:** Task 2's wiring test drives the real override lookup and offer builder with a Vrock and a Korred; it must **fail** while the rows are absent, asserting each is offered with the burst centre allowed up to 30 feet.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** dropping `rangeFeet` from a row (Task 2); removing `demon` from the Vrock filter (Task 2); removing `evil` from `FILTER_TRAITS` (Task 1); changing a row's hash (Task 2).

---

### Task 1: `evil` joins the filter traits

**Files:**
- Modify: `scripts/npc-ability-parse.mjs` (add `"evil"` to `FILTER_TRAITS`, ~122, in alphabetical position)
- Test: `tests/npc-target-filter-evil.test.mjs` (new), `tests/npc-ability-parse.test.mjs` (neighbour, run unchanged)

- [ ] **Step 1 (live gate, worker, read-only):** print `system.traits.value` for a demon, a fey and an evil creature (a Derghodaemon) on a live world: the container type (Set or Array) and whether `evil` is in it; record on the ticket.
- [ ] **Step 2: Write the failing tests:** `extractTargetFilter("Each non-evil creature ...")` returns `excludeTraits: ["evil"]`; the filter keeps an evil creature out and a non-evil one in, with traits as an Array and as a Set; the existing demon and fey filters are unchanged. Run `npx vitest run tests/npc-target-filter-evil.test.mjs tests/npc-ability-parse.test.mjs`: FAIL on the new file only.
- [ ] **Step 3: Implement.** **Step 4: Run to verify.** PASS.
- [ ] **Step 5: Commit** `feat(#2450): evil joins the filter traits`.

---

### Task 2: The two rows, wiring and audit

**Files:**
- Modify: `data/npc-save-overrides.json` (two entries shaped like the Menacing Growl entry: `key: "save-override|stunning-screech-14c00c"` and `"save-override|otherworldly-laugh-0eb60f"`, `name`, `save`, `descriptionHash`, `descriptor`, `reviewer` stating the burst-size-as-range limitation, `approvedBy` (the owner's comment URL, which the worker copies from the ticket once the owner has approved), `fixture`), `tests/fixtures/npc-save-ability-audit.json` (the Stunning Screech and Otherworldly Laugh rows, ~995, ~1223, ~3187, ~3801: refresh per `tools/` as the batch-1 plan did; the worker runs the audit tool and commits its output)
- Test: `tests/burst-no-range-rows.test.mjs` (new), `tests/npc-save-overrides-batch1.test.mjs` (neighbour, run unchanged)

- [ ] **Step 1 (live gate, worker, read-only):** read the Vrock's Stunning Screech and the Korred's Otherworldly Laugh from the world: hash, action count, frequency and traits against Global Constraints.
- [ ] **Step 2: Write the failing tests:** each row loads with no problems against its real item; a changed text drops it; Stunning Screech: success none, failure Stunned 2, critical failure Stunned 3; Otherworldly Laugh: failure Slowed 1 for 6 seconds, critical failure Stunned 1 only; the burst centre may be 30 feet from the user and not 31; a demon is not affected by the Screech, a fey not by the Laugh; a burst fixture text with no range and no row is still not offered; the wiring test in Wiring-red above. Run `npx vitest run tests/burst-no-range-rows.test.mjs`: FAIL.
- [ ] **Step 3: Add the rows**; refresh the audit fixture; run each mutation once by hand and note on the ticket. **Step 4: Run to verify.** PASS.
- [ ] **Step 5 (live gate, worker, owner-confirmed for any Foundry write):** a Vrock uses Stunning Screech on a test party with a demon among them: the demon is skipped, a failed save gives Stunned 2. Record on the ticket.
- [ ] **Step 6: Commit** `feat(#2450): Stunning Screech and Otherworldly Laugh`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2450, stays open"). Do not hand-bump `module.json`.

---

## Gate

- **Architecture impact:** none.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 2 Step 5.
- **Owner-review points:** (1) the owner approves the two rows at plan time (umbrella #1613 rule); (2) reading the burst's size as the range of its centre (a reviewed reading, not a rule), recorded in each row; (3) the Korred's parenthesis read as "critical failure: Stunned 1 instead of Slowed 1" and success and critical success as no effect (the text is silent on them): the dispatcher can change that; (4) Derghodaemon's Stare stays out (#2885).
- **Ordering:** data plus one constant: no conflict with the other open plans; can run any time.

---

## Changes at execution (#2450)

- **Plan changed: not data-only.** `parseSaveAbility` returned null for a burst `@Template` with no range text *before* the reviewed-shape fallback was reached (`npc-ability-parse.mjs`, the burst branch), so the table's `shape.rangeFeet` was never read and the two validated rows were not offered. One hunk in that branch now takes the reviewed shape's `rangeFeet` when the entry matches the item (hash-pinned, so a changed text falls back to refusal) and its shape is a burst with a `rangeFeet`; any other burst with no stated range stays refused. No `dungeon-combat.mjs` change.
- **Task 1 (`evil` joins the filter traits) is not part of this PR.** Neither row's filter needs it (`demon` and `fey` are already in `FILTER_TRAITS`); it belongs with #2885, which is held back.
- The audit golden, the slice snapshot rows, `MIN_AUTO_COUNT` (119), the batch-1 deferred list and the remainder-class `shipped` map moved with the two abilities.
