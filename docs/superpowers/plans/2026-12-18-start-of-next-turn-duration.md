# "Until the start of its next turn" Duration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new named condition duration, `targetNextTurnStart` ("until its next turn begins"), works wherever `untilNextTurn` does, so Blinding Mane's success (Blinded until its next turn begins) is modelled; other pack saves with the same form get a row only where everything else in their text is already modelled.

**Architecture:** One pure function `startOfTargetsNextTurn(combat, targetId)` beside `endOfTargetsNextTurn` in `scripts/combat-primitives.mjs` (its slot is the same `(round, turn)` minus one slot, recorded as the existing `untilRoundTurn` expiry, so `maneuverRiderExpired` and the existing sweep remove the condition with no new sweep). The #915 degree engine (`applyNpcAbilityDegree`) gets one new `else if` branch beside the `untilNextTurn` one; the override-table validator accepts the name; the duration label reads "until its next turn begins". `dungeon-combat.mjs` gets only the branch (a call-through line, #2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-start-of-next-turn-duration-design.md`. Refs #2447, #1613.

## Global Constraints

- **Name and meaning:** `durationSeconds: "targetNextTurnStart"`: the condition ends at the moment the target's next turn begins.
- **The slot (verified against the real `endOfTargetsNextTurn`, `combat-primitives.mjs` ~3352):** with `index` the target's slot in `combat.turns`, `round`, `turn` the combat's current ones: `index < 0` (not in the combat): `{ round: round + 1, turn }` (the same one-round rule); `index > turn` (still ahead this round): `{ round, turn: index }`; otherwise (already acted, or acting now): `{ round: round + 1, turn: index }`. `maneuverRiderExpired` treats `untilRoundTurn` as ended once the combat reaches that `(round, turn)`, so the condition goes at the start of the target's turn and not at its end. The last slot needs no rollover rule (unlike the end-of-turn form, which rolls to `{ round + 1, turn: 0 }`).
- **Where accepted:** `applyNpcAbilityDegree`'s condition durations (the `untilNextTurn` branch's sibling, `dungeon-combat.mjs` ~15489); the override tables' validator (`npc-save-overrides-table.mjs`, `secondsOk`, whose message says start-of-turn durations are unsupported); the label in `npc-ability-parse.mjs` `durationLabel` (~1215, "until its next turn begins"). The strike-save and move-save validators (`npc-strike-save.mjs` line 38, `npc-move-save.mjs` line 40) list their accepted named durations; add the name there only if the worker finds a row that needs it (none does today).
- **Blinding Mane** (hash `1f242daad880bb`, Grisantian Lion level 12, 2 actions, once per day, traits incapacitation, light, primal, visual). Pack text: "All creatures within 20 feet must attempt a Fortitude DC 29 save. Critical Success The target is unaffected. Success The target is Blinded until its next turn begins. Failure The target is blinded for 1 minute. Critical Failure The target is blinded permanently." One row in `data/npc-save-overrides.json`: 20-foot emanation, every creature (the text says "all creatures"), no immunity; success Blinded `durationSeconds: "targetNextTurnStart"`, failure Blinded 60, critical failure Blinded `null` (permanent). The save-family's existing "once per day" frequency handling is the item's own.
- **The other pack texts, checked against their real text (planning read):** Trip Up (Gimmerling `19011c8e465edb`, Werendegar `000e5e64b53ea0`), Wing Flash (Sceaduinar `1a9406f7f858af`) and Anguished Cry (Ghoran Manipulator `190f6942ff971a`) are **reactions with a triggering creature**, which the save-override family does not model: left to #1613's remainder. Wing Flash (Scalliwing `1bef8e593ebdbf`) has a failure that makes the creature "spend its first action ... admiring the scalliwing" and a ranged rider; Arrogant Preen (Loblobi `0a487cb50f3c76`) has "can't take reactions" and a Fascinated-linked save each turn: both depend on unmodelled parts, left out. Trip Snare, Web, Web (At Will) and Disappoint Feaster were not found as NPC action items by the planning read (`type: "action"` under `npc`); Task 3 reads each by name and adds a row **only** if its whole text (targets, shape, the other degrees, any rider) is already expressible in the override table with the existing condition and penalty vocabulary. Otherwise it is listed on the ticket as left out with the reason.
- **Display:** the effect's label reads "until its next turn begins".
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2447, stays open; after the last task merges the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| combat turns | n/a | `combat.turns`: an Array of Combatant documents in initiative order, including defeated ones; `combat.turn` index into it (Task 1 Step 1 prints them on a started combat; the existing `endOfTargetsNextTurn` already uses `Array.from(combat.turns ?? combat.combatants)`) |
| `combat.round`, `combat.turn` | n/a | numbers; `turn` is `null` before the first turn starts (the existing function treats it as 0; so does this one) |
| expiry record | n/a | `recordNpcAbilityExpiry` entries `{ targetId, conditionSlug, expiry: { untilRoundTurn: { round, turn } }, expiresAtWorldTime: null, source }` in the `npcAbilityExpiry` combat flag (an Array); Task 1 Step 1 reads one from a live combat |
| override row | `data/npc-save-overrides.json` | pinned by `name` + `descriptionHash` + `fixture`, with an owner `approvedBy` comment; the loader's validation is the only reader (Task 2 runs the table test) |
| Blinded condition | n/a | applied through `applyConditionWithReactions` (a slug, `value: null`), as the other degrees do |

