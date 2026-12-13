# Giant Ant Army: Mandible Frenzy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Giant Ant Army can use Mandible Frenzy at 1, 2 or 3 actions: every enemy in a 5-foot emanation makes a basic Reflex save (DC 22, area effect) and takes 1d8, 2d8+6 or 2d8+11 slashing by degree; the 1- and 2-action uses record which creatures failed the save for #2229's Grasping Mandibles.

**Architecture:** A small reviewed table `data/npc-cost-scaled-area-saves.json` with its loader/validator module `scripts/npc-cost-scaled-area-save.mjs` (the `npc-swallow.mjs` pattern: `validate...Table`, `load...Table`, `get...Table`, `set...Table`, `...EntryFor`), three vocabulary candidates per entry (one per action count), an executor in `scripts/dungeon-combat.mjs` that reuses `creaturesInEmanation`, `rollSharedDamageAndSaves`-style shared damage with per-victim basic saves (`rollSaveWithReactions`, `applyBasicSaveDamage`) and the item's own frequency counter as `executeAreaMove` reads it, and the shared failures record `scripts/mandible-frenzy-record.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-mandible-frenzy-design.md`; pairs with #2229 (`docs/superpowers/plans/2026-12-13-giant-ant-army-grapple.md`).

## Global Constraints

