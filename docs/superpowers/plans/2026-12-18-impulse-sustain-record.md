# Recording Kineticist Impulse Uses (Sustain) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When an AI kineticist uses an impulse listed in a reviewed table, a self-flagged record is written into the existing `sustaining` flag; while the impulse's own effect is still on the actor, a cost-1 Sustain candidate (and Effortless Impulse's free option at turn start) extends the effect to the end of the kineticist's next turn. The table starts with Clear as Air only.

**Architecture:** Reuse #1102's machinery unchanged except for a `self` branch. New `scripts/impulse-sustain.mjs` holds the reviewed table (validator, loader, matcher, `data/kineticist-sustained-impulses.json`) and `recordImpulseUse(actor, combat, entry, effectItem)`, which writes `{ self: true, abilityName, actionName: "Sustain", combatId, until, roundsSustained: 0, maxRounds, targets: [], effectId, usedAtWorldTime }` through `recordSustaining` (`sustained-effects.mjs` ~98). In `sustained-effects.mjs`, `buildSustainCandidates` (~125) counts a `self` record as sustainable when `ctx.hasOwnEffect(entry)` holds (instead of needing an affected enemy), and `executeSustain` (~172) gets a `sustainSelf` branch beside `sustainRefresh`/`sustainMarks`. The existing sweep (`sweepSustainedEffects`, `combat-leaves-3.mjs` ~2882) already lapses a record whose `until` has passed and whose source did not Sustain, and drops it when the source is lost, so a self record needs no new sweep; combat end clears it as for NPC records. Effortless Impulse (#2166, `effortlessImpulseOptions` in `turn-start-feat-trigger.mjs` ~140) builds one option per Sustain candidate, so it needs no change. `dungeon-combat.mjs` and `combat-leaves-3.mjs` get call-through lines only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-impulse-sustain-record-design.md`. Refs #2490, #2166, #1857.

## Global Constraints

