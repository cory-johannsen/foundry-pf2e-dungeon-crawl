# Cleansing Earth Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Humanitarian Hermit's Cleansing Earth works: a 30-foot rubble emanation that costs enemies difficult-terrain movement (allies ignore it) for 1 minute, and a once-at-activation grant of the pack's Effect: Cleansing Earth (20 temporary HP, 1 minute) to the allies in the emanation.

**Architecture:** One reviewed row `cleansing-earth|humanitarian-hermit` in `data/npc-prose-abilities.json` (hash-pinned, cost 3) with two steps: the existing `createZone` (Belly Grease and Grasping Tendrils precedent, `terrain.enemyOnly`, #1702) and a NEW closed step `applyEffectToAllies`. The new kind joins `PROSE_OPS` and the validator (`scripts/npc-prose-table.mjs:17, :168`), the JSON schema (`data/schema/npc-prose-abilities.schema.json`) and the executor switch (`scripts/npc-prose-execute.mjs`, beside `applyEffect` at :377 and `createZone` at :381), which copies the pack effect to each ally through the existing `createTimedEffectFromRules`-style helper.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, `data/*.json`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-27-cleansing-earth-design.md` (Refs #3094, #1946, #2740, #984, #1702). Unblocked: its dependency #2740 closed 2026-12-22.

**Depends on:** nothing unresolved (#2740 closed; #1702's zone `enemyOnly` is on `main`: `prose-zones.mjs:116`, `terrain-modes.mjs:130`).

## Global Constraints

- **Text (pf2e 8.7.2):** Humanitarian Hermit (level 9, `pathfinder-npc-core`, pack `healer/humanitarian-hermit.json`): Cleansing Earth, 3 actions, traits plant and primal, frequency once per hour (`{ max: 1, per: "PT1H" }` on the item): "Effect: The humanitarian blesses the land and their allies. In a 30-foot emanation, plants grow and become difficult terrain. Additionally, all allies in the emanation gain 20 temporary Hit Points and can ignore the difficult terrain. These effects last for 1 minute." The linked `Effect: Cleansing Earth` (`bestiary-effects/effect-cleansing-earth.json`) is one rule, `TempHP 20`, lasting 1 minute.
- **Row:** hash-pinned to the real text (`descriptionHash` from a throwaway script over the pack text, never typed); cost 3; steps: `createZone` (`shape: "emanation"`, `distanceFeet: 30`, `center: "self"`, `terrain: { kind: "rubble", levels: { land: 1, climb: 1 }, enemyOnly: true }`, `duration` 60 seconds, `followsSource: false`) then `applyEffectToAllies` (`{ shape: "emanation", distanceFeet: 30, effectUuid: <the bestiary Effect: Cleansing Earth uuid> }`). Copy the `levels` shape from the Grasping Tendrils row (`data/npc-prose-abilities.json` ~975-990).
- **The new step:** copies the pack's own effect to each ally standing in the emanation AT THAT MOMENT (same side, standing, not the user), once; nothing hand-built; a closed step kind (the validator rejects a missing/malformed `effectUuid`, `shape` other than emanation, a non-positive `distanceFeet`). A zone-borne effect is wrong here (it would grant temp HP on every entry).
- **Frequency:** the item carries a real hourly frequency, so the existing gate applies; no `oncePerHour` marker. Not offered while spent.
- **Offer policy (the specifier's call):** the table's usual gate plus at least one ally in the emanation (so the grant is not wasted).
- **Specifier's calls, flagged for the owner:** the user is not its own ally (a creature is not its own ally; Task 1 reads the Player Core text on allies and emanations and the row follows it); `rubble` affects walking and climbing, not flying (Task 1 reads `MODE_RULES` to confirm).
- **Left out:** Call Dancers (no ticket); a zone that follows the user.
- **Audit:** the row joins the prose-ability audit and its fixture like every row (`tests/audit-prose-long-tail.test.mjs`, the `fixture` block of the row). Tests use made-up creature names.
- `dungeon-combat.mjs` frozen (#2388): not touched. Agents never bump `module.json`.
- Architecture impact: none expected (a new step kind in existing modules; Task 2 checks imports). Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| zone Region | the Region `createZone` makes (`enemyOnlyOfTokenId`, terrain levels) | Task 1 |
| side | `sameSideAs` for a neutral and a defeated creature | Task 1 |
| emanation membership | which tokens fall inside a 30-foot emanation in a live scene | Task 1 |
| effect | `bestiary-effects` Effect: Cleansing Earth: `TempHP 20`, 1 minute | pack read |

## Review Focus

- The use creates a 30-foot zone for 60 seconds; the ally pays no difficult-terrain cost, the foe and a neutral do.
- An ally in the emanation gets Effect: Cleansing Earth once (20 temporary HP, 1 minute); one outside it, a defeated one, a foe and the user get none; using it again within the hour is refused.
- A drifted text drops the row; the new step kind validates and malformed ones are rejected; every other prose row is unchanged.
- It is not offered when no ally is in the emanation.

## File Structure

- Create `tests/npc-prose-cleansing-earth.test.mjs`.
- Modify `data/npc-prose-abilities.json` (the row), `data/schema/npc-prose-abilities.schema.json`, `scripts/npc-prose-table.mjs` (`PROSE_OPS`, validator), `scripts/npc-prose-execute.mjs` (the executor case), `tests/npc-prose-abilities-vocabulary.test.mjs` (the closed vocabulary pin), the audit fixture.

---

### Task 1: Reads (read-only; the live part by the ops-verifier in the zz scratch scope)

**Files:** none; findings go in the PR body.

- [ ] **Step 1:** Read the live shape of the zone Region `createZone` makes; how `sameSideAs` treats a neutral and a defeated creature; how an emanation's membership is computed for allies in a live scene (reuse the helper the `grantLinkedEffect`/aura code uses: `grep -n "emanation" scripts/prose-zones.mjs scripts/npc-prose-execute.mjs`); the Player Core wording on allies and emanations; `MODE_RULES` for `rubble`.

### Task 2: The step, the row and the audit

**Files:** the Create and Modify lists above.

**Interfaces:**
- Produces: prose op `"applyEffectToAllies"` with `{ op, shape: "emanation", distanceFeet: number, effectUuid: string }`; `alliesInEmanation(combat, combatant, distanceFeet): Combatant[]` (same side, standing, not the user); the row key `cleansing-earth|humanitarian-hermit`.
- Consumes: `createTimedEffectFromRules` (or the helper Task 1 names for copying a pack effect), `createZone`.

- [ ] **Step 1: Write the failing tests** (live-shaped Hermit, ally, foe, neutral; the real ability item): the Review Focus lines.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-prose-cleansing-earth.test.mjs tests/npc-prose-abilities-vocabulary.test.mjs tests/audit-prose-long-tail.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the validator and schema kind, the executor case, the offer condition (an ally in the emanation), and the row with its hash (throwaway script) and fixture block.
- [ ] **Step 4: Run to verify pass:** the same files plus `grep -ln "npc-prose" tests/*.test.mjs`, the module-load test, `tests/combat-module-cycles.test.mjs`, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture check** (`update-architecture-docs`): only if imports changed.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Hermit uses Cleansing Earth: the zone appears, an ally in it gets 20 temporary HP and walks free, a scratch foe pays the cost, a second use is refused.
- [ ] **Step 7: Commit** `git commit -m "feat(#3094): Cleansing Earth row and applyEffectToAllies step"`.

## Gate

- Targeted tests, the vocabulary and audit tests, module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: none expected, checked in Step 5.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the row and its two steps; the new step and its closed validation; frequency; offer policy; audit; tests (Review Focus); Task 1's reads.
- Found beyond the spec: the terrain block carries a `levels` map (`land`, `climb`) in the precedent row, so the row copies it; the executor, validator, schema and the vocabulary test change together for a new step kind.
- Left to the live read: emanation membership helper and the neutral/defeated side cases.
- Types: `applyEffectToAllies`, `alliesInEmanation`, `effectUuid` named the same in every task.