Type branches: target before, after or at the current turn; target not in the combat; the last slot; a defeated target between; three degrees.

## Review Focus

- The condition ends when the target's turn begins, not when it ends: a target acting now keeps it until its next round's turn, a target still ahead loses it at its slot this round (Task 1).
- A target missing from `combat.turns` does not throw (Task 1).
- The existing `untilNextTurn` and `endOfTargetsNextTurn` results do not change (Task 1, regression test).
- A row naming the new duration passes the validator, and an unknown named duration is still refused (Task 2).
- Blinding Mane's three degrees apply Blinded for the right time, and a changed description drops the row (Task 3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 3's wiring test drives the real override lookup and `applyNpcAbilityDegree` with a Grisantian Lion and a fixture target on a started combat; it must **fail** while the duration branch or the row is absent, asserting the recorded `untilRoundTurn`.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** using `endOfTargetsNextTurn`'s slot instead of the start slot (Task 1); dropping the branch in `applyNpcAbilityDegree` (Task 3); accepting every string in the validator (Task 2); changing the row's hash (Task 3).

---

### Task 1: The start-of-next-turn slot

**Files:**
- Modify: `scripts/combat-primitives.mjs` (add `export function startOfTargetsNextTurn(combat, targetId): { round: number, turn: number }` after `endOfTargetsNextTurn`), `tests/fixtures/dungeon-combat-exports.json` only if the export pin test requires the new name (run it and follow its message)
- Test: `tests/start-of-next-turn.test.mjs` (new)

- [ ] **Step 1 (live gate, worker, read-only):** on a started live combat print `combat.turns.length`, `combat.turn`, `combat.round` and one `npcAbilityExpiry` entry; record on the ticket.
- [ ] **Step 2: Write the failing tests** (compendium-shaped `[{id}]` turns and live-shaped Combatant-like turns): target ahead (`turns` of 4, `turn` 1, target index 3) returns `{ round, turn: 3 }`; target behind (index 0, `turn` 2) returns `{ round: round + 1, turn: 0 }`; target acting now (index equals `turn`) returns `{ round: round + 1, turn }`; the last slot returns `{ round: round + 1, turn: 3 }` for a target behind it with no rollover; a target not in the combat returns `{ round: round + 1, turn }`; `turn` null counts as 0; and a regression: `endOfTargetsNextTurn` still returns its documented values for the same fixtures. Run `npx vitest run tests/start-of-next-turn.test.mjs`: FAIL.
- [ ] **Step 3: Implement** `startOfTargetsNextTurn` mirroring `endOfTargetsNextTurn`'s reads and the slot rule in Global Constraints.
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2447): the start of the target's next turn`.

---

