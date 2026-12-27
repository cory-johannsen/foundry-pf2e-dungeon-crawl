# Swarming Bites for the Other Swarms Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The 37 remaining swarms whose Swarming Bites is an area bite get reviewed rows (plus 9 new affliction entries), so a placed swarm's bite is offered and resolved, with a ratchet fixture over all 40 pack creatures that carry the item.

**Architecture:** `scripts/swarming-bites.mjs` (#2799: validator `entryProblems` ~51, loader, `swarmingBitesEntryFor`, `enemiesInOwnSpace` ~159, `executeSwarmingBites` ~251, deps injected by `dungeon-combat.mjs:8355 swarmingBitesDeps`) and `data/npc-swarming-bites.json` (schema `data/schema/npc-swarming-bites.schema.json`) grow optional row fields; rows with none stay exactly as the Mandragora Swarm and Flea Swarm rows are today. New affliction entries go in `data/npc-afflictions.json`. A ratchet `tests/fixtures/swarming-bites-review.json` plus test.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, JSON data, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-swarming-bites-other-swarms-design.md` (Refs #2993, #2799, #2370, #2367).

**Depends on:** nothing unmerged (#2799 is built). Shares `data/npc-afflictions.json` with other affliction tickets: rebase.

## Global Constraints

- **Pack truth (8.7.2):** 40 creatures carry a Swarming Bites item; Mandragora Swarm and Flea Swarm are done; King of Biting Ants is not an area bite (no cost; a Clumsy rider on its persistent damage): fixture outcome `not an area bite`; that leaves **37 rows**. The implementer re-reads every text from the pack and computes every `descriptionHash` (14 hex) with a throwaway script, never typed; `tests/swarming-bites-table.test.mjs` already reads the packs for the numbers.
- **New optional row fields (validator, schema, executor):** `damage` may be a LIST of `{ formula, type, persistent? }` (the single `{ formula, type }` form stays valid); `audience`: `"enemies"` (default) or `"all"` ("each creature": allies in the space are hit too); per-degree results `degrees: { failure: { conditions, persistent }, criticalFailure: { ... } }` (conditions as `{ slug, value, durationSeconds? }`, persistent as `{ formula, type }`); `tempHpFromDamage` (boolean: temporary HP to the swarm equal to the damage dealt); `untilHealed` on a condition (#2367: `applyUntilHealed`); `gmNote` (whispered once per cast with the unmodelled rider). Persistent damage goes through the module's existing persistent-damage writer with the right basic-save multiplier; `gmNote` follows the #3924 row convention.
- **The 37 by shape (spec table):** plain damage, enemies only: Cockroach, Hoarding Bat, Locust, Ravenous Locust, Vibrant Pup (5). "Each creature" (`audience: all`): Monkey, Tern Flock, Sportlebore (3). Extra damage inside the basic save: Krooth Hatchlings (+1d4 bleed), Sarcovalt (4d6 piercing + 2d4 persistent bleed), Gibtas Spawn (2d8 piercing + 1d6 acid, plus 1d4 persistent acid on a failure) (3). Condition on a failed save: Ice, Bore, Lava, Necral and Mage-Eater Worms (Sickened 1, no stated duration so none), Silverfish (Sickened 1, Fortitude), Bhanyada (Slowed 1 for 1 round), Bejeweled Rat (Clumsy 1 for 1 round) (8). Critical-failure results: Abyssal Bunny (Clumsy 1 on a critical failure), Vicious Abyssal Bunny (Clumsy 1 for 1 round on a failure plus 1d6 persistent bleed on a critical failure) (2). Persistent on a failure: Riptide Octopus (1d4 piercing plus 1d4 persistent piercing on a failure) (1). Afflictions (10 creatures, 9 NEW entries in `npc-afflictions.json`): Spider and Weak Spider (spider swarm venom), Centipede (centipede swarm venom), Rat (putrid plague), Partially Decomposed Rat (zombie plague), Skeletal Rat (ravenous sickness), Fen Mosquito (pyrexic malaria, plus 1d4 bleed on a failure), Bone Skipper (marrow rot), Tick (tick fever), Karumzek (karumzek venom); the stage texts are the real items on those NPCs. Army Ant family: Army Ant, Vicious Army Ant, Apocalypse Ant (Clumsy 1 for 1 round, 1 minute on an Apocalypse critical failure; "flat DC 5 on concentrate or manipulate or the action is lost" as a `gmNote`) (3). Young Bloodseeker: 1d8 piercing + 1 bleed, `tempHpFromDamage`, Drained 1 `untilHealed` (1). Skin Beetle: 5d6 piercing; a failure also takes 1d4 persistent bleed and is Clumsy 1 while bleeding (`gmNote` for the bleed-linked end) (1). Count: 5+3+3+8+2+1+10+3+1+1 = 37.
- **GM-note rows (flagged for the owner):** Army Ant's lost-action rider, Mage-Eater's counteract check against one spell, Tick's "Cling", Skin Beetle's bleed-linked Clumsy: each applies the modelled part and whispers the rest; if a half-working swarm should not be offered, those rows move to never offered. Skin Beetle's "1d4 bleed" is read as persistent (specifier's reading).
- **Ratchet (`tests/fixtures/swarming-bites-review.json`):** all 40 creatures as `done` (the two existing), `row` or `not an area bite` with the hash; the test fails on a new pack swarm not listed and on a hash that no longer matches the pack (reads `~/pf2e-data` tag `pf2e-8.7.2`).
- **Unchanged:** the Mandragora Swarm and Flea Swarm rows and behaviour; the follow-up Blood Drain. Swarms are excluded from generated encounters, so this matters only when a GM places one. `dungeon-combat.mjs` only if a new dep must be added to `swarmingBitesDeps` (one line). Agents never bump `module.json`. Deployment impact: world reload (data and module code).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| swarm item | an action item with `system.description.value` hashed by `descriptionHash`; the carrier's actor name is in `heldBy` | swarming-bites.mjs header |
| row | `{ key: "swarming-bites|<slug>", name, descriptionHash, cost, heldBy, damage, save: { type, dc }, exposure: { affliction, on }, followUp?, limitations, reviewer, fixture }` plus the new optional fields | swarming-bites.mjs:51 |
| affliction entry | `{ name, slug, traits, level, save: { type, dc }, maxDuration, stages: [{ conditions, damage, duration, text }] }` | data/npc-afflictions.json |
| in the swarm's space | an enemy whose token shares any of the swarm token's squares (`enemiesInOwnSpace`) | swarming-bites.mjs:159 |
| damage outcomes | `damagedIds` of creatures that really lost HP (not critical success, damage above 0) feed Suck Blood / Blood Drain | swarming-bites.mjs header |

## Review Focus

- An "each creature" row hits an ally in the space, an "enemies" row does not; a swarm never bites itself.
- Persistent damage is applied as persistent with the right multiplier (basic save: critical failure doubles); a degree with no result applies none.
- An exposure is recorded for each new affliction at the right DC; the Bloodseeker's temporary HP equals the damage dealt and its Drained ends on healing.
- Mandragora and Flea are unchanged; a changed pack text drops only its own row; the ratchet fails on a missing creature.
- A row with an unmodelled rider whispers its `gmNote` once per cast.

## File Structure

- Modify `scripts/swarming-bites.mjs`, `data/schema/npc-swarming-bites.schema.json`, `data/npc-swarming-bites.json`, `data/npc-afflictions.json`, `tests/swarming-bites*.test.mjs`, `tests/swarming-bites-table.test.mjs`, `tests/afflictions-swarm-venoms.test.mjs`, `docs/architecture.md` only if imports change.
- Create `tests/fixtures/swarming-bites-review.json`, `tests/swarming-bites-review.test.mjs`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Re-read all 40 swarm items in the 8.7.2 pack and reconcile the shape table (the 37 and the nine affliction creature texts); confirm the row validator and `executeSwarmingBites` can carry per-degree results, persistent damage and `audience: all` and name each addition; find where each affliction's save DC and onset are stored (`npc-afflictions.json` `save`, `stages[].duration`, `afflictions.mjs` `applyExposure`) and which writer applies persistent damage and temp HP from the executor (`swarmingBitesDeps`, `dungeon-combat.mjs:8355`; `applyUntilHealed` of `until-healed.mjs`).

### Task 2: Schema and executor

**Files:** Modify `scripts/swarming-bites.mjs`, the schema, and their tests.

**Interfaces:**
- Produces: validated optional fields `damage[]`, `audience`, `degrees`, `tempHpFromDamage`, `untilHealed`, `gmNote`; executor behaviour for each.

- [ ] **Step 1: Write the failing tests** (a live swarm NPC and unlinked enemy and ally tokens in its space, through `executeSwarmingBites`): list damage rolled once and applied per entry; `audience: all` hits an ally and `enemies` does not; a per-degree failure and critical-failure result applies its conditions and persistent damage with the right multiplier; `tempHpFromDamage` gives the swarm temp HP equal to the damage dealt; `untilHealed` Drained 1 ends on healing; `gmNote` whispers once per cast; the validator rejects bad shapes; Mandragora and Flea rows produce byte-identical results.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/swarming-bites.test.mjs tests/swarming-bites-table.test.mjs tests/swarming-bites-wiring.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the validator and schema additions, the executor changes and any new dep in `swarmingBitesDeps` (one line in `dungeon-combat.mjs` only if unavoidable).
- [ ] **Step 4: Run to verify pass:** the same files plus the source-pin tests that read `dungeon-combat.mjs`. Expected: PASS.

### Task 3: The rows and the affliction entries

**Files:** Modify `data/npc-swarming-bites.json`, `data/npc-afflictions.json`, the table tests.

- [ ] **Step 1: Write the failing tests:** `swarming-bites-table.test.mjs` expects 39 rows (37 + 2), each pinned to its pack item, with the pack's own numbers; `afflictions-swarm-venoms.test.mjs` expects the nine new entries with stage texts equal to the real NPC items; an exposure is recorded for one example of each affliction.
- [ ] **Step 2: Run to verify failure** (same command pattern). Expected: FAIL.
- [ ] **Step 3: Implement** the 37 rows in the order of the shape table (batches of the shapes, one commit each) and the nine entries, hashes by throwaway script.
- [ ] **Step 4: Run to verify pass:** the table, affliction and swarm tests, the module-load test, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.

### Task 4: The ratchet and the live check

**Files:** Create the fixture and its test.

- [ ] **Step 1: Write the failing test:** the fixture lists all 40 creatures with an outcome and, for rows, the hash; fails on a new unlisted pack swarm and on a stale hash.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/swarming-bites-review.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the fixture; Step 4: run to verify pass (the same file). Expected: PASS.
- [ ] **Step 5: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Rat swarm and a Monkey swarm over a scratch enemy and ally: the Rat bite damages the enemy and exposes it to putrid plague on a failure; the Monkey bite also hits the ally; a Young Bloodseeker gains temp HP and Drained.
- [ ] **Step 6: Commit** `git commit -m "feat(#2993): Swarming Bites rows for the other swarms"`.

## Gate

- Targeted tests, the module-load test, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented only if imports change.
- Live check (Task 4 Step 5); the ticket goes to `verification`.

## Self-review

- Spec coverage: the schema additions and executor (Task 2); the 37 rows by shape and the nine afflictions (Task 3); the ratchet over 40 (Task 4); GM notes; Task 1's validator and affliction-storage reads; the spec's seven tests (Tasks 2-4).
- Found beyond the spec: the shape table's counts sum to 37 (5+3+3+8+2+1+10+3+1+1), and the row validator today forbids a list `damage` and any extra field, so every addition is a validator, JSON-schema and executor change together; the affliction entries are shared data with other tickets.
- Left to code reads at implementation: Task 1's writers for persistent damage and temp HP, and the affliction storage.
- Types: the six field names, `executeSwarmingBites` and `swarmingBitesDeps` are named the same in every task.
