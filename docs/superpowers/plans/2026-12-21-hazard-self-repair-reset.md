# Hazard Capability I: Self-Repair, Deactivate and Reset (Aethusa's Prison) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM-placed Aethusa's Prison runs its routine: Self-Repair heals 30 HP and, at maximum HP, deactivates and resets; below maximum it uses Chromatic Eruption (10d6 of a random acid, cold, electricity or fire type); its Lockdown Protocol and Energy Immunity reactions run when it takes damage.

**Architecture:** A `heal` routine step and a new leaf `scripts/hazard-reset.mjs` (reset, the immunity effects); the Chromatic Eruption as a `save` step with a rolled damage type (capability B); a new `takesDamage` hazard-reaction trigger kind fed from the applyDamage seam; three reviewed rows and the audit updates.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-hazard-self-repair-reset-design.md` (Refs #3452, #3251, #3061, #3385).

**Depends on:** nothing blocking. The eruption wants #3385's `areaDamageOptionsFor`; until #3385's code merges, pass the literal `["area-damage"]` (the same option, same slot) and swap to the helper when it exists (#3385's scan guard will demand it). #3447-#3451 also add step kinds to `hazard-turn.mjs`; whichever merges later rebases.

## Global Constraints

- **Aethusa's Prison** (Revenge of the Runelords bestiary, level 16, 106 HP, hardness 25; not in `pf2e.hazards`, so the module never spawns it; a GM-placed one joins the combat, #3061). Routine (2 actions): first Self-Repair; if the hazard has less than its maximum HP, then Chromatic Eruption.
- **Self-Repair:** regains **30 HP** (capped at maximum, hardness ignored); at maximum HP afterwards the hazard **deactivates and immediately resets**, and the routine's second step is skipped. Read every number below from the pack text, never from memory.
- **Chromatic Eruption:** requires less than maximum HP; 20-foot emanation, **10d6**, `area-damage`, Reflex **DC 37** basic, type from **1d4: 1 acid, 2 cold, 3 electricity, 4 fire**; the module rolls the 1d4 and shows it on the card.
- **Lockdown Protocol (reaction):** trigger, the prison takes any damage; it uses Chromatic Eruption as part of the reaction, gains immunity to the triggering damage type until reset, then rolls initiative. **Energy Immunity (reaction):** trigger, it takes acid, cold, electricity or fire damage; it takes the damage, then gains immunity to that type until reset.
- Reset: the hazard leaves the combat (`leaveHazard`, `hazard-turn.mjs:54`), deletes its module immunity effects and keeps its maximum HP; it stays ready to trigger again from its reactions.
- The row is keyed by actor name and `descriptionHash`, so a GM-placed hazard matches. Hazard code stays out of `dungeon-combat.mjs` (#2388). Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| hazard actor | `type: "hazard"`, `isComplex`, `system.attributes.hp.value/max` (106), routine HTML; actions Self-Repair, Chromatic Eruption, Lockdown Protocol, Energy Immunity | `revenge-of-the-runelords-bestiary/book-2-crypt-of-runes/aethusas-prison.json` (read at planning; `tests/fixtures/npc-self-ability-slice.json:631` already carries Self-Repair) | the pack |
| heal | `actor.applyDamage(healApplyArgs({ amount, token }))` (`heal-args.mjs:24`); a negative `damage` heals | n/a | heal-args.mjs |
| immunity | an `effect` item on the hazard with rule `{ key: "Immunity", type: ["fire"] }` (the shape `blood-engorged.mjs:36` uses for its Immunity rule); module-owned flag marks it for the reset | n/a | blood-engorged.mjs |
| damage taken | the applyDamage wrapper (`reaction-intercept.mjs:702` `interceptDamage`, installed by `installApplyDamageWrapper`) sees `args.damage` (a DamageRoll with its `instances` types) before pf2e applies it; a flag-write update diff would be a ForcedDeletion object, never read | n/a | #963/#1052; reference_v14_unsetflag |

## Review Focus

- Self-Repair adds 30 and caps at maximum; at maximum the hazard resets and the eruption is skipped; below maximum the eruption runs.
- The 1d4 maps 1 to 4 onto acid, cold, electricity, fire and the card shows the roll and type.
- Fire damage adds a fire immunity effect and the next fire damage is ignored; a non-energy type (physical) adds none.
- The reset deletes every module immunity effect and the hazard leaves the combat; an unrelated effect survives.
- Lockdown Protocol runs the eruption as part of the reaction, once per damaging event, and a damage event from the hazard's own eruption does not re-trigger it (no loop).
- A changed text disables each row; a hazard already at maximum HP does not use the eruption.

## File Structure

- Create `scripts/hazard-reset.mjs`, `tests/hazard-reset.test.mjs`, `tests/hazard-turn-heal.test.mjs`, `tests/hazard-takes-damage.test.mjs`.
- Modify `scripts/hazard-turn.mjs` (`heal` step), `scripts/hazard-routine-save.mjs` (`typeRoll`), `scripts/hazard-reactions.mjs` (kind), `scripts/hazard-reaction-runtime.mjs`, `scripts/reaction-intercept.mjs` (one forwarding call), `data/hazard-routines.json`, `data/hazard-reactions.json`, `tests/fixtures/hazard-routine-audit.json`, `tests/fixtures/npc-self-ability-audit.json`, `docs/architecture.md`, GROUPS.

---

### Task 1: The reset leaf and the `heal` step

**Files:** Create `scripts/hazard-reset.mjs`, `tests/hazard-reset.test.mjs`; Modify `scripts/hazard-turn.mjs`; Test `tests/hazard-turn-heal.test.mjs`.

**Interfaces:**
- Produces (hazard-reset.mjs): `HAZARD_IMMUNITY_FLAG = "hazardImmunity"`; `immunityEffectSource(damageType): object`; `addHazardImmunity(actor, damageType): Promise<boolean>` (false when one exists); `hasHazardImmunity(actor, damageType): boolean`; `resetHazard(combat, hazardToken): Promise<{ left: boolean, cleared: number }>` (deletes the module immunity effects, then `leaveHazard`; never throws).
- Produces (hazard-turn.mjs): step `{ action: "heal", amount, thenResetAtMax?: boolean }` accepted by `validateRoutineTable` (`amount` a positive integer); `runRoutine` heals the hazard capped at max, and with `thenResetAtMax` at max calls `resetHazard` and **stops the routine** (the rest of the steps are skipped); a step may carry `requiresBelowMax: true` (the eruption).

- [ ] **Step 1: Write the failing tests** (live-shaped hazard actor `type: "hazard"`, `isComplex`, HP 106 with `system.attributes.hp.value/max`, a `createEmbeddedDocuments`/`deleteEmbeddedDocuments` pair and an items Collection-like): Self-Repair at 90/106 heals to 106 and resets; at 50/106 heals to 80 and the next step runs; a step with `requiresBelowMax` is skipped at max; `addHazardImmunity` adds one effect with an Immunity rule for the type and a second call adds none; `resetHazard` deletes only flagged effects and the combatant; the validator rejects `amount: 0` and an unknown field.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-reset.test.mjs tests/hazard-turn-heal.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf and the step. Heal with `healApplyArgs` on the hazard (read how the module heals an actor elsewhere, `grep -n "healApplyArgs" scripts/*.mjs`, and mirror it); hardness is not applied to a heal.
- [ ] **Step 4: Run to verify pass:** the same files plus the existing hazard-turn tests. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3452): the hazard heal step and reset"`.

### Task 2: The eruption, the `takesDamage` trigger and the rows

**Files:** Modify `scripts/hazard-routine-save.mjs`, `scripts/hazard-reactions.mjs:15`, `scripts/hazard-reaction-runtime.mjs`, `scripts/reaction-intercept.mjs`, `data/hazard-routines.json`, `data/hazard-reactions.json`, the two audit fixtures; Test `tests/hazard-takes-damage.test.mjs`.

**Interfaces:**
- Produces: save-step field `typeRoll: { formula: "1d4", map: ["acid","cold","electricity","fire"] }` (validated: four distinct damage types, the formula a single die) with the 20-foot emanation target (`targets: "hazardEmanation"`, `feet: 20`; add to `ROUTINE_TARGETS`) and `rollOptions: ["area-damage"]` passed to `applyBasicSaveDamage` (swap to `areaDamageOptionsFor` once #3385's code has merged); trigger kind `"takesDamage"`; resolve kinds `"lockdown"` and `"energyImmunity"`; `onHazardDamaged(actor, { types, amount }, deps)` in the reaction runtime, forwarded by one call from `interceptDamage` (`reaction-intercept.mjs:702`) for `actor.type === "hazard"` only.

- [ ] **Step 1: Write the failing tests** (live-shaped as Task 1; a stubbed rollDamage and `rollDirection`-style `rollType` dep): the eruption rolls the 1d4 and the card names the type (1 acid, 2 cold, 3 electricity, 4 fire) and passes `rollOptions` `["area-damage"]` to the applier; it hits creatures within 20 ft of the hazard's token only; it is skipped at max HP; fire damage to the hazard adds a fire immunity effect and a second fire hit is ignored (the `Immunity` rule reaches pf2e's IWR), physical damage adds none; Lockdown Protocol runs the eruption once, adds immunity to the triggering type and rolls initiative (`joinHazard`), and the hazard's own eruption damage does not re-trigger it; the reset clears the immunities; a changed text matches no row for the routine or either reaction.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/hazard-takes-damage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the pieces above. The rows go in the data files with hashes computed from the pack text (never typed from memory): routine = `heal` 30 `thenResetAtMax`, then the eruption `save` (Reflex DC 37 basic, `10d6`, `typeRoll`, `requiresBelowMax`); reactions `lockdown-protocol` and `energy-immunity`. The reviewer notes name that the reaction budget is the hazard's. The `takesDamage` hook must read the damage types from the `applyDamage` args (the live `DamageRoll` `instances`), never from an update diff.
- [ ] **Step 4: Audit.** The hazard-routine audit gains or flips the Aethusa's Prison row to `entered` (it is outside the hazards pack, so add it in the fixture's shape if absent, noting #3061); in `npc-self-ability-audit.json` update the two `neverOffered` reasons (lines near 1879 and 2588) to point at the hazard routine.
- [ ] **Step 5: Run to verify pass:** the new test, the existing hazard-reaction, hazard-routine-save, hazard-turn and `reaction-intercept*` tests, the `dungeon-combat.mjs` source-pin tests, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 6: Architecture docs** via `update-architecture-docs`: `hazard-reset.mjs` imported by `hazard-turn.mjs` and the reaction runtime; the `reaction-intercept.mjs` forward; GROUPS and prose; no Mermaid edit.
- [ ] **Step 7: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a GM-placed scratch Aethusa's Prison at partial HP: its turn heals 30 and erupts with the rolled type; fire damage to it adds fire immunity and the next fire hit does nothing; at max it resets and leaves the combat.
- [ ] **Step 8: Commit** `git commit -m "feat(#3452): Aethusa's Prison: Chromatic Eruption, Lockdown Protocol and Energy Immunity"`.

## Gate

- Targeted tests, the `dungeon-combat.mjs` source-pin tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 7); the ticket goes to `verification`.

## Self-review

- Spec coverage: the `heal` step with reset at max (Task 1); `hazard-reset.mjs` (Task 1); the eruption with the rolled type, area-damage and the below-max requirement (Task 2); the `takesDamage` trigger with Lockdown Protocol and Energy Immunity (Task 2); matching by name and hash (data rows); the audit and #3061 (Task 2 Step 4); the seven spec tests (Tasks 1-2).
- Left to code reads at implementation: the exact way the hazard heals (mirror an existing `healApplyArgs` caller), the shape of `args.damage` types in `interceptDamage`, and whether the `Immunity` rule on a hazard effect reaches the module's IWR path (the spec says a hazard accepts effect items).
- Types: `addHazardImmunity`, `hasHazardImmunity`, `resetHazard`, `HAZARD_IMMUNITY_FLAG`, `onHazardDamaged`, the `heal` step, `typeRoll`, `requiresBelowMax` and `takesDamage` are named the same in every task.