- **The table** `data/kineticist-sustained-impulses.json` (`{ version, note, entries }`), entries `{ key, name, descriptionHash, maxRounds (integer or null), effectSlug, endsOnHostileAction, reuseWindowSeconds, reviewer, approvedBy, fixture { name, descriptionHash } }`, validated like the other reviewed tables (a changed text drops the row; a duplicate `name` + `descriptionHash` is refused; a malformed row is dropped with a problem and the rest load). **One row:** Clear as Air, kineticist level 6, 2 actions, hash `08e33095d4f6be` (the hash the #2167 plan pinned; the worker re-prints it from the world), `maxRounds: null` (the text gives no cap), `effectSlug: "effect-clear-as-air"` (the effect #2167 builds), `endsOnHostileAction: true` (the base level; the level 10 and 16 softening is #2167's lifecycle and is not repeated here), `reuseWindowSeconds: 600` (a use within 10 minutes grants Concealed instead of Invisible; #2167 owns that decision and writes the world-time flag, which this plan reads from the same record's `usedAtWorldTime` only for display).
- **Pack text (the Sustain clause):** Clear as Air gives Invisible until the end of your next turn, "you can Sustain the impulse"; a hostile action ends it (levels 10 and 16 soften that); using it again within 10 minutes makes you Concealed. The worker pastes the exact clause into the row's `reviewer` from the world.
- **The record:** key = the impulse's slug (`clear-as-air`) in the existing flag `flags.pf2e-dungeon-crawl.sustaining`; `self: true`; `until` = the end of the kineticist's next turn (`endOfTargetsNextTurn(combat, combatant.id)`, `combat-primitives.mjs` ~3352); `effectId` the module-built effect item's id; `combatId`; `roundsSustained: 0`; `maxRounds` from the row. Written by `recordImpulseUse`, called by the impulse's executor right after it applies the effect: **that call is added to #2167's executor** (see Ordering).
- **Sustain candidate:** `buildSustainCandidates` for a `self` record needs no `targets`; it appears when `!atCap(entry)` and `ctx.hasOwnEffect(entry)` (the actor still has the effect item with id `entry.effectId`); cost 1; `name: "Sustain: <impulse>"`; the summary names the round count and the cap ("2/ -" when uncapped). Records without `self` behave exactly as before (regression tests).
- **Execution:** `sustainSelf` moves the effect's expiry to the end of the kineticist's next turn through the impulse's own extender (for Clear as Air, the `extendClearAsAir(actor, { combat })` function the #2167 plan exports), adds 1 to `roundsSustained`, sets `until` to the new end of next turn, and posts the card naming the impulse, the round count and the cap. It ends the record (`recordSustaining(actor, slug, null)`) when the cap is reached, when the effect is gone, or when the kineticist is defeated (`sustainedAlive`). A failure logs and leaves the record (as `sustainRefresh` does).
- **Which impulses (the dispatcher's question, checked against the pack):** of #2167, #2168 and #2170, only Clear as Air has a Sustain clause. Walk Through the Conflagration (level 14) and Fresh Produce (level 1) have none in the 8.7.2 text (no "Sustain" in either), so their plans (`2026-12-12-walk-through-conflagration.md`, `2026-12-13-fresh-produce.md`) have no dependency on this record. Other impulses with a Sustain clause are added by their own tickets as rows.
- **Module-run self effects:** the exclusion of `duration.sustained` effects (`isUnsafeSelfEffectForNpc`) stays for everything else; the row names its effect explicitly.
- **Display:** the card names the impulse, the round count and the cap.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2490, stays open; after the last task merges the ticket goes to `verification`. **Depends on #2166 (at verification, merged) and on #2167's executor and `extendClearAsAir` (planned, not yet built).**

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| `sustaining` flag | n/a | `actor.getFlag(MODULE_ID, "sustaining")`: an object keyed by ability slug whose values are the existing records (`targets` Array of `{ id, effectId }`, `until { round, turn }`, `combatId`, `roundsSustained`, `maxRounds`, `abilityName`, `actionName`); Task 1 Step 1 prints one from a live NPC with a Sustain record and confirms a `self` record needs no `targets` anywhere in `sweepSustainedEffects` (~2889 reads `entry.targets ?? []`) |
| effect item | n/a | an embedded `effect` item: `id`, `slug` (`effect-clear-as-air`), `system.duration { value, unit, expiry, sustained }`, `_stats.compendiumSource` null for a module-built effect; read through `actor.items.get(effectId)` (an EmbeddedCollection) |
| impulse item | `feat` `system.actions.value` 2, `system.traits.value` includes `impulse`, hash `08e33095d4f6be` | read by the #2167 executor through `ownedItems(actor, "feat")` |
| combat clock | n/a | `combat.round`, `combat.turn`; `endOfTargetsNextTurn` returns `{ round, turn }` |
| Effortless Impulse option | n/a | `effortlessImpulseOptions` returns one option per Sustain candidate `abilitySlug` (`turn-start-feat-trigger.mjs` ~140) |

Type branches: a `self` record versus an NPC record (with `targets`); effect present versus deleted; at cap versus under; defeated source; reuse within and outside 10 minutes.

## Review Focus

- A `self` record appears as a Sustain candidate only while its effect is on the actor, and an NPC record behaves exactly as before (Task 1).
- Executing it moves the effect to the end of the next turn and counts the round; the cap, a missing effect and defeat end it (Task 1).
- Effortless Impulse's option appears for it and runs free at turn start (Task 2).
- A changed text drops the row; an impulse not in the table writes no record (Task 2).
- Combat end clears the record (Task 2).

## Wiring-red and mutation requirement

- **Wiring red:** Task 2's wiring test drives the real impulse executor path (the #2167 executor, or its fixture when #2167 is not yet merged), then `buildSustainCandidates`, `executeSustain` and the turn-start option with a kineticist fixture; it must **fail** while the table, the record write or the `self` branch is absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** counting a `self` record sustainable with no effect present (Task 1); skipping the round count (Task 1); not writing the record on use (Task 2); changing the row's hash (Task 2).

---

### Task 1: The `self` Sustain branch

**Files:**
- Modify: `scripts/sustained-effects.mjs` (`buildSustainCandidates`: a `self` record is sustainable when `!atCap(entry) && ctx.hasOwnEffect?.(entry)`, with the summary above; `executeSustain`: `entry.self ? await sustainSelf(actor, candidate, entry, deps)`; new `sustainSelf` using `deps.extendSelfEffect(actor, entry)` and `deps.nextUntil()`), `scripts/combat-leaves-3.mjs` (`withSustainCandidates` ctx gains `hasOwnEffect: (entry) => !!combatant.actor?.items?.get(entry.effectId)`), `scripts/dungeon-combat.mjs` (`sustainDepsFor`: add `extendSelfEffect` resolving the impulse's extender by `entry.extender` name from a small registry exported by `impulse-sustain.mjs`; **dependency lines only**, #2388)
- Test: `tests/sustained-self-record.test.mjs` (new), `tests/sustained-effects.test.mjs` (neighbour: `ls tests | grep -i sustain`, run unchanged)

- [ ] **Step 1 (live gate, worker, read-only):** print a live NPC `sustaining` record and a kineticist's `clear-as-air` effect item (`id`, `slug`, `duration`); confirm `sweepSustainedEffects` copes with a record with `targets: []` and an `until`. Record on the ticket.
- [ ] **Step 2: Write the failing tests** (a compendium-shaped record and a live-shaped one): the candidate appears for a `self` record with its effect present and not when the effect is missing or at cap; an NPC record with no affected enemy still gives none; `executeSustain` extends via the stub extender, sets `roundsSustained` to 1 and the new `until`; at the cap the record is removed; a missing effect removes it; a throwing extender logs and keeps the record. Run `npx vitest run tests/sustained-self-record.test.mjs tests/sustained-effects.test.mjs`: FAIL on the new file only.
- [ ] **Step 3: Implement.** **Step 4: Run to verify they pass**, neighbour unchanged. PASS.
- [ ] **Step 5: Commit** `feat(#2490): self-flagged Sustain records`.

---

### Task 2: The table, the record write and wiring

**Files:**
- Create: `data/kineticist-sustained-impulses.json` (the Clear as Air row), `data/schema/kineticist-sustained-impulses.schema.json` if the other tables ship a schema (`ls data/schema`), `scripts/impulse-sustain.mjs` (`validateImpulseSustainTable`, `loadImpulseSustainTable`, `getImpulseSustainTable`, `setImpulseSustainTable`, `impulseSustainEntryFor(item)`, `recordImpulseUse(actor, combat, entry, effectItem)`, the extender registry `{ clearAsAir: (actor, ctx) => extendClearAsAir(actor, ctx) }`)
- Modify: `scripts/module.mjs` (load the table at ready, beside the other `load*Table` calls), the #2167 Clear as Air executor (**one call**: `await recordImpulseUse(actor, combat, impulseSustainEntryFor(item), effectItem)` after the effect is applied; if #2167 is not merged when this task starts, stop and tell the dispatcher: this task waits), `docs/architecture.md` via `update-architecture-docs` (the new file and its importers)
- Test: `tests/impulse-sustain.test.mjs` (new), `tests/impulse-sustain-wiring.test.mjs` (new)

- [ ] **Step 1 (live gate, worker, read-only):** print the Clear as Air feat's hash, action count and Sustain clause from the world; record on the ticket.
- [ ] **Step 2: Write the failing tests:** the row loads against the real item; a changed text drops it; a duplicate name+hash is refused; `recordImpulseUse` writes the `self` record with `until` at the end of the kineticist's next turn and the effect id; a feat not in the table writes nothing; Effortless Impulse's option appears for the record and runs it free at turn start (the #2166 test fixture is the template); combat end removes it; the wiring test in Wiring-red above. Run `npx vitest run tests/impulse-sustain.test.mjs tests/impulse-sustain-wiring.test.mjs`: FAIL.
- [ ] **Step 3: Implement.** Run each mutation once by hand and note on the ticket. **Step 4: Run to verify.** PASS.
- [ ] **Step 5 (live gate, worker, owner-confirmed for any Foundry write):** an AI kineticist uses Clear as Air, then Sustains it (action or Effortless Impulse at turn start): Invisible lasts through the following turn; failing to Sustain lets it lapse at turn end. Record on the ticket.
- [ ] **Step 6: Commit** `feat(#2490): the impulse Sustain table and record`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2490, stays open"). Do not hand-bump `module.json`.

---

## Gate

- **Architecture impact:** one new `scripts/` file (`impulse-sustain.mjs`) and one new data table; Task 2 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 2 Step 5.
- **Owner-review points:** (1) the owner approves the one row at plan time (umbrella rule); (2) a self-flagged record counting as sustainable while its effect stands, and starting the table with Clear as Air only (the spec's calls); (3) the plan found no Sustain clause in Walk Through the Conflagration or Fresh Produce, so they have no dependency.
- **Ordering:** Task 1 can run any time. **Task 2 waits for #2167 (Clear as Air) to be built**, since it adds one call to that executor and uses its `extendClearAsAir`; the dispatcher should run #2167 first. `sustained-effects.mjs`, `combat-leaves-3.mjs` and `dungeon-combat.mjs` seams overlap other open plans: run one at a time.
