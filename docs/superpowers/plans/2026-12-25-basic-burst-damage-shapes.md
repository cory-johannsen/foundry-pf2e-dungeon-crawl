# Basic-Save Bursts Whose Damage Is Not Plain Dice of One Type Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three burst texts run as reviewed `basicBurst` rows: Bombing Barrage (the damage type is chosen at use: acid, fire or electricity), Kestros Volley (a flat 1 bleed beside 1d8 piercing) and Rain of Fire (a persistent fire part scaled by the save's degree, plus a splash ring just outside the burst).

**Architecture:** Four optional row/line features in `scripts/npc-basic-burst.mjs` and its executor: `typeChoices`/`choiceFlag` on a damage line, a flat whole-number formula, a `persistent: true` line applied per degree as a persistent-damage condition (`addPersistentDamage`, `scripts/hazard-routine-save.mjs`), and a row `splash` list for the ring.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-basic-burst-damage-shapes-design.md` (Refs #3652, #3481, #3651, #3649).

**Depends on:** #3651's code for Kestros Volley's row (its second line relies on #3651's single damage application, plan `2026-12-25-basic-burst-multi-damage-lines.md`); Bombing Barrage and Rain of Fire do not need it. The ticket therefore carries `blocked` until #3651's code merges (the dispatcher unblocks it); the implementer may ship the other two rows first. Shared seam: the #3647, #3648, #3649, #3650 and #3651 plans edit the same validator and executor: later merges rebase.

## Global Constraints

- **Texts (pf2e 8.7.2; read each from the pack, never memory):** Bombing Barrage (Dwarf Battalion): the burst deals `3d6[@item.flags.system.rulesSelections.bombingBarrage]`, "either acid, fire, or electricity damage, depending on which type of bombs the battalion used", Reflex DC 21, 10-ft burst within 60 ft. Kestros Volley (Speiroikos): 1d8 piercing, Reflex DC 17 basic, "plus 1[bleed] damage". Rain of Fire (Oprak Firestorm Battalion): `3d8[fire]` plus `1d4[persistent,fire]` in one basic Reflex DC 22 save, "Creatures adjacent to the burst take 1d4 splash fire damage."
- **Rules (Archives of Nethys; a source, not an approval):** persistent damage "can be doubled or halved based on the results of an attack roll or saving throw"; under a basic save the persistent part is halved on a success, full on a failure, doubled on a critical failure, none on a critical success; "1 damage halved remains at a minimum of 1"; the Splash trait gives no save and Rain of Fire's own wording, "adjacent to the burst", governs (read here as the ring of creatures within 5 ft of the area but not in it).
- **`typeChoices`/`choiceFlag`:** a damage line may carry `typeChoices: ["acid", "fire", "electricity"]` (a non-empty list of damage types, the line's `type` omitted) and `choiceFlag: "bombingBarrage"` (the rulesSelections key). If the item's own selection is set and is one of the choices, that type is used; if unset, the offer emits one candidate per type (distinct summaries, a `typeChoice` on the candidate) and the AI chooses (the text does not say who decides); execution re-reads the selection and the choice, a type no longer legal is a no-op. Task 1 reads the live flag.
- **Flat line:** `formula` may be a whole number `^\d+$` as well as dice; Kestros Volley's `1 bleed` is a second line (relies on #3651's single application). Expected: 1 on a success, 2 on a critical failure, 0 on a critical success. Task 1 reads what pf2e's `alter(0.5)` gives for a 1; if the system rounds a halved 1 to 0, the plan reports it to the owner and ships the system's behaviour with no house rule.
- **Persistent line:** `persistent: true` (type from the line; must be a persistent-capable type) is not part of the immediate roll. Per creature, per degree, add the persistent-damage condition: none on a critical success, halved on a success (as the system's own `alter` does, Task 1), full on a failure, doubled on a critical failure; DC 15 via `addPersistentDamage(actor, { formula, type })`. A persistent line may not be `damage[0]`.
- **Splash:** row field `splash: [{ formula, type, feet: 5 }]`, rolled once and applied to each creature within 5 ft of the burst's area but not in it, allies included, once each; no save, no scaling (the system's splash category if it supports it, Task 1). Placement uses `core.computeAreaPlacements` at radius + 5 ft minus the burst's own `affected`.
- **Audit:** the three texts get their own covered reasons; the generic "a damage line that is not plain dice and one plain type, or is persistent" reason is retired for them. A changed pack text (its `descriptionHash`) disables its row.
- `dungeon-combat.mjs`: at most the one `BASIC_BURST_CORE` line (the persistent adder and item-selection reader) if not already added by #3649's plan; source-pin tests apply. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| type selection | `item.flags.pf2e.rulesSelections.bombingBarrage` (the pack text's `flags.system` alias) a string, undefined until chosen | the enricher `@item.flags.system.rulesSelections.<key>` | scripts/arcane-cascade-type.mjs:73, choice-set.mjs |
| damage roll | a pf2e `DamageRoll`; `alter(0.5, 0)`/`alter(2, 0)` return new rolls; a persistent instance in a roll is ignored by the system (pf2e.mjs ~17793) | `@Damage[1d4[persistent,fire]]` | spec "Code facts" |
| persistent condition | the pf2e `persistent-damage` condition from `addPersistentDamage(actor, { formula, type })`, DC 15 | n/a | hazard-routine-save.mjs:143 |
| placement | `computeAreaPlacements(combat, centers, foes, allies, radiusFeet)` gives `{ affected[], affectedAllies[] }` | n/a | npc-basic-burst-execute.mjs:61 |
| row line | `{ formula, type, onlyTraits?, persistent?, typeChoices?, choiceFlag? }` | the item description HTML | npc-basic-burst.mjs |

## Review Focus

- Bombing Barrage uses the item's selected type; with none set the AI is offered three candidates, one per type; a stale choice is a no-op.
- Kestros Volley: 1 on a success, 2 on a critical failure, 0 on a critical success, one application per creature.
- Rain of Fire's persistent condition: full on a failure, halved on a success (minimum 1), doubled on a critical failure, absent on a critical success; the immediate 3d8 fire scales as a basic save.
- The splash hits only creatures just outside the burst, once each, never a creature in the burst, with no save.
- A creature immune to fire takes no persistent condition; a changed pack text disables each row.
- Every shipped row is unchanged (no new field present).

## File Structure

- Modify `scripts/npc-basic-burst.mjs`, `scripts/npc-basic-burst-execute.mjs`, `scripts/dungeon-combat.mjs` (the `BASIC_BURST_CORE` line, if needed), `data/npc-basic-burst-saves.json`, `data/schema/npc-basic-burst-saves.schema.json`, `tools/audit-basic-burst-saves.mjs`, `tests/fixtures/npc-basic-burst-slice.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS only if an import changes.
- Create `tests/npc-basic-burst-shapes.test.mjs`; extend `tests/npc-basic-burst*.test.mjs` and `tests/audit-basic-burst-saves.test.mjs`.

