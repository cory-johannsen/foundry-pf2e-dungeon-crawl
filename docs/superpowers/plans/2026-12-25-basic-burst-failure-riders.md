# Basic-Save Bursts with a Condition or Persistent Damage on a Failure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eight burst texts with a failure rider (Admonishing Hymn, Exploding Red Breath x4, Impaling Barrage, Stop Where You Are, Tremor) run as reviewed `basicBurst` rows whose executor applies a per-degree rider (a condition, a penalty or persistent damage) after the damage; Tremor's terrain sentence is a GM note; Grem-a-pult's swarm HP loss is modelled for when its row lands.

**Architecture:** A `riders` row field (`fail` and `criticalFailure` lists) in `scripts/npc-basic-burst.mjs`, translated by a new leaf `scripts/burst-riders.mjs` into the hazard degree-row shape (#3447, `scripts/hazard-routine-save.mjs` `degreeFor` and `addPersistentDamage`) and applied by the executor through the core's `applyDegree`; a new module-built "condition until the source's next turn" effect (the #3627 Off-Guard builder's pattern, for Clumsy) for Impaling Barrage; a `selfHpLoss` rider.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-basic-burst-failure-riders-design.md` (Refs #3649, #3481, #3647, #3653, #3718, #3447).

**Depends on:** #3647's code (the `recharge` field and `gmNote` mechanism in `npc-basic-burst.mjs` and its executor, plan `2026-12-25-basic-burst-riders.md`). This ticket also gets the `blocked` label; the dispatcher unblocks it when #3647's code merges. #3648 (the squares alias) edits the same validator: whichever merges later rebases. #3627's `module-off-guard-effect.mjs` and #3447's hazard vocabulary are on `main`.

## Global Constraints

- **Texts (pf2e 8.7.2; read each from the pack, never memory):** Admonishing Hymn (Angelic Chorus): critical failure Deafened 1 minute; Exploding Red Breath (4 texts, 1d6 to 4d6; Underworld dragons and archdragons): failure also persistent fire damage, "can't use ... again for 1d4 rounds"; Impaling Barrage (Vordine Legion): failure Clumsy 1 until the start of the legion's next turn, critical failure Clumsy 2; Stop Where You Are (Dottari Excruciator Division): failure -10 ft circumstance penalty to Speeds for 1 round, critical failure also Immobilized (Escape DC 25); Tremor (Mountain Guardian): critical failure Prone, and "the area is difficult terrain until the start of the guardian's next turn". **Waiting on #3653's frequency capability (rows later, riders covered here):** Firecracker Salvo (Dazzled 1 round, once per round), Grem-a-pult (critical failure Clumsy 1 for 1 round, the swarm then loses 1d4 HP, once per round), Storm of Paper (critical failure Slowed 1 for 1 round, once per day). **Stays a GM card:** Pistol Salvo (rewrites the target's resistances for the damage; a frequency). The reporter is asked to ticket a per-use resistance override (a File request, when the dispatcher says).
- **The `riders` field:** `riders: { fail?: Rider[], criticalFailure?: Rider[] }`. `fail` applies on a failure OR a critical failure (RAW "fail" includes both); `criticalFailure` on a critical failure only. A `Rider` is exactly one of `{ condition: { slug, value?, rounds | minutes | untilSourceTurn: true } }`, `{ penalty: { type, value, selectors, rounds | minutes } }`, `{ persistent: { formula, type } }` (the hazard vocabulary of `degreeProblems`, whose `CONDITION_IDS`, `PENALTY_TYPES`, `PENALTY_SELECTORS`, `PERSISTENT_TYPES` sets are reused by exporting a `riderProblems` from `hazard-routine-save.mjs`), or `{ selfHpLoss: { formula } }`. If both lists name the same condition, the critical failure's value replaces the failure's (Impaling Barrage: Clumsy 2 only, not 1 plus 2). Immobilized carries no duration (the card states the Escape DC from the pack text); `penalty` selector `all-speeds` is the Speeds penalty.
- **Order and scope:** after the damage, per creature, from that creature's own degree; a creature immune to a condition takes none of it (the degree applier already honours the actor's condition immunity). The executor reports the riders on the creature's card line.
- **`untilSourceTurn`:** a new leaf `scripts/module-condition-effect.mjs` with `conditionUntilSourceTurnSource(sourceActorId, { conditionSlug, value, slug, name, text, start, origin })` following `offGuardUntilSourceTurnSource` (`module-off-guard-effect.mjs:34`): an effect with a `GrantItem` of the condition (`conditionItemUuid`, `inMemoryOnly: true`), duration 1 round `turn-start` and `start` from the source's initiative; created on every troop segment; a second from the same source replaces the first. Its slug is `effect-impaling-barrage-clumsy` with a fixed module text. It is used for Impaling Barrage only.
- **`selfHpLoss`:** "the swarm then loses 1d4 Hit Points" is HP loss, not typed damage: no resistance applies. Task 1 reads how the troop or swarm combatant takes it live (`actor.update({ "system.attributes.hp.value": ... })` versus `applyDamage` with an untyped, bypassing roll); the plan fixes the route before Task 4. It lands with Grem-a-pult's row, which waits on #3653; the field and its test ship now.
- **Tremor's `gmNote`:** a second value `"tremorTerrain"` in #3647's `GM_NOTES` list: the use whispers the burst centre, radius and "difficult terrain until the start of the guardian's next turn" to the GM only. An automated area waits on #3718.
- **Ordering inside a use:** save and damage, then riders, then `recharge` write, then GM note, then `after.move` (#3647's order). Exploding Red Breath uses #3647's `recharge: { dice: "1d4" }`.
- **Audit:** `tools/audit-basic-burst-saves.mjs` recognises the rider shapes; the 8 texts move to covered, the 3 to "waiting on frequency", Pistol Salvo stays uncovered with its reason. A changed pack text (its `descriptionHash`) disables its row.
- `dungeon-combat.mjs`: one edit only, adding `applyDegree` (the core's `applyNpcAbilityDegree`), `addPersistentDamage`'s dep and `createModuleConditionEffect` to `BASIC_BURST_CORE` (line ~14390). Source-pin tests `readFileSync` it: run them after. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| degree row | `degreeFor(row)` gives `{ none, conditions[{slug,value?,durationSeconds}], penalties[{type,value,selectors,durationSeconds}], effects[], immuneSeconds }`, applied by `applyNpcAbilityDegree` | the hazard row `{ conditions, penalties, persistent }` with `rounds`/`minutes` | hazard-routine-save.mjs:132-141 |
| persistent | the pf2e `persistent-damage` condition built by `addPersistentDamage(actor, { formula, type })`, DC 15 | n/a | hazard-routine-save.mjs:143 |
| save outcome | `rollSaveWithReactions` resolves `"criticalSuccess" \| "success" \| "failure" \| "criticalFailure"` | n/a | npc-basic-burst-execute.mjs |
| troop actor | one combatant per troop (#2530); effects go on every segment actor (`createCopiesOnEachSegment`) | n/a | module-off-guard-effect.mjs:52 |
| effect start | `system.start { value: worldTime, initiative }` from the source combatant's own initiative | n/a | module-off-guard-effect.mjs |
| Immobilized | pf2e condition slug `immobilized` (no value); Escape is the AI's `escapeGrabCandidates` only for a recorded grab | n/a | combat-leaves-4.mjs:1048 |

## Review Focus

- A failure gives Clumsy 1 and a critical failure Clumsy 2 (replacing, not stacking); the Clumsy 1 expires at the start of the legion's next turn, not before.
- Persistent fire applies only on a failure or worse, never on a success or critical success.
- Stop Where You Are: a critical failure gets the -10 Speed penalty AND Immobilized; a plain failure the penalty only.
- The Tremor whisper goes to the GM only and names the radius, centre and duration.
- A creature immune to a condition takes none of it and the card says so; a changed pack text disables the row; Pistol Salvo stays a card.
- Immobilized: Task 1 records whether the AI offers Escape for Immobilized with no recorded grab; if it does not, the card names the Escape DC for the GM and the row is still shipped (the spec's own fallback).
- Existing rows and #3647's rider fields behave as before.

## File Structure

- Create `scripts/burst-riders.mjs`, `scripts/module-condition-effect.mjs`, `tests/burst-riders.test.mjs`, `tests/module-condition-effect.test.mjs`, `tests/npc-basic-burst-failure-riders.test.mjs`.
- Modify `scripts/npc-basic-burst.mjs`, `scripts/npc-basic-burst-execute.mjs`, `scripts/hazard-routine-save.mjs` (export `riderProblems`, unchanged behaviour), `scripts/dungeon-combat.mjs` (one line), `data/npc-basic-burst-saves.json`, `data/schema/npc-basic-burst-saves.schema.json`, `tools/audit-basic-burst-saves.mjs`, `tests/fixtures/npc-basic-burst-slice.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Live reads

**Files:** none (read-only; the results are a ticket comment and a PR-body note).

- [ ] **Step 1: Read-only live check** (the ops-verifier or a read-only REST query; no writes): (a) on a live Vordine Legion, whether a GrantItem Clumsy effect with duration 1 round `turn-start` and `system.start` from the legion's initiative expires at the start of the legion's next turn (compare `createModuleOffGuardEffect`'s live result for Distracting Halfling); (b) whether an AI creature with Immobilized and no recorded grab is offered Escape, and what `escapeGrabCandidates` needs; (c) how a swarm/troop combatant should take a plain HP loss (`actor.system.attributes.hp.value` writable on an unlinked troop actor; or `applyDamage` with a bypassing untyped roll) and that the defeat check still runs; (d) `applyNpcAbilityDegree`'s accepted degree shape for `penalties` with selector `all-speeds` and for `immobilized`.

### Task 2: The `riders` field and the translator

**Files:** Create `scripts/burst-riders.mjs`, `tests/burst-riders.test.mjs`; Modify `scripts/npc-basic-burst.mjs`, `scripts/hazard-routine-save.mjs`, `data/schema/npc-basic-burst-saves.schema.json`.

**Interfaces:**
- Produces: `riderProblems(riders, where): string[]` (exported from `hazard-routine-save.mjs`, the same checks as its degree vocabulary); `ridersFor(row, outcome): Rider[]` (outcome `failure`: the `fail` list; `criticalFailure`: `fail` then `criticalFailure` with the later condition replacing an earlier same-slug one; other outcomes: `[]`); `degreeRowFor(riders): { conditions, penalties, persistent? }` (the hazard degree-row shape, `untilSourceTurn` conditions and `selfHpLoss` split out); `splitRiders(riders): { degree, untilSource[], selfHpLoss | null }`.

- [ ] **Step 1: Write the failing tests:** `validateBasicBurstTable` accepts a row with `riders` for each of the four rider kinds and rejects: a rider with two kinds, an unknown condition slug, `value: 0`, both `rounds` and `minutes`, a condition with neither duration nor `untilSourceTurn` (except `immobilized`), a penalty with an unknown selector, a persistent type off the list, an unknown list key, an empty list; `ridersFor` on failure returns the `fail` list only, on critical failure `fail` merged with `criticalFailure` with Clumsy 2 replacing Clumsy 1, on success/critical success `[]`; `degreeRowFor` of Stop Where You Are's lists gives the `all-speeds` circumstance -10 for 1 round plus `immobilized` with no duration; existing shipped rows validate unchanged.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/burst-riders.test.mjs tests/npc-basic-burst.test.mjs tests/hazard-turn-save.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (imports `hazard-routine-save.mjs` for `riderProblems`/`degreeFor`, nothing from the combat core), the validator branch in `rowProblems` (`noExtra` allow-list gains `riders`) and the schema.
- [ ] **Step 4: Run to verify pass:** the same files plus `tests/hazard-turn-*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3649): basic-burst rows take failure riders"`.

### Task 3: The until-source-turn condition effect

**Files:** Create `scripts/module-condition-effect.mjs`, `tests/module-condition-effect.test.mjs`.

**Interfaces:**
- Produces: `conditionUntilSourceTurnSource(sourceActorId, { conditionSlug, value, slug, name, text, start, origin }): object`; `createModuleConditionEffect(combatant, item, target, spec): Promise<boolean>` (replaces an earlier same-slug effect from the same source, creates on every troop segment; never throws).

- [ ] **Step 1: Write the failing tests** (live-shaped: unlinked source and target troop actors, `start { value, initiative }`): the source has a `GrantItem` rule for the condition uuid with `inMemoryOnly: true`, `value` in the rule, duration `{ value: 1, unit: "rounds", expiry: "turn-start" }`, the module flag marking slug and source; a second effect from the same source on the same target replaces the first; a different source's effect stays; creation fails softly (returns false) when the target has no actor.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/module-condition-effect.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** following `module-off-guard-effect.mjs:34-98` (extract nothing from it; `module-off-guard-effect.mjs` stays unchanged).
- [ ] **Step 4: Run to verify pass:** the new file plus `tests/module-off-guard-effect.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3649): a module condition effect that ends at the source's next turn"`.

### Task 4: The executor, the rows and the live check

**Files:** Modify `scripts/npc-basic-burst-execute.mjs`, `scripts/dungeon-combat.mjs` (the `BASIC_BURST_CORE` line), `data/npc-basic-burst-saves.json`, `tools/audit-basic-burst-saves.mjs`, `tests/fixtures/npc-basic-burst-slice.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`; Test `tests/npc-basic-burst-failure-riders.test.mjs`, `tests/audit-basic-burst-saves.test.mjs`.

- [ ] **Step 1: Write the failing tests** (unlinked carriers from the real pack items: Angelic Chorus, a Vordine Legion, a Mountain Guardian, Underworld Dragon (Young); `core` spies for `rollSaveWithReactions`, `applyDegree`, `addPersistent`, `createModuleConditionEffect`): a failure gives Clumsy 1 through the effect builder and a critical failure Clumsy 2 only; persistent fire only on a failure or worse; Stop Where You Are's critical failure gets the Speeds penalty and Immobilized, a failure the penalty only; the Tremor whisper goes to `whisperGmContent` only and names radius, centre and the terrain duration; a creature immune to Clumsy takes none (the applier's note is on the card); one rider's failure is logged and never stops the others or the next creature; `selfHpLoss` (a test row) rolls `1d4` once and reduces the user's HP once after the burst, never per victim, and runs the defeat check; the audit marks the 8 texts covered, the 3 "waiting on frequency" and Pistol Salvo uncovered with its reason; every shipped row's `descriptionHash` equals the pack item's.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-basic-burst-failure-riders.test.mjs tests/audit-basic-burst-saves.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** in `executeBasicBurst`, after each victim's damage call `ridersFor(entry, outcome)` and apply: `splitRiders` then `core.applyDegree(combat, combatant, item, victim, degreeFor(degreeRow))`, `core.addPersistentDamage` for `persistent`, `core.createModuleConditionEffect` for each `untilSource` condition, appending each result to the creature's line; the one `selfHpLoss` after the loop by the route Task 1 recorded; the `tremorTerrain` note in `GM_NOTES` (#3647's list) whispered like `extinguishFire`; add the three collaborators to `BASIC_BURST_CORE` in `dungeon-combat.mjs`; the audit's rider recognisers; the 8 rows (hashes by `descriptionHash` in a throwaway script from the pack items, never typed; Exploding Red Breath rows also carry #3647's `recharge: { dice: "1d4" }`), each with a `reviewer` line citing the pack text and this plan; no rows for the 3 waiting texts or Pistol Salvo.
- [ ] **Step 4: Run to verify pass:** the two files, `tests/npc-basic-burst*.test.mjs`, `tests/burst-riders.test.mjs`, `tests/module-condition-effect.test.mjs`, the `dungeon-combat.mjs` source-pin tests (`grep -ln "dungeon-combat.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `burst-riders.mjs` (imports `hazard-routine-save.mjs`) and `module-condition-effect.mjs` (imports `condition-uuid.mjs`, `troop-segments.mjs`) imported by `npc-basic-burst-execute.mjs` and `npc-basic-burst.mjs`; the cycle check (the leaves import nothing from the combat core); GROUPS and prose beside #3481/#3447; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Vordine Legion uses Impaling Barrage on two scratch creatures: a failure gets Clumsy 1 that ends at the legion's next turn start, a critical failure Clumsy 2; an Underworld Dragon (Young)'s Exploding Red Breath adds persistent fire only on a failure and is not offered again until the rolled rounds pass; Stop Where You Are's critical failure leaves a creature Immobilized with the penalty; Tremor's whisper reaches the GM only.
- [ ] **Step 7: Commit** `git commit -m "feat(#3649): the basic-burst failure riders and eight rows"`.

## Gate

- Targeted tests, the `dungeon-combat.mjs` source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 4 Step 6); the ticket goes to `verification`. After merge, when the dispatcher says: a File request to the reporter for a per-use resistance override (Pistol Salvo); the three waiting rows are added when #3653 lands.

## Self-review

- Spec coverage: the `riders` field and the replace rule (Tasks 2, 4); durations in seconds, `untilSourceTurn` and none for Immobilized (Tasks 2-3); `selfHpLoss` (Tasks 1, 4); Tremor's `gmNote` (Task 4); 8 rows now and 3 waiting (Task 4); Pistol Salvo a card (Task 4); the audit (Task 4); the five spec tests plus the immune, `selfHpLoss` and ordering cases.
- Found beyond the spec: #3627's builder is Off-Guard-specific, so Clumsy until the source's turn gets its own small builder (`module-condition-effect.mjs`) following its pattern rather than editing it; the hazard vocabulary lives inside `degreeProblems`, so a `riderProblems` export is added to reuse the same checks without duplicating the condition and penalty sets; the `recharge` and `gmNote` fields do not exist on `main` yet (#3647's plan), hence the dependency and `blocked`.
- Left to code reads at implementation: the Task 1 results (Escape for Immobilized, the `selfHpLoss` route, `all-speeds` through the degree applier), each row's range, DC, damage and rider values from the pack item.
- Types: `riders`, `ridersFor`, `degreeRowFor`, `splitRiders`, `riderProblems`, `conditionUntilSourceTurnSource`, `createModuleConditionEffect`, `selfHpLoss`, `untilSourceTurn`, `tremorTerrain` are named the same in every task.
