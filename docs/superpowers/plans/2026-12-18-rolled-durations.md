# Rolled Durations in the Save-Override Family Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The reviewed save-override table accepts a rolled condition duration (`{ dice: "1d4", unit: "rounds" }`), rolled once per affected creature through the same resolver the aura-linked family uses, and four reviewed rows use it: Mesmerizing Melody (Melody On The Wind, Melodic Squall), Torturous Buzz and Light Pulse.

**Architecture:** Reuse, do not rebuild. **Naming correction to the spec:** the shared resolver is `resolveBlockDurations(block, roll)` in `scripts/aura-linked-save.mjs` (line ~138; the spec's `resolveRolledDurations` is the same idea): it rolls each `{ dice, unit }` condition once through `roll(dice) -> Promise<number>`, falls back to the die's maximum with a GM note on a failed roll, and returns `{ block, notes }`. The executor loop in `applyNpcAbilityDegree`'s caller (`dungeon-combat.mjs` ~15796) is **per target**, and its `family === "auraLinked"` branch already calls `resolveBlockDurations(picked, rollDiceTotal)`; the `family === "override"` branch just beside it (the `// #1103` comment, `auraNotes = collectGmNotes(degree)`) gets the same call, so each creature rolls its own. `rollDiceTotal` (`combat-primitives.mjs` ~3397, `new Roll(dice).evaluate()`) is the module's roll helper; #2863's `rollForActor` replaces that one call later, with no change here. The override-table validator accepts the `{ dice, unit }` shape. `dungeon-combat.mjs` gets only that one branch change (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-rolled-durations-design.md`. Refs #2448, #1613.

## Global Constraints

- **Duration shape** (the one `resolveBlockDurations` reads): `durationSeconds: { dice: "NdM", unit: "rounds" }` on a condition. It returns seconds as `rounds * SECONDS_PER_ROUND` (6): the table's `unit` is `rounds` only.
- **One roll per creature** (the spec's call, an owner-review point: the text does not say): the executor's per-target loop calls the resolver once per target, so each target's duration is its own roll. The roll is made only for a degree that applies the rolled condition (a degree whose conditions have no rolled duration rolls nothing).
- **Failed roll:** maximum (`diceMax`) plus the resolver's own GM note ("rolling 1d4 failed, used the maximum (4 rounds); shorten it by hand if needed").
- **Display:** each creature's note reads "`<slug> for <n> rounds`" (the resolver's own note), carried in the result card through `auraNotes` as the aura path does.
- **The four rows** (hashes and values verified against the batch-1 plan's table rows 6, 8, 15, 16; the worker reads each text at Task 3 Step 1):
  - Mesmerizing Melody, Melody On The Wind `016918cb30401c`: Will DC 30, 30-foot emanation; critical success unaffected; success Fascinated 1 round with 24-hour immunity (`immuneSeconds: 86400`); failure Fascinated `{ dice: "1d4", unit: "rounds" }`; critical failure: as the text says (the batch-1 row says "as failure"; the worker copies the real text).
  - Mesmerizing Melody, Melodic Squall `1a7e6566b7e94c`: the same at Will DC 36.
  - Torturous Buzz, Hellwasp Swarm `01963a4ce20344`: Will DC 26, 20-foot emanation; critical success unaffected with 1-minute immunity; success unaffected; failure Confused 1 round (6 s); critical failure Confused `1d4 rounds`. **Immunity on a critical success only** (`immuneSeconds` is per-row in this table: if the table can only grant immunity regardless of degree, the worker records that on the ticket and keeps the table's own rule, the one batch 1 used for Stunning Screech).
  - Light Pulse, Moonflower `14105d754eefee`: Fortitude DC 23, 50-foot emanation, targets not Moonflowers (`targetFilter.excludeNames: ["Moonflower"]`); success unaffected; failure Dazzled `1d4 rounds`; critical failure Blinded `1d4 rounds`; recharge `1d4` rounds is the item's own.
  - `05b0850188fe25` (Melody On The Wind at Will DC 29, a fixed 4 rounds) already needs nothing: its row is batch 1's, untouched here.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2448, stays open; after the last task merges the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| rolled duration | `{ dice: "1d4", unit: "rounds" }` in `data/npc-save-overrides.json` | resolved to a number of seconds by `resolveBlockDurations` before the condition is applied; the live executor already gets the aura-linked shape (`descriptor.degrees[outcome]` for the override family is the table's block): Task 3 Step 1 prints one resolved block |
| roll result | n/a | `new Roll("1d4").evaluate()` then `roll.total` (a number); a roll the player rolls by hand (#2863) is the same shape |
| condition application | n/a | `applyNpcAbilityDegree(combat, combatant, item, target, degree)` records `expiry: { expiresAt... }` from a numeric `durationSeconds` (the existing integer branch, ~15500), unchanged |
| override row | `data/npc-save-overrides.json` | pinned by `name` + `descriptionHash` + `fixture` with an owner `approvedBy` comment; the loader's validation is the only reader |

Type branches: a degree with and without a rolled condition; two targets in one use (each rolls); a roll that throws; a roll that returns a non-number.

## Review Focus

- Two creatures affected by one use get independent rolls and independent durations (Task 2).
- A degree with no rolled duration rolls nothing and records exactly what it did before (Task 2, regression).
- A failed or non-numeric roll uses the maximum and says so (Task 2).
- The validator accepts only `{ dice: "NdM", unit: "rounds" }` objects (not a bare string, not another unit) and still accepts null and integers (Task 1).
- Each row gives the right conditions, durations and immunities per degree, and a changed text drops it (Task 3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 3's wiring test drives the real override lookup, executor loop and `applyNpcAbilityDegree` with a Hellwasp Swarm and two fixture targets and a seeded roll; it must **fail** while the executor branch or the rows are absent, asserting two recorded durations.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** rolling once per use instead of per creature (Task 2); dropping the `family === "override"` call (Task 2); accepting any object in the validator (Task 1); changing a row's hash (Task 3).

---

### Task 1: The validator accepts a rolled duration

**Files:**
- Modify: `scripts/npc-save-overrides-table.mjs` (`secondsOk`, ~line 24: add `durationOk` accepting `secondsOk` or `{ dice: /^\d+d\d+$/, unit: "rounds" }`; use it for conditions only, not penalties or `immuneSeconds`; update the problem message that says rolled durations are unsupported)
- Test: `tests/npc-save-overrides-rolled.test.mjs` (new), `tests/npc-save-overrides-table.test.mjs` (neighbour, run unchanged)

- [ ] **Step 1: Write the failing tests:** a row with a condition `durationSeconds: { dice: "1d4", unit: "rounds" }` validates; `{ dice: "1d4", unit: "minutes" }`, `{ dice: "d4", unit: "rounds" }`, `"1d4"` and `{}` are rejected with a problem naming the condition; a rolled duration on a penalty is still rejected; null and positive integers still pass. Run `npx vitest run tests/npc-save-overrides-rolled.test.mjs tests/npc-save-overrides-table.test.mjs`: FAIL on the new file only.
- [ ] **Step 2: Implement.** **Step 3: Run to verify.** PASS, neighbour unchanged.
- [ ] **Step 4: Commit** `feat(#2448): the override table accepts rolled durations`.

---

### Task 2: Resolve per creature in the executor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (the `else if (descriptor.family === "override")` branch, ~15796: `const resolved = await resolveBlockDurations(degree, rollDiceTotal); degree = resolved.block; auraNotes = [...collectGmNotes(degree), ...resolved.notes];`; both names are already imported in that file; **one branch, no new logic**, #2388)
- Test: `tests/override-rolled-durations.test.mjs` (new; read `tests/aura-linked-save.test.mjs` ~212 for the executor-level fixture shape)

- [ ] **Step 1: Write the failing tests** (compendium-shaped block and a live-shaped one with the real `descriptor.degrees` structure): two targets in one use roll twice, with a stub roll returning 2 then 3, and record 12 s and 18 s; a degree without a rolled duration calls the roll zero times and its result equals the pre-change result (regression); a roll that throws gives the maximum 24 s plus the note; a roll returning `NaN` does the same; the card notes include "fascinated for 3 rounds". Run `npx vitest run tests/override-rolled-durations.test.mjs`: FAIL.
- [ ] **Step 2: Implement.** **Step 3: Run to verify they pass**, plus `tests/aura-linked-save.test.mjs tests/aura-linked-raise.test.mjs` unchanged. PASS.
- [ ] **Step 4: Commit** `feat(#2448): roll override durations per creature`.

---

### Task 3: The four rows, audit and wiring

**Files:**
- Modify: `data/npc-save-overrides.json` (four rows shaped like their batch-1 neighbours: `key`, `name`, `descriptionHash`, `save`, `shape`, `targetFilter?`, `immuneSeconds?`, `degrees`, `rechargeFormula?` for Light Pulse, `reviewer`, `fixture`, and the owner's `approvedBy` comment copied from the ticket once the owner has approved), the audit fixture only if these abilities are listed (`grep -n "Mesmerizing Melody\|Torturous Buzz\|Light Pulse" tests/fixtures/*.json tools/*.mjs`)
- Test: `tests/override-rolled-rows.test.mjs` (new), `tests/npc-save-overrides-batch1.test.mjs` (neighbour, run unchanged)

- [ ] **Step 1 (live gate, worker, read-only):** read the four items from the world and print each hash and text against the Global Constraints (the critical-failure line of the two Melody texts and Torturous Buzz's immunity rule come from the real text); print one resolved block for a failed Melody save.
- [ ] **Step 2: Write the failing tests:** each row loads with no problems against its real item; a changed text drops it; each degree gives the conditions, durations and immunity above; Light Pulse excludes Moonflowers; the wiring test in Wiring-red above. Run `npx vitest run tests/override-rolled-rows.test.mjs`: FAIL.
- [ ] **Step 3: Add the rows**; run each mutation once by hand and note on the ticket. **Step 4: Run to verify.** PASS.
- [ ] **Step 5 (live gate, worker, owner-confirmed for any Foundry write):** a Hellwasp Swarm uses Torturous Buzz on two test targets that both critically fail: they show different (or equal by chance) rolled durations, each on its own card line, and each condition ends on time. Record on the ticket.
- [ ] **Step 6: Commit** `feat(#2448): rolled-duration rows`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2448, stays open"). Do not hand-bump `module.json`.

---

## Gate

- **Architecture impact:** none (no new file or import).
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 3 Step 5.
- **Owner-review points:** (1) the owner approves the four rows at plan time (umbrella #1613 rule); (2) one roll per creature, not per use (the spec's call; the text does not say); (3) the spec's `resolveRolledDurations` is `resolveBlockDurations`.
- **Ordering:** `dungeon-combat.mjs` seam beside the #2447 plan's; the roll is `rollDiceTotal` today and becomes #2863's `rollForActor` seam when that lands, with no change here. Run one at a time with #2447 and #2863.

---

## Changes at execution (#2448)

- **Plan changed to follow the text** (dispatcher-accepted): (1) both Mesmerizing Melody texts say "A creature that succeeds at its save is temporarily immune for 24 hours", so `immuneSeconds: 86400` is on success **and** critical success (the plan had it on success only); (2) the Melody texts have no Critical Failure line, so critical failure takes the failure block (Fascinated 1d4 rounds); (3) a descriptor-level `immuneSeconds` applies after any rolled save (failures too), so the immunity is degree-level. The grammar already read the immunity, shapes, DCs, the Light Pulse recharge tag and its Moonflower filter, so the rows carry only `degrees`; hashes, DCs and durations are the approved ones.
- Task 1 also changed the neighbour test that asserted rolled durations were unsupported (`tests/npc-save-overrides-table.test.mjs`: it now rejects a rolled duration in another unit), and the JSON schema accepts the `{ dice, unit: "rounds" }` object.
- `dungeon-combat.mjs`: one branch, as planned (`resolveBlockDurations(degree, rollDiceTotal)`; the Light Pulse recharge `1d4` rolls first, then one duration per affected creature).
- Audit golden regenerated by tool (120 -> 123 auto), slice `expected` for the three rows edited textually, `MIN_AUTO_COUNT` 123, remainder-class `shipped["#2448 rolled durations"]`.