### Task 2: Accept the duration (engine, validator, label)

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (one new `else if (duration === "targetNextTurnStart")` branch in `applyNpcAbilityDegree` beside the `untilNextTurn` one, calling `recordExpiry` with `startOfTargetsNextTurn(combat, target.id)`; import the function with the other `combat-primitives.mjs` names; **branch only, no logic**, #2388), `scripts/npc-save-overrides-table.mjs` (a `durationOk` that accepts `secondsOk` or the one named string; the problem message names it), `scripts/npc-ability-parse.mjs` (`durationLabel` returns "until its next turn begins" for it)
- Test: `tests/start-of-next-turn-duration.test.mjs` (new), `tests/npc-save-overrides-table.test.mjs` and `tests/npc-ability-parse.test.mjs` (existing neighbours, run unchanged)

- [ ] **Step 1: Write the failing tests:** the validator accepts a row whose condition has `durationSeconds: "targetNextTurnStart"` and still rejects `"untilNextTurn"`, `"bogus"` and `0` in this table; `durationLabel("targetNextTurnStart")` is "until its next turn begins"; `applyNpcAbilityDegree` with a condition carrying the duration records one expiry `{ untilRoundTurn: startOfTargetsNextTurn(...) }` for the target and none for a second application at the same moment (the existing `untilNextTurn` test is the template; read it for the call shape). Run `npx vitest run tests/start-of-next-turn-duration.test.mjs tests/npc-save-overrides-table.test.mjs tests/npc-ability-parse.test.mjs`: FAIL on the new file only.
- [ ] **Step 2: Implement.** **Step 3: Run to verify they pass.** PASS, the neighbours unchanged.
- [ ] **Step 4: Commit** `feat(#2447): accept targetNextTurnStart`.

---

### Task 3: Blinding Mane, the audit rows and architecture

**Files:**
- Modify: `data/npc-save-overrides.json` (the Blinding Mane row, shaped like its batch-1 neighbours: `key`, `name`, `descriptionHash: "1f242daad880bb"`, `save { stat: "fortitude", dc: 29 }`, `shape { type: "emanation", distanceFeet: 20 }`, degrees as in Global Constraints, `reviewer`, `fixture`; and the owner's `approvedBy` comment, which the worker copies from the ticket once the owner has approved the row), the audit fixture only if Blinding Mane is listed there (`grep -n "Blinding Mane" tests/fixtures/*.json tools/*.mjs`)
- Test: `tests/start-of-next-turn-blinding-mane.test.mjs` (new), `tests/npc-save-overrides-batch1.test.mjs` (neighbour, run unchanged)

- [ ] **Step 1 (live gate, worker, read-only):** read the Grisantian Lion's Blinding Mane from the world: hash `1f242daad880bb`, once per day, 2 actions; read Trip Snare, Web, Web (At Will) and Disappoint Feaster by name from the world (they may be spells or other item types) and record each text and whether it is fully expressible; add a row only for those that are, each with its own pin, fixture and test; list the rest on the ticket as left out with the reason.
- [ ] **Step 2: Write the failing tests:** the row loads with no problems against the real item; a changed text drops it; critical success none; success Blinded recorded with `untilRoundTurn` at the target's next turn start; failure Blinded 60 seconds; critical failure Blinded with no expiry; the wiring test in Wiring-red above. Run: FAIL.
- [ ] **Step 3: Add the row(s)**; run each mutation once by hand and note on the ticket. **Step 4: Run to verify.** PASS.
- [ ] **Step 5 (live gate, worker, owner-confirmed for any Foundry write):** a Grisantian Lion uses Blinding Mane on a test party: a success Blinded ends as the target's turn begins; a failure lasts a minute. Record on the ticket.
- [ ] **Step 6: Commit** `feat(#2447): Blinding Mane`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2447, stays open"). Do not hand-bump `module.json`.

---

## Gate

- **Architecture impact:** none (one new exported function in `combat-primitives.mjs`, already imported by `dungeon-combat.mjs`). The `dungeon-combat-exports.json` pin is updated only if the export test asks.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 3 Step 5.
- **Owner-review points:** (1) the owner approves the Blinding Mane row at plan time (umbrella #1613 rule), and any further row Step 1 adds; (2) the conditional scope (other rows only when fully modelled) is the spec's call, with the planning read's finding that the reaction and rider texts are out; (3) the "once per day" frequency and the "all creatures" reading (allies in the 20 feet included).
- **Ordering:** edits `combat-primitives.mjs` and a `dungeon-combat.mjs` branch beside the #2448 (rolled durations) plan's, which also touches the `applyNpcAbilityDegree` duration branches: run one at a time.

---

## Changes at execution (#2447)

- **One PR for all three tasks** (one function, one engine branch, one row).
- **Row shape follows the shipped table, not the plan's sketch:** the descriptor carries only `degrees`; the 20-foot emanation, Fortitude DC 29 and the once-per-day frequency come from the item's own text (the grammar reads "All creatures within 20 feet"), exactly like the Menacing Growl row. `affectsAllies` is true, which is the owner-approved "all creatures" reading.
- **Other texts (Task 3 Step 1):** Web and Web (At Will) are spell items, not NPC action items; Trip Snare and Disappoint Feaster were not found with a start-of-next-turn form in the pack (read against the pf2e 8.7.2 packs). No row added for any of them; the reaction and rider texts the plan lists stay in #1613's remainder.
- **Live shape:** a prepared item carries `frequency.value` (the uses left, from `max`); the compendium source has none and the offer path skips an ability whose `value` is not a number, so the wiring test gives the item the live shape.
- The audit golden (119 to 120 auto), the slice snapshot row, `MIN_AUTO_COUNT`, the batch-1 deferred list and the remainder-class `shipped` map moved with Blinding Mane.
