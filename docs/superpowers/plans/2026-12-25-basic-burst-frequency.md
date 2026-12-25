# Basic-Save Bursts with a Use Frequency Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A basic-burst ability with a use frequency (once per round, once per day, once per 10 minutes) is not offered when its frequency is spent and spends it on use; Arrow Volley (Merztorlegon) and Hail of Thorns (Fangwood Sentinel Corps), both once per round, ship as rows, and the frequency-waiting rows of #3647, #3649, #3650 and #3651 unblock.

**Architecture:** A new leaf `scripts/burst-frequency.mjs` that wraps the existing helpers with no rules of its own (per round: the `abilityRecharge` store through `core.isAbilityRecharged`/`core.setAbilityRecharge`; per day and per 10 minutes: `isFrequencyAvailable`/`frequencySpendUpdate` of `scripts/frequency-refill.mjs`); `perSeconds` in `frequency-refill.mjs` gains `PT10M` and `PT1M`; an optional row `frequency: { max, per }` for an item that carries none (Grem-a-pult); the executor gates the offer and spends on use.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-basic-burst-frequency-design.md` (Refs #3653, #3481, #3647, #3649, #3650, #3651, #3726, #2289).

**Depends on:** nothing unmerged: #3481's family, `frequency-refill.mjs` (#2289) and the `abilityRecharge` store are on `main`. **This is the dependency of the frequency-waiting rows** of #3647 (Exploding Red Breath's recharge is its own field, not this), #3649 (Firecracker Salvo, Grem-a-pult, Storm of Paper), #3650 (Fire Shortbows!), #3651 (Apocalyptic Roar); plan it ahead of them and add each row when its remaining dependency lands (Pistol Salvo also needs #3726). Shared seam: the #3647-#3652 plans edit the same validator, executor and `BASIC_BURST_CORE` line: later merges rebase.

## Global Constraints

- **Frequencies (pf2e 8.7.2; read each from the pack, never memory):** Arrow Volley (Merztorlegon) and Hail of Thorns (Fangwood Sentinel Corps): `system.frequency { max: 1, per: "round" }`; Fire Shortbows! and Firecracker Salvo: round; Grem-a-pult (Gremlin Swarm): no `system.frequency` on the item, only "Frequency once per round" in the description; Storm of Paper (Willowshore Waldgeist) and Apocalyptic Roar (Executor Archdragon): `per: "day"`; Pistol Salvo (Black Powder Crew): `per: "PT10M"`.
- **The gate (`scripts/burst-frequency.mjs`):** `burstFrequencyOf(item, entry): { max, per } | null` (the item's own `system.frequency`, else the row's `frequency`, else null); `burstAvailable(combat, combatant, item, entry, core, now): boolean`; `spendBurstFrequency(combat, combatant, item, entry, core, now): Promise<void>`. Per `round`: available unless `core.isAbilityRecharged` is false, spent by `core.setAbilityRecharge(combat, combatant.id, core.actionItemSlug(item), "1")` (the gated-self precedent, `dungeon-combat.mjs:13152`; "back next round"); the use counter is never touched for a round frequency (`usesFlagRecharge`). Per `day`, `PT10M`, `PT1M`, `PT1H`: available per `isFrequencyAvailable(item, now)`, spent by `item.update(frequencySpendUpdate(item, now))` (a day counter is restored by rest as in pf2e). A row-only frequency (an item with none) is enforced through the `abilityRecharge` store for `round` and refused (the row is not valid) for any other `per`, since there is no counter to spend; the validator says so. An item with a numeric `value` of `undefined`/unreadable: not gated and a console warning (never guessed). Execution re-reads the gate, so a stale offer costs nothing (`performed: false`).
- **The refill table:** `perSeconds` in `frequency-refill.mjs` gains `PT10M` (600) and `PT1M` (60) beside `PT1H` (3600); every other `per` (day, round, turn, week, month) stays null (never a refill stamp). The hourly behaviour is unchanged.
- **Row `frequency`:** optional `{ max: positive integer, per: "round" }` used only when the item has none; a test asserts every other shipped row's `frequency` (where present) matches its item's own. The text is hash-pinned, so a changed description disables the row.
- **Offer metadata:** `frequencyLabel` (today `null` in `basicBurstEntries`) becomes the label ("once per round", "once per day", "once per 10 minutes") so the AI sees it.
- **Rows now (2 texts):** Arrow Volley (Merztorlegon) and Hail of Thorns (Fangwood Sentinel Corps), each from its pack item, hash by `descriptionHash` in a throwaway script, never typed.
- **Audit:** `tools/audit-basic-burst-saves.mjs` stops reporting a frequency as an uncovered reason for these texts; Firecracker Salvo, Grem-a-pult, Storm of Paper, Apocalyptic Roar and Fire Shortbows! report only their remaining blockers (#3649, #3651, #3650, #3726 for Pistol Salvo).
- `dungeon-combat.mjs`: at most the `BASIC_BURST_CORE` line (add `isAbilityRecharged`, `setAbilityRecharge`, `isFrequencyAvailable`, `frequencySpendUpdate` if the #3647/#3649 plans have not already added them). Source-pin tests apply. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| item frequency | `item.system.frequency { value, max, per }`, `value` a number (uses left) on an actor item; `per` a string ("round", "day", "PT10M", ...) | the same keys on the pack item, `value` possibly absent | frequency-refill.mjs, npc-gated-self.mjs:269 |
| recharge store | combat flag `abilityRecharge { [combatantId]: { [slug]: { availableAtRound } } }`; `isAbilityRecharged` true once `combat.round >= availableAtRound` | n/a | combat-leaves-2.mjs:452 |
| refill stamp | item flag `pf2e-dungeon-crawl.frequencyRefillAt` (world seconds) | n/a | frequency-refill.mjs:17 |
| clock | `game.time.worldTime` a number | n/a | combat-leaves-2.mjs:1759 |
| troop actor | one combatant per troop (#2530); the item lives on the troop actor | n/a | npc-basic-burst-execute.mjs |

## Review Focus

- Per round: a second use in the same round is not offered; it is offered again in the next round.
- Per day: after one use the counter is 0 and the ability is not offered; it does not refill from the world clock.
- A `PT10M` use stamps a refill 600 s ahead and is available again once the world clock passes it; `PT1M` likewise at 60 s; `PT1H` is unchanged.
- Grem-a-pult (no item frequency) takes the row's `frequency`; a changed pack text disables the row.
- A stale offer (the frequency spent between offer and execution) costs nothing.
- Every shipped row without a frequency is offered exactly as before; every shipped row's `frequency` equals its item's own.

## File Structure

- Create `scripts/burst-frequency.mjs`, `tests/burst-frequency.test.mjs`.
- Modify `scripts/frequency-refill.mjs`, `scripts/npc-basic-burst.mjs`, `scripts/npc-basic-burst-execute.mjs`, `scripts/dungeon-combat.mjs` (the core line), `data/npc-basic-burst-saves.json`, `data/schema/npc-basic-burst-saves.schema.json`, `tools/audit-basic-burst-saves.mjs`, `tests/fixtures/npc-basic-burst-slice.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS; extend `tests/frequency-refill.test.mjs`, `tests/npc-basic-burst*.test.mjs`, `tests/audit-basic-burst-saves.test.mjs`.

