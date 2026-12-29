# Defend Our Union Fixed Reduction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Defend Our Union reduces the damage to the united companion by one fixed total (the lord's level, twice on a critical success), not by that amount per damage instance.

**Architecture:** `protection` (`{ resistance, negate, after }`) gains `reduction`, a fixed total that stays out of the `resistance` slot. A new pure leaf `damage-reduction-allocation.mjs` splits the total over the hit's per-type amounts (`damageAmountsOf`, #3336). The temporary ally-protection effect then carries one typed `Resistance` rule per share, so pf2e's own per-instance resistance removes exactly the total. Champion and NPC resistance users are unchanged.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-28-defend-our-union-fixed-reduction-design.md` (Refs #4159, #4089).

**Depends on:** none. #4089's code (`defend-our-union.mjs`, the `union.reduction` line in `interceptDamage`) is on `main` (PR #4128).

## Global Constraints

- **Pack text (pf2e 8.7.2, no rule elements):** "reduce the damage to your companion by your level, or twice your level if the Strike was a critical success". A single amount, not a resistance.
- **Allocation:** largest per-type amount first (ties in the order given), each share capped at its amount, total share = `min(total, sum of amounts)`. 20 fire + 5 cold at 16 gives `{ fire: 16 }`; at 30 gives `{ fire: 20, cold: 5 }`.
- `protection.resistance` is untouched: Retributive Strike, Glimpse of Redemption (refuse result), Liberating Step and the NPC protectors (`readTextResistance`, #1887) keep their per-instance resistance. Callers of `resolveAllyProtection` need no change.
- **Named limit (the specifier's call, flagged for the owner):** pf2e takes the highest applicable resistance of a type and does not add them, so a larger existing resistance of the same type, or a champion's all-damage resistance, is not added to. The text does not say whether the reduction comes before or after IWR; it is treated as resistance-equivalent.
- `scripts/dungeon-combat.mjs` is frozen (#2388): not touched. The new leaf imports no combat module. `module.mjs` is not touched. Agents never bump `module.json`. Tests and fixtures use made-up names.
- Architecture impact: one new leaf, imported by `combat-leaves.mjs`. Deployment impact: world reload (module scripts only).

## Live data shape

| Field read | Live shape | Compendium / on-disk shape | How checked | Fixture |
|---|---|---|---|---|
| `args.damage.instances` (`damageAmountsOf`) | `DamageRoll.instances` is a getter returning `DamageInstance`s with `.type` and `.total` | a plain object `{ instances: [{ type, total }] }` | `triggering-damage-type.mjs` doc and `tests/triggering-damage-type.test.mjs` (#3336); pf2e 8.7.2 source | Task 2 and Task 3 give one fixture a getter-backed roll and one a plain object |
| `args.damage` when it is a number | one instance, no `.instances` | n/a | `applyDamage` accepts a number or a roll | Task 2 test "a numeric damage" |
| `Resistance` rule `type` | the damage type slug (`fire`, `cold`), same slugs as `instance.type` | same | pf2e 8.7.2 `ResistanceRuleElement`, the existing `all-damage` rule | Task 2 asserts the rule objects |
| `protection.reduction` | a number set by `interceptDamage`, absent on champion/NPC results | n/a | module-owned | Task 3 |

## Review Focus

- A hit of several instances of one type (3 fire + 4 fire at reduction 5): amounts are summed per type first, so the effect carries `fire: 5`, not two shares.
- A numeric `args.damage` or a roll whose instances cannot be read: the hit is one instance, so the reduction becomes an all-damage resistance of that amount (exact for one instance), never silently dropped.
- Reduction above the whole hit (30 on 20 fire + 5 cold): every type fully covered, damage 0, no negative share.
- A champion's reaction and Defend Our Union on one hit: the champion's all-damage resistance and the typed shares sit in one effect; pf2e takes the highest per type (named limit, pinned by a test).
- `reduction` of 0, negative or `NaN`: plain `applyDamage`, no effect created; a failed effect creation still applies the damage unreduced.

## File Structure

- Create `scripts/damage-reduction-allocation.mjs`: `allocateReduction(total, amounts)`, pure, imports nothing.
- Modify `scripts/npc-reactions-ally.mjs`: `allyResistanceEffectSource` takes the typed map.
- Modify `scripts/combat-leaves.mjs` (`applyDamageWithAllyResistanceInner`) and `scripts/combat-leaves-2.mjs` (`applyDamageWithAllyResistance`): the `reduction` parameter.
- Modify `scripts/combat-leaves-3.mjs` (`applyDamageWithProtection`) and `scripts/reaction-intercept.mjs` (`interceptDamage`): carry `protection.reduction`.
- Modify `scripts/defend-our-union.mjs` (header only), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` (`GROUPS`).
- Tests: create `tests/damage-reduction-allocation.test.mjs`; modify `tests/npc-reactions-ally.test.mjs`, `tests/defend-our-union.test.mjs`; add the funnel test to `tests/npc-ally-protection.test.mjs` (or a new `tests/ally-fixed-reduction.test.mjs` if that file's harness does not reach `applyDamageWithAllyResistanceInner`).

### Task 1: The allocation leaf

**Files:**
- Create: `scripts/damage-reduction-allocation.mjs`
- Test: `tests/damage-reduction-allocation.test.mjs`

**Interfaces:**
- Produces: `allocateReduction(total: number, amounts: { [type: string]: number }): { [type: string]: number }`. Only types with a share above 0 appear. Pure; never throws.

- [ ] **Step 1: Write the failing tests**, each asserting the whole returned object:
  - `allocateReduction(16, { fire: 20, cold: 5 })` equals `{ fire: 16 }` (the ticket's case).
  - `allocateReduction(30, { fire: 20, cold: 5 })` equals `{ fire: 20, cold: 5 }`.
  - one instance: `allocateReduction(16, { fire: 20 })` equals `{ fire: 16 }`; `allocateReduction(16, { fire: 9 })` equals `{ fire: 9 }`.
  - critical double: `allocateReduction(32, { fire: 20, cold: 5, slashing: 10 })` equals `{ fire: 20, slashing: 10, cold: 2 }`.
  - ties keep the order given: `allocateReduction(4, { cold: 6, fire: 6 })` equals `{ cold: 4 }`.
  - zero and bad input: total `0`, `-3`, `NaN`, `undefined`, `"x"` give `{}`; amounts `null`, `{}`, `{ fire: NaN }`, `{ fire: -4 }`, `{ fire: 0 }` give `{}`; a good type next to a bad one is allocated from the good one only.
  - the sum of the shares equals `min(total, sum of positive amounts)` over a table of 6 mixed cases (a loop assertion).
- [ ] **Step 2: Run to verify it fails.** Run: `npx vitest run tests/damage-reduction-allocation.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `allocateReduction`** in the new file: keep finite positive amounts, stable-sort by amount descending (insertion order breaks ties), take `min(remaining, amount)` from each. The header names #4159 and the largest-first, cap-at-amount rule.
- [ ] **Step 4: Run to verify it passes.** Same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4159): allocateReduction splits a fixed reduction over a hit's damage types`.

### Task 2: The effect and the damage funnel carry the reduction

**Files:**
- Modify: `scripts/npc-reactions-ally.mjs` (`allyResistanceEffectSource`, ~102)
- Modify: `scripts/combat-leaves.mjs` (`applyDamageWithAllyResistanceInner`, ~1403; add the import beside `allyResistanceEffectSource`, ~96)
- Modify: `scripts/combat-leaves-2.mjs` (`applyDamageWithAllyResistance`, ~907)
- Modify: `scripts/combat-leaves-3.mjs` (`applyDamageWithProtection`, ~985)
- Test: `tests/npc-reactions-ally.test.mjs`, `tests/npc-ally-protection.test.mjs` (or the new `tests/ally-fixed-reduction.test.mjs`)

**Interfaces:**
- Consumes: `allocateReduction` (Task 1); `damageAmountsOf` (`triggering-damage-type.mjs`, imports only `npc-prose-table.mjs` and `linked-effect.mjs`, so no new cycle).
- Produces: `allyResistanceEffectSource(resistance, label = "Ally protection", typed = {})`; `applyDamageWithAllyResistanceInner(actor, args, resistance, reduction = 0)`; `applyDamageWithAllyResistance(actor, args, resistance, reduction = 0)`; `applyDamageWithProtection` passes `protection?.reduction ?? 0`.

- [ ] **Step 1: Write the failing tests.**
  - Effect source: `allyResistanceEffectSource(7)` still equals the one all-damage rule (the existing assertion stays). `allyResistanceEffectSource(7, "x", { fire: 16, cold: 2 })` has rules `[all-damage 7, Resistance fire 16, Resistance cold 2]` in that order. `allyResistanceEffectSource(0, "x", { fire: 16 })` has only the fire rule. A typed value of 0 or `NaN` writes no rule.
  - Funnel, with a stub actor recording the created item and calling `applyDamage`: 20 fire + 5 cold at reduction 16 creates one effect whose rules are exactly `[Resistance fire 16]`, applies the damage once, and deletes the effect after. Give the roll the live shape (a getter `instances` returning objects with `.type` and `.total`) in this case, and the plain-object shape in a second case with the same result.
  - Reduction 30 on the same hit: rules `[fire 20, cold 5]`.
  - Two fire instances (3 and 4) at reduction 5: rules `[Resistance fire 5]`.
  - A numeric `args.damage` (12) at reduction 5, and a roll whose `instances` getter throws: the effect carries `all-damage 5` and no typed rule.
  - Resistance 7 (champion) plus reduction 16 on 20 fire: rules `[all-damage 7, fire 16]`.
  - Reduction 0, `-2`, `NaN` and resistance 0: no item is created and `applyDamage` runs once. A `createEmbeddedDocuments` that throws: `applyDamage` still runs once with the original args.
  - `applyDamageWithProtection(actor, args, { reduction: 16 })` reaches the effect (the funnel passes it through); `{ negate: true }` still skips the damage; `{ resistance: 7 }` alone behaves as before.
- [ ] **Step 2: Run to verify it fails.** Run: `npx vitest run tests/npc-reactions-ally.test.mjs tests/npc-ally-protection.test.mjs` (plus the new file if made). Expected: the new cases FAIL.
- [ ] **Step 3: Implement.**
  - `allyResistanceEffectSource`: write the all-damage rule when `resistance > 0` or when `typed` is empty (the existing shape for current callers), then one `Resistance` rule per typed entry with a finite value above 0.
  - `applyDamageWithAllyResistanceInner`: `amounts = damageAmountsOf(args.damage)`; `typed = allocateReduction(reduction, amounts)`. When `reduction > 0` and `amounts` is empty (numeric damage or an unreadable roll), `resistance = Math.max(resistance || 0, reduction)` instead, because that hit is one instance. When `!resistance` and `typed` is empty, return `actor.applyDamage(args)` as today. Pass `typed` to the effect source. The create-failure and cleanup paths are unchanged.
  - `applyDamageWithAllyResistance`: forward the fourth argument in both branches (the critical-hint wrapper keeps its shape).
  - `applyDamageWithProtection`: `applyDamageWithAllyResistance(actor, args, protection?.resistance ?? 0, protection?.reduction ?? 0)`. Update the doc comments of both functions (#4159: a fixed total, typed shares).
- [ ] **Step 4: Run to verify it passes.** Same command, plus `npx vitest run tests/shield-cantrip.test.mjs tests/ostovite-detector.test.mjs` (they call the funnel). Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4159): the ally-protection effect carries a fixed reduction as typed resistances`.

### Task 3: Defend Our Union uses the new field

**Files:**
- Modify: `scripts/reaction-intercept.mjs` (`interceptDamage`, ~789-791)
- Modify: `scripts/defend-our-union.mjs` (header, ~15)
- Modify: `docs/architecture.md` (the #4089 paragraph, line ~236), `tools/generate-architecture-graph.mjs` (`GROUPS`, beside `defend-our-union.mjs`, ~222)
- Test: `tests/defend-our-union.test.mjs`

**Interfaces:**
- Consumes: `protection.reduction` as read by `applyDamageWithProtection` (Task 2).
- Produces: `interceptDamage` sets `protection.reduction = union.reduction` (a number above 0) and leaves `protection.resistance` as the champion or NPC protector set it.

- [ ] **Step 1: Write the failing tests** in the existing seam describe:
  - Update the test "a hit on the minion companion token" to expect `out?.__allyProtection?.reduction` toBe 16 and `out?.__allyProtection?.resistance ?? 0` toBe 0.
  - Update "a miss spends the reaction" to expect `reduction ?? 0` toBe 0.
  - Replace the champion "larger of the two resistances" test: with a champion of level 5 and a union of 16, `resistance` is 7 and `reduction` is 16 (both kept, neither overwrites the other); with a union of 3 and a champion of level 16, `resistance` is 18 and `reduction` is 3. Keep the loop shape and its messages.
  - A hit with no protection and no union still returns the `adjusted` value it did before (null or the shield-block args).
  - Pipeline test through `interceptDamage` then `applyDamageWithProtection` with a stub actor: a hit of 20 fire + 5 cold (live-shape roll) and a union reduction of 16 creates an effect with rules `[Resistance fire 16]`; a critical (32) gives `[fire 20, cold 5]`.
- [ ] **Step 2: Run to verify it fails.** Run: `npx vitest run tests/defend-our-union.test.mjs`. Expected: the updated cases FAIL.
- [ ] **Step 3: Implement.**
  - In `interceptDamage`, replace the `Math.max` line with `if (union?.reduction > 0) protection.reduction = union.reduction; // #4159: a fixed total, not a per-instance resistance`, and extend the `if` on the next line with `|| protection.reduction`.
  - `defend-our-union.mjs` header: drop the "damage of several instances is reduced per instance" limit and the "applied as a resistance" wording; state that the reduction is a fixed total split into typed temporary resistances (#4159) and that a larger existing resistance of the same type is not added to.
  - `docs/architecture.md` (run the `update-architecture-docs` skill): in the #4089 paragraph change "rides the same `__allyProtection.resistance` slot" to the new `reduction` field, and add a #4159 sentence for `damage-reduction-allocation.mjs` (a leaf: imports nothing; imported by `combat-leaves.mjs` only; never imports `dungeon-combat.mjs`, #2388) and the typed shares in `allyResistanceEffectSource`. Add `"scripts/damage-reduction-allocation.mjs", // #4159` to `GROUPS` next to `defend-our-union.mjs`. Do not edit the generated Mermaid block.
- [ ] **Step 4: Run to verify it passes.** Run: `npx vitest run tests/defend-our-union.test.mjs tests/reaction-intercept-damage.test.mjs tests/reaction-intercept.test.mjs tests/npc-ally-protection.test.mjs tests/npc-ally-protection-riders.test.mjs tests/dungeon-combat-glimpse-of-redemption.test.mjs tests/combat-three-ranged-strikes.test.mjs tests/united-companion-token-seams.test.mjs`. Expected: PASS.
- [ ] **Step 5: Run the guards** through the lock: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <the architecture, module-load and import-cycle tests, plus each file from \`grep -ln readdirSync tests/*.test.mjs\`>`. Expected: PASS. No edit touches `dungeon-combat.mjs`, so no source-pin run is owed.
- [ ] **Step 6: Commit** `fix(#4159): Defend Our Union reduces the hit by one fixed total`.

## Gate

- The tests named in Task 3 Step 4 and the guards of Step 5 pass locally; `test` is green in CI.
- `docs/architecture.md` prose and `GROUPS` name the new leaf (`update-architecture-docs`).
- **Live check (ops-verifier, zz scratch scope with `noRewards` and `holdAi`, never the worker):** a scratch actor takes a 20 fire + 5 cold roll through the intercept with a reduction of 16 and loses 9 Hit Points, not 4; a reduction of 30 leaves it at 0 damage taken; the temporary effect is gone afterwards; a scratch champion's Retributive Strike alone is still per instance.
- **Deployment impact:** world reload (module scripts only).
- The PR body says "Refs #4159, #4089, stays open"; the ticket moves to `verification` after the live check.

## Self-review

- **Spec coverage:** design 1 (field) and 4 (`interceptDamage`, funnel, `adjusted` check) are Task 3 and Task 2; 2 (leaf) is Task 1; 3 (typed rules, fallback to plain `applyDamage`, unreduced on failed creation) is Task 2; 5 (other users unchanged) is the Global Constraints and the `resistance: 7` funnel case; 6 (header) is Task 3; the named limit is a Global Constraint and the champion-plus-union test; every test the spec lists has a step.
- **Plan decision beyond the spec:** a numeric damage or an unreadable roll has no per-type amounts, so the reduction becomes an all-damage resistance of that amount. The hit is one instance, so this is exact; the alternative (dropping the reduction) would lose a rule the feat grants.
- **Type consistency:** `reduction` is the one name across `protection`, `applyDamageWithAllyResistance*`, and the `typed` map is `{ [type]: share }` from `allocateReduction` to `allyResistanceEffectSource`.
- **Proportion:** three tasks, one new file; code appears only as signatures and assertions.
