# Threatening Dance: a Module-Built Off-Guard Outcome in the Check Family Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Amihan and Maalya's Threatening Dance is offered with a foe within 5 ft, rolls Performance against that foe's Will DC, applies Off-Guard to all attacks until the start of the dancer's next turn on a critical success or Off-Guard to the next attack by a creature other than the dancer on a success, and Steps afterward in every case.

**Architecture:** One new outcome kind `moduleEffect` in the check family (`scripts/npc-check-abilities.mjs` `OUTCOME_KINDS`), whose executor builds the module-owned Off-Guard effect with a builder generalised from #3610's `distractingHalflingEffectSource` and stamps it through #3599's `stampIncomingEnds` when the outcome asks for a next-attack end; a `threatening-dance` row in `data/npc-check-abilities.json`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-threatening-dance-design.md` (Refs #3627, #3599, #3610, #1761, #3267).

**Depends on:** nothing blocking: #3599 (`incoming-attack-lifecycle.mjs`) and #3610 (`scripts/tumble-through.mjs` with the Off-Guard builder) are on `main`.

## Global Constraints

- **Text (8.7.2; Amihan and Maalya, level 15, identical text, 1 action; read it from `fists-of-the-ruby-phoenix-bestiary/book-2-ready-fight`, never from memory):** "The battle dancer either Steps and then Performs, or Performs and then Steps. Compare the Performance result to the Will DC of one creature in the battle dancer's reach. Critical Success: The creature is Off-Guard to all attacks until the start of the battle dancer's next turn. Success: The creature is off-guard to the next attack by a creature other than the battle dancer before the start of the battle dancer's next turn." Both are Medium with a Scimitar (no reach trait): reach 5 ft. Both texts hash alike: one row serves both (`descriptionHash` of the shared text; the implementer confirms the two hashes are equal and, if they are not, writes two rows).
- **The outcome kind:** `{ kind: "moduleEffect", id: "off-guard-until-source-turn", endsOnIncomingAttack?: { attacker: "any" | "notSource" } }` added to `OUTCOME_KINDS` with `outcomeProblems` validation (no extra fields; `id` must be one of a closed `MODULE_EFFECT_IDS` list, today only `off-guard-until-source-turn`; `endsOnIncomingAttack.attacker` one of the two) and to `data/schema/npc-check-abilities.schema.json`. `toDegree` ignores it (like `step`); a new `moduleEffectsOf(outcomes)` returns them for the executor.
- **The row:** key `check-vs-dc|threatening-dance`, `cost: 1`, `check: { kind: "skill", skill: "performance", dc: "will" }`, `targets: { mode: "one", rangeFeet: 5 }`, `effectOnTarget: true`, outcomes: critical success `[moduleEffect (no next-attack end), step 5]`; success `[moduleEffect with endsOnIncomingAttack: { attacker: "notSource" }, step 5]`; failure and critical failure `[step 5]` (a Step still happens in every degree). **No `immunity`** (the text has no once-a-day or immunity clause). Model the row on Goblin Song (`check-vs-dc|goblin-song`).
- **Order of Step and Perform (specifier call):** the family runs `step` after the check, so the module takes Perform-then-Step and offers the ability only when a legal foe is within 5 ft now. Step-then-Perform (a movement preview in the offer) is left out as a refinement, not a rules change.
- **The builder (reconciling the name with #3610):** #3610 shipped `distractingHalflingEffectSource(sourceActorId, { start, origin })` in `tumble-through.mjs` (a `GrantItem` of pf2e's Off-Guard condition via `conditionItemUuid("off-guard")`, `turn-start` 1 round, flags `{ agentSelfEffect, endsWithCombat, distractingHalfling }`). Generalise it: a new `offGuardUntilSourceTurnSource(sourceActorId, { slug, text, name, start, origin })` in a new leaf `scripts/module-off-guard-effect.mjs`, with `distractingHalflingEffectSource` becoming a one-call wrapper passing its own slug, `DISTRACTING_HALFLING_TEXT` and name so its output and #3610's tests are unchanged. Threatening Dance passes slug `effect-threatening-dance`, its own fixed `THREATENING_DANCE_TEXT` and name `Effect: Threatening Dance`. A second Off-Guard effect from the same dancer on the same target replaces the first.
- **The lifecycle rows:** the success outcome's `notSource` stamp needs a row in `data/effect-incoming-attack-ends.json` keyed by `effect-threatening-dance` whose `descriptionHash` pins `THREATENING_DANCE_TEXT` (the module's own text, not a pack text), `attackKinds: ["strike","spell"]`, `attacker: "notSource"`. The critical success effect is the same builder with no stamp, so nothing ends it earlier than the start of the dancer's next turn. Whether a critical-success effect carrying the same slug is stamped must be decided at creation, not by the table row: `moduleEffect` creation calls `stampIncomingEnds` only when the outcome has `endsOnIncomingAttack`, and the stamp's `attacker` comes from the outcome (the table row remains the hash pin that a changed text disables).
- **Left out:** other Off-Guard checks in the family can reuse `moduleEffect`; the plan's scan lists them as a note in the new module, not rows.
- `dungeon-combat.mjs` is frozen (#2388): `applyNpcCheckVsDc` is at ~13515 and its `apply` closure (~13521) already runs `stepsOf`; add the `moduleEffectsOf` loop as one line beside it that calls the new leaf. Source-pin tests `readFileSync` `dungeon-combat.mjs`: run them after the edit. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Performance | an NPC's skill modifier; the pack lists `system.skills.performance.base: 32` for both (a `lore`-less statblock) | `{ performance: { base: 32 } }` | pack read at planning; the live read is Task 1 |
| Will DC | `target.actor.saves.will.dc.value` a number (`dcOf` in `applyNpcCheckVsDc`) | n/a | dungeon-combat.mjs:13544 |
| effect source | `system.rules` an Array with `{ key: "GrantItem", uuid, inMemoryOnly: true }`; `system.duration { value: 1, unit: "rounds", expiry: "turn-start" }`; `system.start { value, initiative }` from the source's own initiative | n/a | tumble-through.mjs:101 |
| stamp | `flags[MODULE_ID].endsOnIncomingAttack = { attackKinds, attacker, sourceId }` (`stampIncomingEnds(source, sourceId, table)`) | n/a | incoming-attack-lifecycle.mjs:100 |
| targets | `legalCheckTargets` returns combatants within `rangeFeet` (5) that pass the family's gates | n/a | npc-check-abilities.mjs |

## Review Focus

- Offered only with a foe within 5 ft now; no foe in reach means no candidate.
- A critical success applies Off-Guard to all attackers until the start of the dancer's next turn and nothing ends it earlier (an attack by anyone, including the dancer, leaves it).
- A success applies Off-Guard that the dancer's own attack leaves in place and does not benefit from; another creature's attack ends it after the roll.
- A failure and a critical failure apply nothing, and the Step still happens in every degree.
- A second Threatening Dance on the same target replaces the first (one Off-Guard).
- A changed pack text disables the row; a changed `THREATENING_DANCE_TEXT` disables the lifecycle row (the effect is then not stamped and behaves as a plain duration, with a GM line).
- Maalya resolves to the same row; `distractingHalflingEffectSource`'s output and #3610's tests are unchanged after the generalisation.

## File Structure

- Create `scripts/module-off-guard-effect.mjs`, `tests/module-off-guard-effect.test.mjs`, `tests/npc-threatening-dance.test.mjs`.
- Modify `scripts/npc-check-abilities.mjs`, `data/schema/npc-check-abilities.schema.json`, `data/npc-check-abilities.json`, `data/effect-incoming-attack-ends.json`, `scripts/tumble-through.mjs` (the wrapper), `scripts/incoming-attack-lifecycle.mjs` (`LEFT_OUT`), `scripts/dungeon-combat.mjs` (one line), `tests/fixtures/npc-check-abilities-slice.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Read the live Performance modifier

**Files:** none (a read-only check; its result is recorded as a comment on the ticket and as a note in the PR body).

- [ ] **Step 1: Read-only live check** (the ops-verifier or a read-only REST query; no writes): on a live Amihan (or an unlinked scratch copy), read what `rollSkillTotal(actor, "performance")` would use: `actor.skills.performance?.mod`, `actor.system.skills.performance` and whether the pack's `base: 32` becomes a statistic when the statblock has no lore or skill item. Record how the family handles an NPC with a base-only skill. If the modifier is unreadable, `rollSkillTotal` returns null and the ability performs nothing (existing behaviour: confirm and record it); only if that makes the ability unusable, extend `rollSkillTotal`'s fallback to the pack's `skills.<slug>.base` in a separate commit with its own test.

### Task 2: The `moduleEffect` outcome and the builder

**Files:** Create `scripts/module-off-guard-effect.mjs`, `tests/module-off-guard-effect.test.mjs`; Modify `scripts/npc-check-abilities.mjs`, `data/schema/npc-check-abilities.schema.json`, `scripts/tumble-through.mjs`; Test extend `tests/npc-check-abilities.test.mjs` and `tests/npc-check-abilities-vocabulary.test.mjs`.

**Interfaces:**
- Produces: `offGuardUntilSourceTurnSource(sourceActorId, { slug, text, name, start, origin }): object` (the generalised builder; `distractingHalflingEffectSource` delegates to it); `createModuleOffGuardEffect(combatant, item, target, outcome, deps?): Promise<boolean>` (builds, stamps when `outcome.endsOnIncomingAttack`, replaces an earlier effect with the same slug from the same source, creates on every troop segment like `createDistractingEffect`); `moduleEffectsOf(outcomes): Array<{ id, endsOnIncomingAttack? }>`; `MODULE_EFFECT_IDS`; the `moduleEffect` outcome kind in validation, the schema and `outcomeLabel`.

- [ ] **Step 1: Write the failing tests:** `distractingHalflingEffectSource(id, opts)` deep-equals its pre-change output (a snapshot of #3610's own test); `offGuardUntilSourceTurnSource` with a different slug and text changes only those fields; `validateCheckTable` accepts a `moduleEffect` outcome and rejects an unknown `id`, an extra field, and an `attacker` outside `any|notSource`; `moduleEffectsOf` returns them in order and ignores other kinds; `toDegree` is unchanged; `createModuleOffGuardEffect` stamps only with `endsOnIncomingAttack`, with the outcome's `attacker`, and replaces an earlier same-slug effect from the same source.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/module-off-guard-effect.test.mjs tests/npc-check-abilities.test.mjs tests/npc-check-abilities-vocabulary.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (move the body of `distractingHalflingEffectSource` and the create-and-stamp body of `createDistractingEffect`, `tumble-through.mjs:101-143`, into it parameterised; `tumble-through.mjs` keeps its exports as wrappers), the validation, the schema entry and the label.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/tumble-through.test.mjs`, `tests/npc-distracting-halfling.test.mjs`, `tests/incoming-attack-lifecycle.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3627): a moduleEffect outcome kind and a shared Off-Guard effect builder"`.

### Task 3: The row, the execution, docs and the live check

**Files:** Modify `data/npc-check-abilities.json`, `data/effect-incoming-attack-ends.json`, `scripts/dungeon-combat.mjs`, `scripts/incoming-attack-lifecycle.mjs`, `tests/fixtures/npc-check-abilities-slice.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`; Test `tests/npc-threatening-dance.test.mjs`.

- [ ] **Step 1: Write the failing tests** (unlinked Amihan with the real pack action item, a foe in reach and one out of reach; `rollSkillTotal` injected): offered only with a foe within 5 ft; a critical success creates the Off-Guard effect with no stamp and nothing ends it on an incoming attack; a success creates it stamped `notSource` so the dancer's own attack leaves it and another creature's attack deletes it after the roll (an integration test through #3599's handler); a failure and a critical failure create nothing; the Step runs in every degree; a changed pack text disables the row; Maalya's item resolves to the same row; a changed `THREATENING_DANCE_TEXT` disables the lifecycle row without throwing.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-threatening-dance.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement:** the row (hash by `npc-prose-table.mjs descriptionHash` from the pack text via a throwaway script, never typed; add the real item to the `npc-check-abilities-slice.json` fixture); the lifecycle table row for `effect-threatening-dance` pinning `THREATENING_DANCE_TEXT`; the one `moduleEffectsOf` loop line in `applyNpcCheckVsDc`'s `apply` closure (`dungeon-combat.mjs:~13524`) calling `createModuleOffGuardEffect`; remove "Threatening Dance" from `LEFT_OUT` in `incoming-attack-lifecycle.mjs`; add the scan note listing other Off-Guard checks that could reuse the kind.
- [ ] **Step 4: Run to verify pass:** the file, `tests/npc-check-abilities*.test.mjs`, `tests/incoming-attack-lifecycle.test.mjs`, the `dungeon-combat.mjs` source-pin tests (`grep -ln "dungeon-combat.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `module-off-guard-effect.mjs` imported by `tumble-through.mjs` and the check executor, importing `incoming-attack-lifecycle.mjs`; GROUPS and prose; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** Amihan with a scratch foe in reach: on a success the foe is Off-Guard, the dancer's own attack keeps it, an ally's first attack lands Off-Guard and ends it; on a critical success it lasts to the start of her next turn; she Steps in every degree.
- [ ] **Step 7: Commit** `git commit -m "feat(#3627): Amihan and Maalya's Threatening Dance"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the `moduleEffect` kind, schema and validation (Task 2); the row with its per-degree outcomes, `step` in every degree and no immunity (Task 3); Perform-then-Step and the offer gate (constraint, test); the builder reconciled with #3610 (Task 2); the lifecycle stamp and `notSource` filter (Tasks 2-3); the live Performance read first (Task 1); the six spec tests (Task 3).
- Found beyond the spec: the pack does list `skills.performance.base: 32` for both dancers, so Task 1 confirms whether the family reads it rather than assuming it is missing; #3610's builder is single-purpose and is generalised through a wrapper so its tests stay unchanged.
- Left to code reads at implementation: the Task 1 result, the two descriptions' hashes, the `MARK_HOST`/`STEP_CORE` style for passing the new executor its collaborators, and the `LEFT_OUT` note wording.
- Types: `moduleEffect`, `MODULE_EFFECT_IDS`, `moduleEffectsOf`, `offGuardUntilSourceTurnSource`, `createModuleOffGuardEffect`, `THREATENING_DANCE_TEXT` are named the same in every task.