- Source `packs/battlecry-bestiary/giant-ant-army.json`: Mandible Frenzy is an `action` item, `actionType` action, `actions.value` 1 (the 1 to 3 range is the text's own, in `frequency`/the description; the worker reads it live in Task 2 Step 1), frequency once per round, description hash `112dcb2de30053`. Text: "The army makes a savage bite attack against each enemy in a @Template[type:emanation|distance:5] (@Check[reflex|dc:22|basic|options:area-effect] save). ... 1 @Damage[1d8[slashing]...] damage plus Grasping Mandibles 2 @Damage[(2d8+6)[slashing]...] damage plus Grasping Mandibles 3 @Damage[(2d8+11)[slashing]...] damage". A changed text disables the entry.
- The table entry: `{ name: "Mandible Frenzy", descriptionHash: "112dcb2de30053", emanationFeet: 5, save: "reflex", dc: 22, costs: [{ actions: 1, formula: "1d8", type: "slashing", recordsFailures: true }, { actions: 2, formula: "2d8+6", type: "slashing", recordsFailures: true }, { actions: 3, formula: "2d8+11", type: "slashing", recordsFailures: false }], heldBy: ["Giant Ant Army"] }`. The validator rejects a cost list without 1, 2 and 3, a formula not matching `/^\d+d\d+(\+\d+)?$/`, a non-positive DC or emanation, and an unknown save.
- Candidates: three per offering, one per `costs[]` row, `kind` `"npcAbility"`-shaped like the module's other reviewed abilities (the worker mirrors the Swallow Whole vocabulary entry), cost `actions`, none offered when `actionsRemaining` is below its cost; the model picks one; only one can be used per round: when the item's `system.frequency.value` is not above 0 nothing is offered and the executor, if reached, refuses with the card "already used this round; available again at the start of <army>'s next turn" (the `executeAreaMove` wording).
- Execution: refuse (action unspent) when the entry no longer matches (drift), the frequency is spent, or no enemy is in the emanation (`creaturesInEmanation`-style, measured edge to edge in squares, `chebyshevSquares` is footprint-aware so the Gargantuan token's edge is the origin, with line of effect; **enemies only**: `combatantOpponents(combat, army)`, so allies and neutrals are unaffected); then spend the use (`spendUse`), post the item card, roll the damage once (`DamageRoll`, shared for all victims), and for each enemy independently (one failure never stops the others) roll the basic Reflex save through `rollSaveWithReactions(combat, army, victim, "reflex", 22)` and apply by degree through `applyBasicSaveDamage` (critical success none, success half, failure full, critical failure double).
- Failures record: on the 1- and 2-action candidates, `recordMandibleFrenzyFailures(combat, army.id, failedIds)` with the ids of victims whose save was failure or critical failure; the 3-action candidate records an empty list. The record is read through `mandibleFrenzyFailures(combat, army.id)`, valid only the same round and turn (a stale record reads empty), and cleared at the end of the army's turn (the turn-end hook beside `runProximityTurnReactions`'s end-of-turn handling, or the same clear `applyCandidateToTurnState` uses for turn state). The module is shared with #2229: `scripts/mandible-frenzy-record.mjs` exports `recordMandibleFrenzyFailures(combat, combatantId, targetIds)`, `mandibleFrenzyFailures(combat, combatantId) => string[]`, `clearMandibleFrenzyFailures(combat, combatantId)`, stored as the combat flag `pf2e-dungeon-crawl.mandibleFrenzy` `{ [combatantId]: { round, turn, failedIds } }`. **If #2229's plan has already created it, import it unchanged; otherwise this plan creates it and #2229 imports it.**
- Display: the card names the action count, each creature hit with its save degree and damage, and which failed the save.
- Left out: troop segment loss from damage and the other troop rules.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2230, stays open"; the ticket goes to `verification` after merge. The dispatcher should serialize this before #2229.

## Live shape of the fields read

Compendium checked in `~/pf2e-data/packs/pf2e/battlecry-bestiary/giant-ant-army.json`; live shapes from the module's readers. Task 2 Step 1 is the worker's read-only live confirmation.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the item | `type: "action"`, `actionType.value: "action"`, `actions.value: 1`, `frequency { max: 1, per: "round" }` | prepared action item; `system.frequency.value` a derived Number (uses left), `max` a Number; refreshed by PF2e at the creature's turn start |
| the emanation origin | n/a | the army's TokenDocument, `x`, `y`, `width`, `height` in grid units (Gargantuan 4x4); `chebyshevSquares` measures footprint to footprint |
| enemies | n/a | `combatantOpponents(combat, army)` combatants with `actor`, `token`, `isDefeated` |
| the save | `@Check[reflex|dc:22|basic|options:area-effect]` | `victim.actor.saves.reflex` Statistic; `rollSaveWithReactions` resolves to an outcome string or null |
| the record | n/a | combat flag object keyed by combatant id with `{ round, turn, failedIds: string[] }` |
| turn state | n/a | `getAgentTurnState(combat, id)` and `recordLastAction(...)`'s `lastAction.type`/`index` (#2229 reads "last action was a Mandible Frenzy" from it) |

Type branches: 1, 2 and 3 actions; the frequency counter spent vs available vs missing; enemies, allies, defeated and out-of-emanation creatures; the four save degrees; a failing save roll (null). Each is in the tests, with the live-shaped (derived `frequency.value`, TokenDocument) fixtures beside the compendium shape.

## Review Focus

- A second use in the same round is not offered and the card says when it returns (Task 2).
- Allies and creatures outside the emanation are untouched; a creature just outside the edge of the Gargantuan footprint is not hit, one adjacent to the edge is (Task 2).
- Basic-save damage is none, half, full and double for the four degrees (Task 2).
- The 3-action use records no failures; the 1- and 2-action uses record exactly the failure and critical-failure creatures (Tasks 1 and 2).
- A stale failures record (another turn or round) reads empty (Task 1).

## Planner findings

- **`creaturesInEmanation(combat, combatant, params)` already measures edge to edge** (footprint-aware, line of effect), so the spec's "measured from the token's edge" is the existing behaviour; but it also returns allies, so the executor filters to opponents.
- **The pack item's own cost is 1**; the "1 to 3" is in the description, so the three candidates come from the table's `costs`, not from `system.actions.value` (the spec's reading). The worker reads the live item's `actions.value` and `frequency` in Task 2 Step 1 to confirm.
- **No existing table takes cost-scaled damage**; `npc-swallow.mjs` is the loader pattern, so the new table follows it (schema file `data/schema/npc-cost-scaled-area-saves.schema.json` added beside the others).
- **Shared record with #2229:** see Global Constraints; the dispatcher serializes #2230 before #2229.

---

### Task 1: The failures record and the table

**Files:**
- Create: `scripts/mandible-frenzy-record.mjs` (unless #2229 already created it), `scripts/npc-cost-scaled-area-save.mjs`, `data/npc-cost-scaled-area-saves.json`, `data/schema/npc-cost-scaled-area-saves.schema.json`
- Test: `tests/mandible-frenzy-record.test.mjs`, `tests/npc-cost-scaled-area-save.test.mjs` (new)

**Interfaces:**
- Produces: the record functions above; `validateCostScaledTable(raw) => { entries, problems }`, `loadCostScaledTable()`, `getCostScaledTable()`, `setCostScaledTable(entries)`, `costScaledEntryFor(actor, table) => { entry, item } | null` (name, hash and `heldBy` match, as `swallowEntryFor`).

- [ ] **Step 1: Write the failing tests:** the record round-trips, reads empty on another turn, round or combatant, ignores malformed flag data, and clears; the shipped table validates with the entry above and is rejected when `costs` lacks an action count, a formula is malformed, the DC is not positive or the save is unknown; `costScaledEntryFor` matches the army by name, hash and `heldBy` and returns null on a drifted hash; the schema file validates the shipped table (Ajv, as `tests/dungeon-setpieces-schema.test.mjs` does).
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/mandible-frenzy-record.test.mjs tests/npc-cost-scaled-area-save.test.mjs` FAIL.
- [ ] **Step 3: Implement** (mirroring `scripts/npc-swallow.mjs`).
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2230): Mandible Frenzy table and the failures record`.

---

### Task 2: The three candidates and the executor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (vocabulary entries, `executeMandibleFrenzy`, the executor dispatch, the end-of-turn clear), `scripts/agent-candidates.mjs` (candidate kind and summary), `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-mandible-frenzy.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `mandibleFrenzyCandidates(combat, combatant, actionsRemaining) => candidate[]` (one per affordable `costs[]` row, empty when the frequency is spent, the entry drifted or no enemy is in the emanation); `executeMandibleFrenzy(combat, combatant, candidate) => Promise<{ performed, attacks: 0, results, gmNote }>`.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print the Giant Ant Army's Mandible Frenzy item `system.actions.value`, `system.frequency` (value, max, per), its description hash, and the army token's `width`/`height`; confirm `creaturesInEmanation` includes a creature adjacent to the Gargantuan edge. Record on the ticket.
- [ ] **Step 2: Write the failing tests:** three candidates at 3 actions remaining (1d8, 2d8+6, 2d8+11), two at 2, one at 1; none with the frequency spent (and the executor's refusal card names the next-turn return), with no enemy in the emanation, or on a drifted text; allies, neutrals, defeated creatures and creatures outside the emanation are not saved or damaged; the damage is rolled once and applied by degree (none, half, full, double) through the basic-save path; each enemy is independent (one failing save roll becomes a "resolve by hand" line); the 1- and 2-action uses record the failure and critical-failure ids, the 3-action use records an empty list; the record clears at the end of the army's turn; the item card posts first and `spendUse` is called once; the Gargantuan footprint's adjacent creature is hit and one square beyond is not. Fixtures carry the live shapes above and the compendium shape.
- [ ] **Step 3: Run to verify they fail.** FAIL.
- [ ] **Step 4: Implement,** then run `update-architecture-docs` (new files `mandible-frenzy-record.mjs`, `npc-cost-scaled-area-save.mjs` and their import edges go into `docs/architecture.md` in the same PR).
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/mandible-frenzy-record.test.mjs tests/npc-cost-scaled-area-save.test.mjs tests/dungeon-combat-mandible-frenzy.test.mjs` plus the Swallow Whole and area-move tests (name the real files); PASS; one full suite on the branch before the PR.
- [ ] **Step 6: Commit** `feat(#2230): Mandible Frenzy (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2230, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** two new modules and their import edges; Task 2 updates `docs/architecture.md` through `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the Giant Ant Army uses Mandible Frenzy at 1, 2 and 3 actions in separate rounds; enemies in the emanation save at DC 22 and take the slashing damage by degree, allies take nothing; a second use the same round is not offered; after a 1- or 2-action use the failed creatures show in #2229's Grasping Mandibles.
- **Owner-review points:** (1) the emanation is measured from the Gargantuan token's edge; (2) the failed-creature record is the only state shared with #2229, and the two plans share one record module.