---

### Task 1: Live reads

**Files:** none (read-only; the results are a ticket comment and a PR-body note).

- [ ] **Step 1: Read-only live check** (the ops-verifier or a read-only REST query; no writes): (a) on a live Merztorlegon, Gremlin Swarm and Executor Archdragon, each item's `system.frequency` (`value`, `max`, `per`) and whether `value` is a number on an unlinked NPC actor (not only in the pack); (b) that pf2e does not restore a `round` or `PT10M` counter by itself and that rest restores a `day` counter on an NPC the way it does for a player; (c) the `setAbilityRecharge(combat, id, slug, "1")` write for a troop combatant (one per troop, #2530) and the slug `actionItemSlug(item)` gives for an item with a punctuated name; (d) that `item.update(frequencySpendUpdate(...))` writes on an unlinked troop's synthetic actor item.

### Task 2: The refill table and the gate

**Files:** Create `scripts/burst-frequency.mjs`, `tests/burst-frequency.test.mjs`; Modify `scripts/frequency-refill.mjs`, `scripts/npc-basic-burst.mjs`, `data/schema/npc-basic-burst-saves.schema.json`; Test extend `tests/frequency-refill.test.mjs`, `tests/npc-basic-burst.test.mjs`.

**Interfaces:**
- Produces: `perSeconds(per)` returns 60 for `PT1M`, 600 for `PT10M`, 3600 for `PT1H`, null otherwise; `burstFrequencyOf(item, entry)`, `burstAvailable(...)`, `spendBurstFrequency(...)` (above); `frequencyLabelOf({ max, per }): string`; row field `frequency` validated by `rowProblems`.

