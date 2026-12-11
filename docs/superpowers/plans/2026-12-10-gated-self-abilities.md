# Self Abilities Gated by an Item or the Scene Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI actors use Swig (Dockhand, Dockhand Cultist), Silver Sustenance (Ailuran), Rebuild (Desecrated Guardian), Wallow (Fattened War Pig) and Jury-Rig (Capstan Swabbie), each only when its gate (an inventory item, coins, nearby terrain) holds.

**Architecture:** A reviewed table `data/npc-gated-self-abilities.json` (pinned per item by `descriptionHash`) and a new `scripts/npc-gated-self.mjs` (pure: validation, matching, gate evaluation against injected facts, Wallow's amounts). A new self-ability family `gatedSelfEffect` in `scripts/npc-self-parse.mjs` (the `checkHeal` pattern) is executed by `applyNpcGatedSelfEffect` in `scripts/dungeon-combat.mjs`, which reads the live facts (items, currency, `terrainAt` for the creature's cell and its eight neighbours) and re-checks the gate before spending anything.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-gated-self-abilities-design.md` (#1744)

## Global Constraints

- Entries (spec, verbatim):
  - **Swig:** needs an Alcohol bottle among the actor's items; 2 actions; consumes the bottle; for 1 minute +2 item bonus to melee damage rolls and to saves against fear, and Clumsy 1 (the Cultist variant's own penalty is read from its text). Picking up an unattended bottle is not modeled.
  - **Silver Sustenance:** needs 10 sp in the actor's currency, deducts it, heals 1d6.
  - **Rebuild:** offered only when the creature's own cell or an adjacent cell is in a `rubble` or `stone` Region ("near" = within one square); heals 8d6.
  - **Wallow:** 1 action, once per round, 1d8 temp HP for 1 minute; 2d8 and the flat-check DC reduced by 1 when the creature is in a `water` or `rubble` Region or its room carries the `mud` or `peat` tag (`mud` is #1393's room tag, not a Region kind). The flat check to recover from one persistent acid, fire or mental effect uses the existing persistent-damage recovery handling (the worker confirms it). The Buck rider is not modeled.
  - **Jury-Rig:** applies the compendium `Effect: Jury-Rig` (10 temp HP for 1 minute, then 1 hour of immunity). The ship-section use is not modeled.
- The gate is evaluated when candidates are built (a failing gate is never offered) and again at execution; nothing is consumed or spent when it no longer holds. Consumption (bottle, silver) happens only on success.
- A changed description disables its entry. An unreadable terrain result means the gate fails and the ability is not offered.
- Effects carry their own `gatedSelfEffect` flag and are NOT tagged `agentSelfEffect`, so the combat-end sweep does not remove them early (the #1249 lesson).
- Out of scope: Water Healing (out of combat; the audit records that reason), Unbelievable Connection and Drain Light (#1761; leave the pointer comment), Dunk in Wax, Consume Berries and Absorb the Bloom (#1935), the Buck rider, ship sections, unattended bottles.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/npc-gated-self.mjs`, so Task 5 runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **Table shape:** `{ key, name, descriptionHash, gate: { kind: "item" | "coins" | "terrain" | "none", ... }, consumes?, effect, heldBy }`; Wallow's two tiers are one entry with `amounts: { base: "1d8", enhanced: "2d8" }` and `enhancedWhen: { terrain: ["water","rubble"], roomTags: ["mud","peat"] }`.
- **Coins:** the worker confirms how NPC actors hold currency (a treasure item named like "Silver Pieces", or `system.currency`) against real Ailuran data, records the choice in the PR, and the table reads one place only.
- **Room tag for Wallow:** `mud`/`peat` is read from the creature token's flag `flags.pf2e-dungeon-crawl.terrain` (the value #1393's producer writes into the placement flags). If #1393 is not merged, the room-tag branch is false and Wallow uses its base amounts.
- **Temp HP** are written with `actor.update({ "system.attributes.hp.temp": n })` (as `dungeon-combat.mjs:18051` does) and carried by a timed flagged effect (10 rounds); when the effect ends the module removes the temp HP only if they still equal what it granted.
- **Terrain facts:** one helper `terrainKindsAround(combat, combatant)` returns the union of kinds for the cell and its eight neighbours from `makeTerrainContext`, a `Set`, or `null` when the read throws (gate fails).
- **Overlap with #1743:** both plans add a self-ability family dispatched at the same `family` chain (`dungeon-combat.mjs` near line 21959) and both create flagged non-`agentSelfEffect` effects. They are independent; whichever merges second adds its branch beside the first's.

## Review Focus

- Swig with no bottle, with an empty or differently named drink, and twice in one turn (bottle gone after the first).
- Silver Sustenance with exactly 10 sp, 9 sp, and coins held as a stack of silver pieces with quantity above 10: deducts 10 only.
- Rebuild with rubble two squares away (not offered), diagonally adjacent (offered), and an unreadable terrain read (not offered).
- Wallow in water, in rubble, in a mud-tagged room and on dry ground: right dice; once per round.
- Heals never exceed max HP; Jury-Rig's immunity stops a second use inside the hour (the compendium effect's own immunity item).
- Jury-Rig effect missing from the compendium: nothing spent, a log line, not a throw.
- The gate fails between candidate build and execution (the bottle was just used): not performed, nothing consumed.

