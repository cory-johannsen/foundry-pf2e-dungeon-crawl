# Zogototaru's Thrash Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Zogototaru's Thrash (a 30-foot cone, Reflex DC 29, damage and conditions by degree) is offered to the AI and resolves per the text's four degrees.

**Architecture:** Findings first (checked against `origin/main`): the audit tags this ability `conditionalRider` only because its text has a **Special** label (`splitAbilityBlocks` sets `other`); the real reason it is never offered is that neither save family accepts it. `parseSaveAbility` (`npc-ability-parse.mjs` ~915) returns null on any `@Damage[`, and the breath family (`parseBreathWeaponEffect`, `agent-candidates.mjs` ~804) requires a **basic** save. So a non-basic cone save with damage that differs per degree has no home. This plan adds a small reviewed table (`data/npc-area-degree-abilities.json`) read by a new pure module (`scripts/npc-area-degree.mjs`) and an executor (`scripts/npc-area-degree-execute.mjs`). It reuses, and does not copy, the existing machinery: cone placement `computeConePlacements`, the save roll with reactions, `applyNpcAbilityDegree` for conditions, and `breathDamageRollFormula` for the multi-type damage roll (#2096). The cone offering follows `buildBreathWeaponCandidates` (best placement). Wiring follows the #2379/#2380 reviewed-table pattern.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** none (ticket #2846, split from #1587). Refs #1587.

## Global Constraints

- One entry, pinned by hash. Zogototaru (Sky King's Tomb, level 17), `Thrash`, hash `07c98cd5592cb7`, 1 action, traits earth and fire. Pack text, verbatim: "Zogototaru lashes her body, rattling the ground and splashing magma in a 30-foot cone. Creatures in the area must attempt a DC 29 Reflex save. Critical Success: No effect. Success: The creature takes 4d6 fire damage. Failure: The creature takes 4d6 fire and 4d6 bludgeoning damage, and is Clumsy 1 for 1 round. Critical Failure: The creature takes 6d6 fire and 6d6 bludgeoning damage, and is knocked Prone." (The `@Check` carries the options area-effect, damaging-effect, inflicts clumsy, inflicts prone.)
- The Special paragraph (first Thrash destroys the area F2a pillars; the worm's rear half becomes a bridge; creatures riding Zogototaru take -2 to Reflex saves against it) is **adventure scenery**: a GM note on the card ("Special: see the Thrash text"), not modelled. The ride penalty needs a riding state the module has no model of (owner-review point 1). It is not a reason to refuse the ability.
- Targets: every creature in the cone, enemies and allies alike (an area effect; the existing cone placement counts opponents only to **choose** the placement: allies caught in the cone take the effect too, as the breath family already does; see Task 2's test). The user is not in its own cone.
- Damage is area damage with two damage types where stated; the per-type roll uses `breathDamageRollFormula(damage, formula, type)` (one pf2e `DamageRoll`, so each type keeps its own resistance). The Clumsy 1 lasts "for 1 round" (`durationSeconds` 6 in the degree descriptor, the same unit the other tables use; the worker reuses the existing expiry helper, not a new one).
- Frequency: the text states none; it is offered like any 1-action ability with no recharge (the AI's own per-turn limits apply).
- Runtime change: world reload, no restart. Agents do not bump `module.json` (#2386). "Refs #2846, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability | item `Thrash` on Zogototaru, description HTML | hash `07c98cd5592cb7`; `system.actions.value` 1; `system.actionType.value` `"action"` (Task 1 Step 1 prints them from the live world) |
| save | `@Check[reflex\|dc:29\|options:...]` (no `basic`) | the parsed save is `reflex`, DC 29, `basic` false; `inlineDcBonus(actor, slug)` adds an effect's inline-DC modifier as for breaths (#2270) |
| cone placements | n/a | `computeConePlacements(combat, token, rawOpponents, distanceFeet)` result entries (the breath path's shape; Task 1 Step 1 prints one) |
| targets | n/a | combatants whose tokens fall in the placement; the existing helper that `castBreathWeaponAndApplyDamage` (`dungeon-combat.mjs` ~11567) uses to list them |
| damage roll | n/a | `new DamageRoll("(4d6)[fire],(4d6)[bludgeoning]")` carries two instances (verified live in #2096) |
| conditions | `conditionitems` | `applyConditionWithReactions(combat, target, { slug, value }, { source })` as `applyNpcAbilityDegree` uses |

Type branches: each of the four degrees; the Prone-versus-already-Prone target; a target immune to fire or bludgeoning (the damage helper applies resistance and immunity, not this plan); an ally in the cone.

## Review Focus

- Critical success: no damage, no condition (Task 1).
- Success: 4d6 fire only. Failure: 4d6 fire and 4d6 bludgeoning plus Clumsy 1 for 1 round. Critical failure: 6d6 and 6d6 plus Prone (Task 1).
- The cone hits an ally standing in it, not only enemies (Task 2).
- A changed description drops the entry (Task 1).
- No other ability's offering changes: the breath family still demands a basic save (Task 2).

## Wiring-red and mutation requirement

- **Wiring red:** Task 2's test drives the real vocabulary builder, dispatch and executor with a Zogototaru, two enemies and one ally in a 30-foot cone; it must **fail** while the table, vocabulary branch or executor is absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** swapping the success and failure damage (Task 1, degree test); dropping Prone from the critical failure (Task 1); skipping allies (Task 2, ally test); changing the descriptionHash (Task 1, pin test); making the save basic (Task 1, no-halving test).

---

### Task 1: The table, the matcher and the per-degree outcome (pure)

**Files:**
- Create: `data/npc-area-degree-abilities.json`, `data/schema/npc-area-degree-abilities.schema.json`, `scripts/npc-area-degree.mjs` (`validateAreaDegreeTable`, `loadAreaDegreeTable`, `getAreaDegreeTable`, `setAreaDegreeTable`, `areaDegreeEntryFor(item)`, `areaDegreeOutcome(entry, degree) -> { damage: [{ formula, type }], conditions: [{ slug, value, durationSeconds }] }`)
- Test: `tests/npc-area-degree.test.mjs` (new)

**Interfaces:**
- Produces: the table row shape `{ key: "area-degree|thrash-zogototaru-07c9", name, descriptionHash, shape: { areaType: "cone", distanceFeet: 30 }, save: "reflex", dc: 29, degrees: { criticalSuccess: {}, success: { damage }, failure: { damage, conditions }, criticalFailure: { damage, conditions } }, reviewer, fixture { name, descriptionHash } }`; `areaDegreeOutcome` returns the degree's lists (empty lists for a critical success).

- [ ] **Step 1 (live gate, worker, read-only):** read Zogototaru's Thrash from the world; print the hash, `system.actions.value`, `system.actionType.value`; print one `computeConePlacements` result for a 30-foot cone on a test scene. Record on the ticket.
- [ ] **Step 2: Write the failing tests** (`areaDegreeOutcome` values per degree exactly as in Global Constraints; an unknown degree throws; a changed text drops the entry; a malformed row is dropped with a problem). Run `npx vitest run tests/npc-area-degree.test.mjs`: FAIL.
- [ ] **Step 3: Implement** the validator, loader (the `npc-two-strike.mjs` shape) and outcome function; the data row.
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2846): the area-degree table`.

---

### Task 2: Offer and execute (wiring)

**Files:**
- Create: `scripts/npc-area-degree-execute.mjs` (`executeAreaDegree(ctx, deps)`: rolls the save per target through the injected `rollSave`, builds the damage roll with the injected `rollDamage`, applies it through `applyDamage`, then the degree's conditions through the injected `applyDegree`; one chat card for the whole cone; the Special line as a GM note)
- Modify: `scripts/agent-candidates.mjs` (the vocabulary: an `areaDegree` candidate per ready entry, with the placement list as the breath candidates do), `scripts/dungeon-combat.mjs` (**minimal call-through lines only**, per #2388: one `await loadAreaDegreeTable()` beside the other table loads, one vocabulary line, one dispatch branch `if (candidate.family === "areaDegree") return executeAreaDegree(..., AREA_DEGREE_CORE)`, and a frozen `AREA_DEGREE_CORE` of injected collaborators; all logic stays in the new modules), `scripts/module.mjs` (load the table)
- Test: `tests/npc-area-degree-wiring.test.mjs` (new), `tests/npc-area-degree-execute.test.mjs` (new)

**Interfaces:**
- Consumes: `areaDegreeEntryFor`, `areaDegreeOutcome` (Task 1); `computeConePlacements`, `breathDamageRollFormula`, `rollNpcAbilitySaveDetailed`, `applyNpcAbilityDegree` (injected).
- Produces: `executeAreaDegree(ctx, deps) -> { performed, text, gmNote? }`.

- [ ] **Step 1: Write the failing tests.** Execute (compendium-shaped and live-shaped fixtures, per the live-shape table): each degree applies exactly its damage and conditions; two enemies and one ally in the cone are all rolled; the damage roll carries both instances for fire plus bludgeoning; a target that already has Prone gains nothing new on a critical failure; nothing is spent when no placement catches a creature. Wiring: the real builder offers Thrash for a Zogototaru with a creature in reach of a 30-foot cone and not otherwise; a recharge-free ability is not offered twice in one decision. Run `npx vitest run tests/npc-area-degree-execute.test.mjs tests/npc-area-degree-wiring.test.mjs`: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run to verify they pass**, plus `tests/breath-multi-damage.test.mjs` and the breath candidate tests (`ls tests | grep -i breath`) to prove the breath family is unchanged. PASS.
- [ ] **Step 4: Run each mutation once by hand** and note on the ticket.
- [ ] **Step 5 (live gate, worker, owner-confirmed for any Foundry write):** Zogototaru Thrashes with an ally and two enemies in the cone: all three are rolled; damage and conditions match each result. Record on the ticket.
- [ ] **Step 6: Commit** `feat(#2846): Zogototaru's Thrash`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2846, stays open").

---

### Task 3: Audit rows and architecture

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` and the offered-count floor `MIN_OFFERED_COUNT` in `tests/npc-self-parse-coverage.test.mjs` (the Zogototaru row leaves not-offered), `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS`: note under "Thrash" that Zogototaru's text is #2846; the other Thrash texts stay #1613), `docs/architecture.md` (via `update-architecture-docs`: two new `scripts/` files and their importers)

- [ ] **Step 1: Update the fixture, the floor and the ticket note**; run `npx vitest run tests/npc-self-parse-coverage.test.mjs tests/npc-self-audit.test.mjs`. PASS.
- [ ] **Step 2: Refresh `docs/architecture.md`.**
- [ ] **Step 3: Commit** `feat(#2846): audit rows and architecture`.

---

## Gate

- **Architecture impact:** two new `scripts/` files imported from `agent-candidates.mjs` and `dungeon-combat.mjs`; Task 3 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 2 Step 5.
- **Owner-review points:** (1) the Special paragraph (pillars, bridge, the -2 ride penalty) is a GM note, not modelled; (2) plan changed to follow the #915 convention (dispatcher, 2026-12-14): the offer is made only at the best placement that catches no ally (most foes, no ally; every placement catching an ally = not offered), and the cone resolves against every creature actually inside it at execution (RAW; an ally who walked in after the offer is still rolled). The breath family hits opponents only, so the earlier "as the breath family does" was wrong.
- **Ordering:** shares `agent-candidates.mjs`, `dungeon-combat.mjs` seams and the audit fixture with the other open plans (#2845); run one at a time.


## Changes at execution (#2846)

- **Allies:** per owner-review point 2 above, the offer follows the #915 ally-free placement convention; execution rolls everyone in the cone. Tests: ally-free placement chosen, all placements catch an ally, an ally inside at execution is rolled, each of the four degrees.
- **Files:** `scripts/npc-area-degree.mjs` also holds the offer's family name; `scripts/npc-area-degree-execute.mjs` holds the offer (`areaDegreeEntries`) and executor. No `agent-candidates.mjs` or `module.mjs` edit was needed: the offer is built in the `computeNpcSelfEntries` branch like the other reviewed tables, and the table loads from there and from the dispatch branch.
- **Hash:** the live item hashes to `07c98cd5592cb7` (read-only live check), matching `~/pf2e-data`. The committed audit slice `tests/fixtures/npc-self-ability-slice.json` carried an older text shape of Thrash (no `options:` on the check/damage, split `@Damage`, id-linked conditions) that hashes to `1b88e6aa410229`; that one row was replaced with the live text so the audit sees the same item the table pins.
- **Audit:** `tools/npc-self-audit.mjs` takes the area-degree table as a new last argument; Zogototaru's Thrash moves from `conditionalRider` to `handledElsewhere` (handler `areaDegree`); the other Thrash texts stay with #1613.
