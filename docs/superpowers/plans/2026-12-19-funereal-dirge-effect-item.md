# Funereal Dirge: a Degree That Grants a System Effect Item Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A reviewed save-override row can name a pack effect item to grant on a degree, and Funereal Dirge ships as the first such row.

**Architecture:** A degree in `data/npc-save-overrides.json` gains an optional `effectItem` (a compendium UUID). `applyNpcAbilityDegree` hands it to a new helper that fetches the pack effect, creates it on the target, flags it module-owned and records a tracked expiry that removes it when the degree's Frightened ends; the combat-end sweep removes it too. The system's own rule element (the predicate `item:slug:drain-life` on `saving-throw`) does the rest; the module writes no predicate or penalty numbers.

**Tech Stack:** Vitest, pf2e 8.7.2 bestiary effects, the existing save-override table and NPC-ability expiry tracking.

**Spec:** `docs/superpowers/specs/2026-12-18-funereal-dirge-design.md` (#2449, from #1613)

## Global Constraints

- Funereal Dirge (Cairn Wight): `descriptionHash` `0e271b346bdfe1`, Will DC from the item's own check (21), living creatures only, 50-foot emanation, recharge `1d4` rounds; critical success unaffected; success Frightened 1; failure Frightened 2; critical failure Frightened 2 plus `Effect: Funereal Dirge`.
- Effect UUID (read from the pf2e 8.7.2 pack file `packs/pf2e/bestiary-effects/effect-funereal-dirge.json`, `_id` 8ecPVgMeWDxc4jI4): `Compendium.pf2e.bestiary-effects.Item.8ecPVgMeWDxc4jI4`.
- The effect item is unlimited (`duration.unit: "unlimited"`, `value: -1`) with one rule: FlatModifier on `saving-throw`, type `status`, value `-2`, predicate `["item:slug:drain-life"]`.
- The module copies no penalty numbers and no predicate; it grants the pack item as is.
- No `module.json` version edits; targeted tests only; no new code in `scripts/dungeon-combat.mjs` beyond one call site.

## Live data shape (per field)

| Field | Live shape | Compendium/on-disk shape | How checked |
|---|---|---|---|
| the effect item | `fromUuid` returns a document; `doc.toObject()` is the creation data with `system.rules` an Array of rule objects, `system.duration` `{ unit, value, expiry, sustained }` | the pack JSON above | pack file read; `castBuffSpellAndApply` (`scripts/dungeon-combat.mjs` ~11329) already does `fromUuid` then `createEmbeddedDocuments("Item", [doc.toObject()])`, confirmed live there |
| the save's origin item slug | roll option `item:slug:drain-life` is added by the system for a save rolled against an item with that slug | n/a | the pack effect's own predicate; the ops-verifier confirms live (below) |
| target actor effects | `actor.itemTypes.effect` an Array of effect items with `slug`, `flags` | n/a | `scripts/clear-as-air-feat.mjs` `activeClearAsAirEffect` |
| tracked expiry entry | `{ targetId, conditionSlug, expiry: { whileCondition }, expiresAtWorldTime, source }` in `combat.flags.pf2e-dungeon-crawl.npcAbilityExpiry` | same | `recordNpcAbilityExpiry`, `removeTrackedCondition` in `scripts/combat-leaves.mjs` |

## Review Focus

- A critical failure on a target that already has the effect item (a second Dirge while the first lingers): no second copy; Frightened and the single item stay in step. Task 2.
- The UUID does not resolve (pack renamed): Frightened is still applied, the card line says the penalty needs applying by hand, nothing throws. Task 2.
- Frightened is removed by the normal decay before combat ends: the effect item goes with it. Task 3.
- The target is not living (undead, construct): no save is made at all, so no item. Task 4.
- A degree that names `effectItem` but no condition to link to is rejected by the validator. Task 1.

---

### Task 1: The `effectItem` field in the table and its schema

**Files:**
- Modify: `scripts/npc-save-overrides-table.mjs` (`degreeProblems`; add `"effectItem"` to the allowed degree keys)
- Modify: `data/schema/npc-save-overrides.schema.json` (the `degree` definition)
- Test: the validator's existing test file (`grep -ln "validateSaveOverrides\|npc-save-overrides-table" tests`), extended

**Interfaces:**
- Produces: a degree may carry `effectItem: string`, matching `^Compendium\.pf2e\.[a-z0-9-]+\.Item\.[A-Za-z0-9]{16}$`; allowed only when `none` is false and `conditions` has at least one entry (the first condition's slug is the link: the item lives while that condition does).

- [ ] **Step 1: Write failing tests:** a valid `effectItem` on a degree with a condition passes; a malformed UUID, a name-form UUID (`...Item.Effect: Funereal Dirge`), an `effectItem` with `none: true`, an `effectItem` with no condition, and a non-string each give a problem naming the degree; the schema (Ajv, as the other table tests do) accepts the valid shape and rejects an unknown degree field.
- [ ] **Step 2: Run to verify failure:** `npx vitest run <that file>`.
- [ ] **Step 3: Implement** the checks in `degreeProblems` and the schema property.
- [ ] **Step 4: Run** the same file and every test that loads the shipped table (`grep -ln "npc-save-overrides.json" tests`), expect PASS.
- [ ] **Step 5: Commit** `feat(#2449): effectItem on a save-override degree`.

### Task 2: Grant the effect item

**Files:**
- Create: `scripts/npc-degree-effect-item.mjs`
- Test: `tests/npc-degree-effect-item.test.mjs` (create)

**Interfaces:**
- Produces: `export async function grantDegreeEffectItem({ combat, combatant, item, target, degree, deps = {} }): Promise<string | null>`; `null` when `degree.effectItem` is absent; otherwise a short card phrase (`"Effect: Funereal Dirge"`, `"Effect: Funereal Dirge (already in place)"` or `"Effect: Funereal Dirge FAILED -- apply by hand"`). `deps = { fromUuid, recordExpiry }` over defaults (`globalThis.fromUuid`, `recordNpcAbilityExpiry`).
- Behaviour: resolve the UUID; on null or a throw return the FAILED phrase and `console.warn` with tag `#2449`; if `target.actor.itemTypes.effect` already holds an item flagged `flags["pf2e-dungeon-crawl"].npcAbilityEffectItem.uuid === degree.effectItem`, return the already-in-place phrase and create nothing; else create `doc.toObject()` with `flags["pf2e-dungeon-crawl"] = { npcAbilityEffectItem: { uuid, source: item.name }, endsWithCombat: true }` merged over existing flags (the `endsWithCombat` flag is what the combat-end sweep reads, `scripts/combat-scoped-effect.mjs endsWithCombatOnly`), then `recordExpiry(combat, { targetId: target.id, effectItemId: <created id>, conditionSlug: null, expiry: { whileCondition: degree.conditions[0].slug }, expiresAtWorldTime: null, source: item.name })`.
- Never imports `dungeon-combat.mjs` (#2388).

- [ ] **Step 1: Write failing tests:** creates the item once with the flags and records the whileCondition entry; the second call is a no-op with the already-in-place phrase; an unresolved UUID and a throwing `fromUuid` give the FAILED phrase and create nothing; a throwing `createEmbeddedDocuments` gives the FAILED phrase; no `effectItem` gives `null` without touching deps. Fixtures use the live shape: `itemTypes.effect` an Array, the doc's `toObject()` carrying `system.rules` and `system.duration { unit: "unlimited", value: -1 }` (copy from the pack JSON), and the creation data's `system.rules[0].predicate` equal to `["item:slug:drain-life"]` after the copy (the module never edits it).
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-degree-effect-item.test.mjs`.
- [ ] **Step 3: Implement** `grantDegreeEffectItem`.
- [ ] **Step 4: Run** the file, expect PASS.
- [ ] **Step 5: Commit** `feat(#2449): grant a degree's effect item`.

### Task 3: Remove it with its Frightened, and at combat end

**Files:**
- Modify: `scripts/combat-leaves.mjs` (`removeTrackedCondition`)
- Test: `tests/npc-degree-effect-item-expiry.test.mjs` (create)

**Interfaces:**
- Consumes: the tracked entry written in Task 2.
- Produces: `removeTrackedCondition(combat, entry)` also handles an entry with `effectItemId`: it deletes that item from the target's actor (`actor.items.get(id)?.delete()`, skipping a missing item without error) and returns; the `conditionSlug` early-return no longer blocks such an entry. Conditions-only entries behave exactly as before.

- [ ] **Step 1: Write failing tests:** an effect-item entry whose Frightened is gone is removed by the existing expiry pass (`combat-leaves-2.mjs` ~2700: `npcAbilityConditionExpired` then `removeTrackedCondition`) and the item is deleted; an entry whose Frightened is still on is kept; the combat-end settle (`settleNpcAbilityConditionsAtCombatEnd`) removes it when Frightened has ended, and the sweep removes a still-present item at combat end through its `endsWithCombat` flag (use the real `endsWithCombatOnly`); a missing item does not throw; an ordinary condition entry still decreases its condition and applies its `then` riders.
- [ ] **Step 2: Run to verify failure.**
- [ ] **Step 3: Implement** the branch in `removeTrackedCondition`.
- [ ] **Step 4: Run** the new file and the existing tests for expiry and settle (`grep -ln "removeTrackedCondition\|settleNpcAbilityConditionsAtCombatEnd" tests`), expect PASS.
- [ ] **Step 5: Commit** `feat(#2449): the effect item ends with its condition`.

### Task 4: Apply it from a degree; ship the row

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`applyNpcAbilityDegree`: one call after the penalties loop that pushes the helper's phrase onto `applied`)
- Modify: `data/npc-save-overrides.json` (the Funereal Dirge row)
- Modify: tests that list the deferred and shipped rows: `tests/npc-save-overrides-batch1.test.mjs` (Dirge leaves `DEFERRED`, joins `SHIPPING`; the count in the first test becomes seven), `tests/npc-ability-parse.test.mjs:445` (the Funereal Dirge case is no longer `reportOnly`: assert the override family instead), `tests/fixtures/npc-save-remainder-classes.json` and the audit fixture the way an earlier batch moved Light Pulse (`git log -S"Light Pulse" --oneline -- tests/fixtures`)
- Test: `tests/npc-funereal-dirge.test.mjs` (create)

**Interfaces:**
- Consumes: `grantDegreeEffectItem`.
- The row: key `save-override|funereal-dirge-0e271b`, name `Funereal Dirge`, save `will`, hash `0e271b346bdfe1`, descriptor `{ rechargeFormula: "1d4", shape: { areaType: "emanation", distanceFeet: 50 }, targetFilter: { excludeTraits: [], excludeNames: [], livingOnly: true }, degrees }` where criticalSuccess is `{ none: true, conditions: [], penalties: [], immuneSeconds: null }`, success `frightened 1`, failure `frightened 2`, criticalFailure `frightened 2` plus `effectItem: "Compendium.pf2e.bestiary-effects.Item.8ecPVgMeWDxc4jI4"`, all with `durationSeconds: null`, `penalties: []`, `immuneSeconds: null`; reviewer text reading the real item (list the degrees and the effect's rule); `approvedBy` the same #1613 comment URL the other rows carry; fixture `{ name, descriptionHash }`.

- [ ] **Step 1: Write failing tests** in `tests/npc-funereal-dirge.test.mjs`, using the real item text in `tests/fixtures/npc-save-ability-slice.json`: `parseSaveAbility` gives `mode: "auto"`, `family: "override"`, `save: "will"`, the item's DC 21, the emanation 50 shape, `rechargeFormula: "1d4"`, `targetFilter.livingOnly` true, and the four degrees with `effectItem` only on the critical failure (this also proves the parse path keeps the field; fix the parse path if it drops it); a living target is offered, an undead and a construct are excluded (`npcAbilityExcludesTarget`); `applyNpcAbilityDegree` with a stubbed combat on a critical failure applies Frightened 2 and calls the grant, on a failure only Frightened 2, on a success Frightened 1; the card text names the save and the penalty phrase. Mutation check: removing the `effectItem` from the row turns the critical-failure test red.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-funereal-dirge.test.mjs tests/npc-save-overrides-batch1.test.mjs`.
- [ ] **Step 3: Implement** the row and the one-line call (`const grant = await grantDegreeEffectItem({ combat, combatant, item, target, degree }); if (grant) applied.push(grant);`); update the listed tests and fixtures.
- [ ] **Step 4: Run** the two files above plus `tests/npc-ability-parse.test.mjs tests/npc-save-remainder-classes.test.mjs tests/npc-ability-overrides.test.mjs` and the `dungeon-combat` export-pin and cycle guards (`.claude/skills/extract-combat-cluster`), expect PASS.
- [ ] **Step 5: Commit** `feat(#2449): Funereal Dirge ships`.

### Task 5: Gate and PR

- [ ] **Step 1:** Targeted tests: every file named in Tasks 1 to 4 plus the whole-`scripts/` scan guards, through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`, all green.
- [ ] **Step 2:** `docs/architecture.md`: the spec says none; run the `update-architecture-docs` skill anyway because a new `scripts/` file imports `combat-leaves.mjs`, and commit the refresh in the same PR if it changes.
- [ ] **Step 3:** Open the PR, `Refs #2449, stays open` (no closing keyword), automerge with explicit `--subject/--body`, ticket to `in review` then `verification`. Deployment impact: `scripts/` and `data/` change, a world reload. The ops-verifier checks live, in the zz scratch scope: that `fromUuid("Compendium.pf2e.bestiary-effects.Item.8ecPVgMeWDxc4jI4")` resolves (read-only); then a Cairn Wight critical-failure result puts the effect on a scratch creature and a drain-life save by that creature shows the -2 status penalty while an unrelated save does not.

## Self-review

Spec design 1 (link kind) Tasks 1 and 2; 2 (the entry) Task 4; 3 (living only) Task 4 (existing filter, `livingOnly`); 4 (duration: removed with Frightened and at combat end) Tasks 2 and 3; 5 (other users) none added; 6 (display) Task 4 card phrases; 7 left out. The spec's "no predicate language" holds: the plan copies no predicate.

## Review notes

- The spec's link ("removed when the Frightened it came with is removed") is implemented as: the first condition of the degree. If a future row names an effect with several conditions, the plan's rule is the first one.
- Combat end removes the effect even if Frightened lingers past the encounter; the spec asks for exactly that.