---

### Task 1: Live reads

**Files:** none (read-only; the results are a ticket comment and a PR-body note).

- [ ] **Step 1: Read-only live check** (the ops-verifier or a read-only REST query; no writes): (a) on a live Dwarf Battalion, where the Bombing Barrage selection lives (`item.flags.pf2e.rulesSelections.bombingBarrage` vs `flags.system`), its value type, and what an unset item reports; (b) for a pf2e 8.7.2 `DamageRoll` of `(1)[bleed]` evaluated, what `alter(0.5, 0)` and `alter(2, 0)` give (1 halved: 0 or 1?) and record it for the owner if it is 0; (c) how the system scales a persistent damage formula by degree (`alter` on a roll built `1d4[persistent,fire]`, or the persistent condition's own halving of a formula) and whether the system keeps a separate persistent-only roll path to reproduce; (d) whether the system has a splash damage category (a `splash` trait or option) usable with `applyDamage`.

### Task 2: The line features

**Files:** Modify `scripts/npc-basic-burst.mjs`, `data/schema/npc-basic-burst-saves.schema.json`; Test `tests/npc-basic-burst-shapes.test.mjs`.

**Interfaces:**
- Produces: validation for `typeChoices`/`choiceFlag`, whole-number `formula`, `persistent` and the row `splash` list; `choiceTypesFor(line, itemSelection): string[]` (the one selected type, or all choices); `persistentScale(outcome): 0 | 0.5 | 1 | 2` (critical success 0, success 0.5, failure 1, critical failure 2); `scaledPersistentFormula(formula, scale): string` by the Task 1 route (`halve` with a floor of 1).

- [ ] **Step 1: Write the failing tests:** `validateBasicBurstTable` accepts a `typeChoices` line with `choiceFlag`, a flat `1` line, a `persistent: true` non-first line and a `splash` list; rejects: `typeChoices` with `type` also set, an empty list, an unknown damage type, `choiceFlag` without `typeChoices` and the reverse, a flat `0` or a decimal, `persistent` on `damage[0]`, a persistent non-persistent-capable type, `splash` with `feet` other than a positive multiple of 5, an unknown key; `choiceTypesFor` gives the selection when it is a legal choice, all three when unset or illegal; `persistentScale` maps the four degrees; `scaledPersistentFormula("1d4", 0.5)` follows Task 1's result; every existing row validates unchanged.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-basic-burst-shapes.test.mjs tests/npc-basic-burst.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the validator branches (`noExtra` allow-lists gain the fields) and helpers in `npc-basic-burst.mjs`, and the schema.
- [ ] **Step 4: Run to verify pass:** the same files and `tests/npc-basic-burst-execute.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3652): basic-burst lines take a type choice, a flat amount, a persistent part and a splash"`.

### Task 3: The executor, the rows and the live check

**Files:** Modify `scripts/npc-basic-burst-execute.mjs`, `scripts/dungeon-combat.mjs` (if needed), `data/npc-basic-burst-saves.json`, `tools/audit-basic-burst-saves.mjs`, `tests/fixtures/npc-basic-burst-slice.json`, `docs/architecture.md`; Test `tests/npc-basic-burst-shapes.test.mjs`, `tests/audit-basic-burst-saves.test.mjs`.

- [ ] **Step 1: Write the failing tests** (unlinked Dwarf Battalion, Speiroikos and Oprak Firestorm Battalion from the real pack items; `core` spies, `addPersistent` injected): Bombing Barrage rolls the selected type and with the flag unset offers three candidates with distinct summaries, a stale `typeChoice` is a no-op; Kestros Volley gives 1 on a success, 2 on a critical failure and 0 on a critical success through one application per creature; Rain of Fire's persistent condition is full on a failure, halved on a success, doubled on a critical failure and absent on a critical success, while the 3d8 scales as a basic save; a fire-immune creature takes no persistent condition; the splash rolls once and hits only creatures within 5 ft outside the burst, once each, never one inside; a changed pack text disables each row; the audit gives the three texts their own covered reasons.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-basic-burst-shapes.test.mjs tests/audit-basic-burst-saves.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** the candidate-per-type emission in `basicBurstEntries`; the chosen type, the persistent line and the splash in `executeBasicBurst` (immediate lines rolled and applied as today, the persistent line applied per victim after the damage through the `addPersistent` collaborator, the splash ring from `computeAreaPlacements` at radius + 5 minus the burst's affected, one roll, one `applyDamage` each); the three rows (hashes by `descriptionHash` in a throwaway script from the pack items, never typed, each with a `reviewer` line citing the pack text and this plan; Kestros Volley's only once #3651's code is on `main`); the audit reasons; the real items in the slice fixture.
- [ ] **Step 4: Run to verify pass:** the two files, `tests/npc-basic-burst*.test.mjs`, the `dungeon-combat.mjs` source-pin tests (`grep -ln "dungeon-combat.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: the executor's `hazard-routine-save.mjs` persistent helper arrives through the core (`addPersistentDamage`), so no new import is expected; refresh the #3481 paragraph and `GROUPS` only if an import changed; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Dwarf Battalion with the selection set uses Bombing Barrage in that type; a Speiroikos' Kestros Volley deals 1 bleed on a success to a creature; an Oprak Firestorm Battalion's Rain of Fire leaves a persistent fire condition on a failure (halved on a success) and splashes only the creature just outside the burst.
- [ ] **Step 7: Commit** `git commit -m "feat(#3652): Bombing Barrage, Kestros Volley and Rain of Fire basic-burst rows"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`. If Task 1(b) shows a halved 1 becomes 0, the PR body and a ticket comment report it to the owner (no house rule).

## Self-review

- Spec coverage: `typeChoices`/`choiceFlag` with the unset-offers-three case (Tasks 2-3); the flat line (Tasks 2-3); the persistent part scaled by degree (Tasks 2-3); the splash ring (Tasks 2-3); the three rows and Kestros Volley sequenced after #3651 (Task 3, dependency); the audit's covered reasons (Task 3); the two live reads first (Task 1); the five spec tests (Task 3).
- Found beyond the spec: pf2e's pack alias `flags.system.rulesSelections` and the real flag `flags.pf2e.rulesSelections` need the Task 1 read before the selection reader is written; a persistent instance inside a damage roll is ignored by the system, so the persistent line is applied outside the roll through `addPersistentDamage`; the splash ring uses the existing burst placement helper at radius + 5.
- Left to code reads at implementation: the Task 1 results (flag path, halved 1, persistent scaling, splash category) and each row's range, DC and lines from the pack item.
- Types: `typeChoices`, `choiceFlag`, `typeChoice`, `choiceTypesFor`, `persistent`, `persistentScale`, `scaledPersistentFormula`, `splash` are named the same in every task.