---

### Task 1: Table, pure module and audit fixture

**Files:**
- Create: `scripts/npc-gated-self.mjs`, `data/npc-gated-self-abilities.json`, `data/schema/npc-gated-self-abilities.schema.json`, `tests/fixtures/npc-gated-self-slice.json` (the real items), `tests/fixtures/npc-gated-self-audit.json`
- Test: `tests/npc-gated-self.test.mjs`, `tests/npc-gated-self-audit.test.mjs`

**Interfaces:**
- Produces: `validateGatedTable(raw): { entries, problems }`, `loadGatedTable()`, `getGatedTable()`, `setGatedTable(entries)`; `gatedEntryFor(actor, item, table): entry | null`; `evaluateGate(entry, facts): { ok, reason? }` with `facts = { itemNames: string[], coinsSp: number | null, terrainKinds: Set | null, roomTags: string[] }`; `wallowAmounts(entry, facts): { formula, dcReduction }`.

- [x] **Step 1: Write failing tests:** every real item in the slice matches its entry and a one-word change does not; `evaluateGate` for each gate kind pass, fail and unreadable (`terrainKinds: null`); `wallowAmounts` for the four terrain cases; the audit test fails for a slice item with no entry and no recorded exclusion (Water Healing's reason is the recorded one).
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/npc-gated-self.test.mjs tests/npc-gated-self-audit.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.** Build the slice and table from the pf2e packs (the pinned 8.7.2 data; see #1909).
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-gated-self.mjs data tests
git commit -m "feat: reviewed gated self-ability table and gates (Refs #1744)"
```

### Task 2: The family, candidates and the item and coin gates (Swig, Silver Sustenance)

**Files:**
- Modify: `scripts/npc-self-parse.mjs` (family `gatedSelfEffect` via `gatedEntryFor`), `scripts/dungeon-combat.mjs` (`applyNpcGatedSelfEffect` at the family dispatch; the facts reader; consumption helpers)
- Test: `tests/dungeon-combat-gated-self.test.mjs` (new)

**Interfaces:**
- Produces: `applyNpcGatedSelfEffect(combat, combatant, item, descriptor, candidate)`; `readGateFacts(combat, combatant): facts`.

- [x] **Step 1: Write failing tests:** Swig is offered only with the bottle, consumes it (quantity decrement or delete), applies the flagged effect (+2 item bonus to melee damage and fear saves, Clumsy 1; assert the rule elements) and the Cultist variant uses its own penalty; Silver Sustenance deducts 10 sp and heals 1d6 capped at max; a gate that fails at execution consumes nothing and reports not performed.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-gated-self.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: AI actors use Swig and Silver Sustenance (Refs #1744)"
```

### Task 3: Terrain gates (Rebuild, Wallow) and Jury-Rig

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`terrainKindsAround`, Rebuild heal, Wallow temp HP and the persistent-damage flat check, Jury-Rig effect), `scripts/npc-gated-self.mjs`
- Test: `tests/dungeon-combat-gated-terrain.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** Rebuild per the Review Focus terrain cases, heals 8d6; Wallow amounts per terrain and the once-per-round limit, temp HP written and removed at effect end only if unchanged, and the flat check run for one persistent acid, fire or mental effect (use the recovery handling the worker confirms); Jury-Rig applies `Effect: Jury-Rig` once and is refused while its immunity is present; a missing compendium effect is logged, nothing spent.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-gated-terrain.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command plus Task 2's. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: Rebuild, Wallow and Jury-Rig (Refs #1744)"
```

### Task 4: Vocabulary and the audit

**Files:**
- Modify: the model-facing description (`describeNpcSelfAbility` path in `scripts/npc-self-parse.mjs`): each offered entry says what it consumes and which terrain it needs; `tests/fixtures/npc-self-ability-audit.json` (the rows leave `multiStep` and `selfEffectOutsideGrammar`; Water Healing records its out-of-combat reason; regenerate with the audit tool and review the diff)
- Test: `tests/npc-gated-self-vocabulary.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** the description of each entry names its consumption and terrain; the audit shows the five abilities modeled with the others unchanged; a new unreviewed variant fails the audit test.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-gated-self-vocabulary.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: gated self-ability vocabulary and audit rows (Refs #1744)"
```

### Task 5: Architecture docs, full suite, version bump, PR

- [ ] **Step 1:** Run `update-architecture-docs` (new `scripts/npc-gated-self.mjs`, imported by `npc-self-parse.mjs` and `dungeon-combat.mjs`) and commit.
- [ ] **Step 2:** `npx vitest run` Expected: PASS.
- [ ] **Step 3:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 4: PR.** Body says "Refs #1744" (no closing keyword), records the coin-storage and persistent-recovery findings. It needs a live check (a dockhand's Swig with and without a bottle; a Desecrated Guardian beside rubble), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open.
```bash
git add docs module.json
git commit -m "chore: architecture docs and version bump for #1744"
```
