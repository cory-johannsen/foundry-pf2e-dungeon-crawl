# Energy Ward (Monster) Triggering Damage Type Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Facetbound Cascader's Energy Ward becomes a hash-pinned `damageIncoming` reaction row whose ChoiceSet value is derived from the incoming roll's damage type, created before the hit so the resistance applies to that hit, with cold applied at combat start.

**Architecture:** A new pure leaf `scripts/triggering-damage-type.mjs` (`triggeringEnergyType(damageTypes, allowed, amounts)`). A reviewed row in `scripts/npc-reaction-overrides.mjs` (the hash-pinned override table, #961; entries pinned by `descriptionHash` from `npc-prose-table.mjs`) on trigger `damageIncoming` (`npc-reactions.mjs:52`; collected by `collectDefensiveReactionOptions`, `dungeon-combat.mjs:4392`/:4621, `reaction-intercept.mjs:737`) with a new closed effect kind `resistTriggeringType`. The effect is created from `bestiary-effects/effect-energy-ward` before damage is applied (the Shield Block ordering), the pick baked into the rule's `selection` (#991 mechanism), any earlier Energy Ward effect deleted first.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-triggering-damage-type-energy-ward-design.md` (Refs #3336, #3214, #3337, #991).

**Depends on:** nothing unmerged.

## Global Constraints

- **Text (pf2e 8.7.2):** Energy Ward belongs to one creature, the Facetbound Cascader (level 16, Blood Lords). Reaction: "Trigger: The facetbound cascader would take acid, cold, electricity, fire, or poison damage. Effect: The cascader gains resistance 15 to the triggering damage, replacing any other resistance gained from this ability. Most facetbound cascaders begin combat with resistance 15 to cold." `bestiary-effects/effect-energy-ward`: one ChoiceSet (acid, cold, electricity, fire, poison), a `Resistance` of 15 to the chosen type, 4d10 extra damage of that type on its Strikes (the effect's own `DamageDice`: build nothing for it). The sorcerer feat of the same name is #3337 (different source).
- **Row:** pinned by `descriptionHash` (14 hex; computed by a throwaway script from the pack text, never typed); lists the five allowed types and resistance 15; offered only when one of the five is on the incoming roll; one reaction per round as for every reaction row; a changed description disables the row.
- **Derived choice:** the allowed type present on the roll; with several, the larger damage amount, ties by the order in the text; an allowed type plus a non-listed one (fire plus slashing) picks the allowed one (the specifier's call, flagged for the owner; RAW says only "the triggering damage").
- **Ordering:** effect created BEFORE damage applies so the very hit is resisted; earlier Energy Ward effect deleted first. Start of combat: the Cascader begins with the effect set to cold via the combat-start step for hash-pinned self-effects (Task 1 finds its registration).
- **Unlinked tokens:** a flag/effect change on an unlinked token's synthetic actor uses the empty-form write, never `actor.unsetFlag`.
- **Left out:** the sorcerer feat (#3337); other creatures that may gain the effect from another source. `dungeon-combat.mjs` is frozen (#2388): the row and leaf live outside it; no edit expected. Agents never bump `module.json`.
- Architecture impact: new leaf; refresh `docs/architecture.md` (`update-architecture-docs`). Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| incoming damage | `damageTypes` (array of type names from `damageTypesOf`/`damageRollTypes`) plus amounts, passed in the `damageIncoming` context beside `incomingDamage` | reaction-intercept.mjs:737; Task 1 (amounts are not in the context today: confirm) |
| effect | bestiary effect item with a ChoiceSet rule whose `selection`/flag stores the type | Task 1 |
| resistance on the hit | the effect exists on the target before `applyDamage` runs | Task 1 |

## Review Focus

- A fire hit creates the effect set to fire and the hit is reduced by 15; a following cold hit replaces it (one effect only).
- A slashing-only hit does not offer the reaction; fire plus poison picks the larger amount; fire plus slashing picks fire.
- Combat start applies cold; a changed description disables the row; a second reaction in the same round is refused.
- Other creatures' reactions, Shield Block ordering and the override table's existing entries are unchanged.

## File Structure

- Create `scripts/triggering-damage-type.mjs`, `tests/triggering-damage-type.test.mjs`.
- Modify `scripts/npc-reaction-overrides.mjs` (the row), the closed effect-kind executor (Task 1 names the file), the `damageIncoming` context (amounts), the combat-start self-effect step, `docs/architecture.md`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Confirm `damageIncoming` hands the roll's damage types AND amounts in the live shape (amounts may need adding to the context), that creating the effect there lets the resistance reach the same hit, how an override entry is registered (`findReactionOverride`, the `effect.shape` kinds) and how the combat-start hash-pinned self-effect step is registered; compute the row's `descriptionHash` from the pack text.

### Task 2: The leaf, the row and the executor

**Files:** create the leaf and test; modify the files above.

**Interfaces:**
- Produces: `triggeringEnergyType(damageTypes: string[], allowed: string[], amounts: Record<string, number>): string | null`; effect kind `resistTriggeringType { allowed, resistance }`.

- [ ] **Step 1: Write the failing tests** (a live Cascader NPC with the real ability and effect items, real damage rolls through `applyDamage`): the Review Focus lines; `triggeringEnergyType` unit cases (single, tie, mixed, none).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/triggering-damage-type.test.mjs` (plus `grep -ln "npc-reaction-overrides\|collectDefensiveReactionOptions" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the leaf, the row, the `resistTriggeringType` executor (delete earlier ward, create the effect with the baked selection) and the combat-start cold application.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test, `tests/combat-module-cycles.test.mjs`, the source-pin tests only if `dungeon-combat.mjs` was touched, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf and importers, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Cascader starts combat with cold resistance, takes a scratch fire hit and shows the effect set to fire and the damage reduced by 15.
- [ ] **Step 7: Commit** `git commit -m "feat(#3336): Energy Ward resists the triggering damage type"`.

## Gate

- Targeted tests, the module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the row and kind (Task 2); the derived choice and tie rule (Task 2); effect before the hit and replacement (Task 2); cold at combat start (Task 2); the six spec tests (Task 2); Task 1's reads.
- Found beyond the spec: the `damageIncoming` context carries `damageTypes` and `incomingDamage` (a total) but no per-type amounts, so the larger-amount tie rule needs amounts added to the context (Task 1 confirms); the executor must tolerate an unlinked token's synthetic actor.
- Left to code reads at implementation: Task 1's context shape, registration points and hash.
- Types: `triggeringEnergyType`, `resistTriggeringType` named the same in every task.