- [ ] **Step 1: Write the failing tests** (unlinked Merztorlegon, Gremlin Swarm and Executor Archdragon from the real pack items in the live shape, `value` numeric; `core` spies for the recharge store; a world clock): per round, a second use in the same round is unavailable and the next round it is available again, the use counter untouched; per day, one use leaves `value` 0 and the ability is unavailable, the world clock does not refill it; `PT10M` stamps `frequencyRefillAt = now + 600` and is available at `now + 600`, not at `now + 599`; `PT1M` stamps 60; `PT1H` is unchanged and day/round/turn/week return null; `burstFrequencyOf` prefers the item's own frequency, else the row's, else null; a row-only `frequency` with `per: "day"` is rejected by the validator, `{ max: 1, per: "round" }` accepted; an unreadable counter is not gated (and warns); `frequencyLabelOf` gives the three labels.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/burst-frequency.test.mjs tests/frequency-refill.test.mjs tests/npc-basic-burst.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the `perSeconds` table change (a small map, the rest untouched), the leaf (imports `frequency-refill.mjs` and `npc-gated-self.mjs` `usesFlagRecharge`; the recharge store arrives through `core`), the validator branch (`noExtra` allow-list gains `frequency`) and the schema.
- [ ] **Step 4: Run to verify pass:** the same files plus `tests/npc-gated-self*.test.mjs` and `tests/save-reaction-economy*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3653): a basic-burst frequency gate and the 10-minute and 1-minute refills"`.

### Task 3: The executor, the two rows and the live check

**Files:** Modify `scripts/npc-basic-burst-execute.mjs`, `scripts/dungeon-combat.mjs` (the core line), `data/npc-basic-burst-saves.json`, `tools/audit-basic-burst-saves.mjs`, `tests/fixtures/npc-basic-burst-slice.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`; Test `tests/npc-basic-burst-frequency.test.mjs`, `tests/audit-basic-burst-saves.test.mjs`.

- [ ] **Step 1: Write the failing tests** (unlinked Merztorlegon and Fangwood Sentinel Corps from the real pack items; `core` spies): Arrow Volley is offered, used once, and not offered again in the same round, offered the next round; Hail of Thorns likewise; a stale offer (spent between offer and execution) returns `performed: false` and spends nothing; the spend happens once per use, after the burst resolves, never when the burst was a no-op; `frequencyLabel` is "once per round" on the entry; a changed pack text disables each row; every shipped row's `frequency` (when present) equals its item's own; the audit reports no frequency reason for the two texts and names the remaining blockers of the five waiting texts.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-basic-burst-frequency.test.mjs tests/audit-basic-burst-saves.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** `basicBurstEntries` checks `burstAvailable` before placements and sets `frequencyLabel`; `executeBasicBurst` re-checks it, then calls `spendBurstFrequency` once the burst has resolved (`performed: true`); add the missing collaborators to `BASIC_BURST_CORE`; the two rows (each with a `reviewer` line citing the pack text and this plan); the audit; the real items in the slice fixture.
- [ ] **Step 4: Run to verify pass:** the two files, `tests/npc-basic-burst*.test.mjs`, `tests/burst-frequency.test.mjs`, `tests/frequency-refill.test.mjs`, the `dungeon-combat.mjs` source-pin tests (`grep -ln "dungeon-combat.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `burst-frequency.mjs` imported by `npc-basic-burst-execute.mjs`, importing `frequency-refill.mjs` and `npc-gated-self.mjs`; confirm no cycle (the leaf imports nothing from the combat core); extend the #2289 and #3481 prose and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Merztorlegon uses Arrow Volley: it is not offered again that round and is offered the next; a scratch Gremlin Swarm item with the row frequency behaves the same once its row exists; a scratch item with a `PT10M` frequency spends and refills 600 s later.
- [ ] **Step 7: Commit** `git commit -m "feat(#3653): Arrow Volley and Hail of Thorns basic-burst rows with a use frequency"`.

## Gate

- Targeted tests, the `dungeon-combat.mjs` source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`. After merge the dispatcher unblocks the frequency-waiting rows (#3649, #3650, #3651) and the row-adding follow-ups.

## Self-review

- Spec coverage: the gate for round, day and 10-minute frequencies (Tasks 2-3); the row `frequency` for Grem-a-pult (Task 2, row added with #3649); the larger refill table (Task 2); the two rows now (Task 3); the audit (Task 3); the tests per the spec (Tasks 2-3); the frequency-waiting rows of the other tickets named as unblocked.
- Found beyond the spec: a row-only frequency has no use counter, so only `round` (the recharge store) can be enforced and the validator refuses other `per` values for it; `BASIC_BURST_CORE` needs the recharge and frequency helpers (shared with the #3647 and #3649 plans); the gated-self precedent (`dungeon-combat.mjs:13152`) already sets the one-round recharge with the formula "1".
- Left to code reads at implementation: the Task 1 results (the live `value` and rest restore), the two rows' range, DC and damage from the pack items, and which collaborators are already in the core line.
- Types: `burstFrequencyOf`, `burstAvailable`, `spendBurstFrequency`, `frequencyLabelOf`, `perSeconds`, `frequency` are named the same in every task.
