# Consume Death Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Vrolikai, Ziberae and Nabasu use Consume Death: the target saves Fortitude against the creature's own Death-Stealing Gaze; a failure raises a Drained that this creature's gaze applied (by 1, by 2 on a critical failure, to a maximum of Drained 4) and gives the user 10 temporary HP; the target is then immune until the user's next turn; a Nabasu critical success costs it 4d6 mental damage.

**Architecture:** Two reviewed entries (Vrolikai/Ziberae text, Nabasu text) in the aura-linked table (`scripts/npc-aura-linked-abilities.mjs`, executed by `executeAuraLinkedAbility`-family code in `scripts/dungeon-combat.mjs` ~`:25440`), `siblingSave: true` for the DC. A new descriptor field `raise` and a new per-block field `selfEffects` extend the table and its executor; a module flag `sourceActorId` on each Drained the gaze creates makes "already drained by the gaze" checkable.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-consume-death-design.md` (#1784; tracker #1773)

## Global Constraints

- Entries (each pinned by `verifiedText`, creature text kept verbatim): one for the Vrolikai and Ziberae text (identical, including its "vrolikai" wording; `creatures: ["Vrolikai", "Ziberae"]`), one for the Nabasu (`creatures: ["Nabasu"]`). Name `Consume Death`, save `fortitude`, 1 action, `siblingSave: true` (DC read from the creature's own `Death-Stealing Gaze` item, `siblingNameFromText` yields "death-stealing gaze"), `immuneUntil: "untilSourceNextTurn"`, range 30 ft (`shape: { rangeFeet: 30 }`), `targetFilter: { requiresSight: true }`. Read each real text from the installed packs (compendium, not the prose-audit excerpts) and copy the `verifiedText` strings from them.
- `raise: { slug: "drained", sourceFlag: true, max: 4, failure: 1, criticalFailure: 2 }`. Result for a failed save: target has no gaze-flagged Drained -> Drained `failure` (1) / `criticalFailure` (2) (a Drained from another source of equal or higher value is not lowered and not raised: PF2e takes the higher value, `applyNpcAbilityCondition` never lowers); target has a Drained flagged by THIS creature at value v -> `min(max, v + failure)` / `min(max, v + criticalFailure)`. Success and critical success never affect the target. The critical-failure "+2" is the specifier's reading of "As failure, but the creature increases the amount of drain by 2" and is flagged for owner review in the entry's `review` text and the PR.
- Riders: on failure and critical failure the user gains 10 temporary HP, never lowering existing temp HP (larger of the two). On a Nabasu critical success the user takes `4d6` mental damage through the module's damage path (`actor.applyDamage` then `applyDefeatIfReducedToZero`). The item's "disrupted" wording is a `gmNote`, not enforced.
- Foundry 14 only. Deployment impact: none. Architecture impact: none expected (no new files or import edges); Task 4 still runs `update-architecture-docs` only if an import edge is added. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **Plan-time check: the module records no per-creature source today.** `tagConditionSource` (`dungeon-combat.mjs:25096`) flags a created condition with `sourceFamily` only (a string such as `petrifyingGaze`, `GAZE_FAMILY`), set by `applyNpcAbilityCondition` only when the condition entry carries `sourceFamily` and only on a condition the call itself created. Nothing in `scripts/`, `data/` or `tools/` mentions Death-Stealing Gaze, so no Drained is tagged today. The plan adds the flag where Drained is applied (Task 1): `sourceFamily: "deathStealingGaze"` plus a new `sourceActorId` flag (the applying creature's actor id), written by `tagConditionSource(item, sourceFamily, sourceActorId)`; `applyConditionWithReactions` (`:13088`, which knows `source`) passes `source.actor.id` through to `applyNpcAbilityCondition` only for a condition entry that carries a `sourceFamily` (every other condition is unchanged).
- **Both producers of the gaze's Drained must tag it.** (a) Consume Death itself, through the entry's `cond("drained", n, null, "deathStealingGaze")` (the `cond` helper's fourth argument already carries `sourceFamily`); (b) the Death-Stealing Gaze aura's own failed save, applied by the aura-save path. Task 1 locates where aura saves apply their condition (it is not in the aura-linked table; read `scripts/aura-linked-save.mjs`, `scripts/aura-overlay.mjs` and the aura executor in `dungeon-combat.mjs` that calls `applyConditionWithReactions` with `source`) and adds the same tag when the aura item's slug is `death-stealing-gaze`. If that path cannot carry a family tag, the spec's fallback applies and the PR says so: the raise treats ANY Drained on the target as this gaze's only when it carries no other module `sourceFamily` or `sourceActorId` flag (and never one flagged by a different creature).
- **Existing value is raised by the helper, not by Foundry.** `applyNpcAbilityCondition(actor, { slug, value })` applies "the higher value" (never adds). So `raise` computes the new absolute value and the block's drained `value` is replaced with it before `applyNpcAbilityDegree` runs; a raise of an existing flagged Drained keeps its flag (the item is the same, never retro-tagged, which is correct since it was already flagged).
- **Self effects need a new block field.** `applyNpcAbilityDegree` (`:25186`) acts on the target; the aura-linked loop (`:25477-25540`) is the only caller path for this family. Blocks gain an optional `selfEffects: [{ kind: "tempHp", amount } | { kind: "selfDamage", formula, damageType }]`, applied to `combatant` after the target's block. `degree()` (the table's block helper) gains a `selfEffects` option; `resolveBlockDurations` and `pickBlock` must pass the field through (Task 2 tests it). A `none: true` block still carries `selfEffects` (the Nabasu's critical success has no target effect but a self cost).
- **Temp HP rule.** The module's larger-of write at `dungeon-combat.mjs` (`system.attributes.hp.temp`, near `:18836`) is reused through a small pure helper `largerTempHp(existing, amount)` added in `scripts/aura-linked-save.mjs`; if the corpse-family plan (#1685) has already merged its own helper, the worker uses that one instead and does not duplicate it.
- **Audit fixtures.** The two rows are in the prose long-tail audit as `Consume Death:05324007d5ec35` (Vrolikai) and `Consume Death:0ce3edd97cdee0` (Nabasu), owner #1784 (`tools/audit-prose-long-tail.mjs:53-54`); the Ziberae shares the Vrolikai hash. They move to the aura-linked family; `auraLinkedAuditRows` needs `creatures` set explicitly on both entries (it falls back to a positional `CREATURES[i]` otherwise).

## Review Focus

- A fresh target: Drained 1 on a failure, Drained 2 on a critical failure; success and critical success leave it unchanged.
- A target Drained 1 by this creature's gaze: failure -> 2, critical failure -> 3; at Drained 3 a critical failure -> 4, at Drained 4 never above 4.
- A target Drained 2 by a different source (a vampire, a spell): not raised (a failure leaves it at 2; a critical failure leaves it at 2; no gaze flag is added to it); a Drained flagged by a different creature of the same family is not raised by this one.
- Temp HP: +10 on failure and critical failure, none on success or critical success; an existing 15 temp HP stays 15.
- Immunity: a second Consume Death at the same target in the same round does nothing (immune until the user's next turn), including after a successful save.
- Nabasu critical success: 4d6 mental damage to the Nabasu, applied once, may defeat it cleanly; the Vrolikai and Ziberae critical success deal no damage to themselves.
- A changed compendium text disables only that entry; the target already dead or the source defeated mid-ability does not throw.

---

### Task 1: Source tag on the gaze's Drained

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`tagConditionSource`, `applyNpcAbilityCondition`, `applyConditionWithReactions`, and the aura-save condition path found in Step 3), `scripts/npc-aura-linked-abilities.mjs` (export `DEATH_GAZE_FAMILY = "deathStealingGaze"` beside `GAZE_FAMILY`)
- Test: `tests/dungeon-combat-condition-source.test.mjs` (new)

**Interfaces:**
- Produces: `tagConditionSource(item, sourceFamily, sourceActorId = null)` writing `flags.pf2e-dungeon-crawl.sourceFamily` and, when given, `sourceActorId`; `applyNpcAbilityCondition(actor, { slug, value, sourceFamily = null, sourceActorId = null })`; `applyConditionWithReactions` forwards `source.actor.id` as `sourceActorId` only when `condition.sourceFamily` is set; `sourceActorOf(conditionItem): string | null` and `sourceFamilyOf(conditionItem): string | null` (pure readers, exported from `scripts/aura-linked-save.mjs`).

- [ ] **Step 1: Write failing tests:** a condition entry with `sourceFamily` applied with `source` gets both flags; one without `sourceFamily` gets neither (the Petrifying Gaze tag test and every other condition test stay green); a raised existing condition is not retro-tagged; `sourceActorOf` and `sourceFamilyOf` on items with and without flags.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-condition-source.test.mjs tests/aura-linked-save.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers and the forwarding, then locate the Death-Stealing Gaze aura's own condition application (see Planner findings) and tag its Drained with `sourceFamily: DEATH_GAZE_FAMILY` and the aura source's actor id; add a test that a failed aura save tags the Drained. If it cannot be tagged, record the fallback in the entry's `review` text (Task 3) and in the PR.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-aura*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1784: tag the gaze's conditions with their source creature`.

### Task 2: `raise` and `selfEffects` in the aura-linked executor

**Files:**
- Modify: `scripts/aura-linked-save.mjs` (`raisedValue`, `largerTempHp`, `resolveBlockDurations`/`pickBlock` pass `selfEffects` through), `scripts/npc-aura-linked-abilities.mjs` (`degree()` takes `selfEffects`), `scripts/dungeon-combat.mjs` (the aura-linked loop applies `raise` before `applyNpcAbilityDegree` and `selfEffects` after it)
- Test: `tests/aura-linked-save.test.mjs` (extend), `tests/dungeon-combat-aura-linked-raise.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1's `sourceActorOf`, `sourceFamilyOf`.
- Produces: `raisedValue({ existing: { value, sourceFamily, sourceActorId } | null, sourceActorId, family, degree, raise }): number | null` (null for success degrees; for a failure/critical failure: no existing flagged by this creature and family -> `raise.failure` / `raise.criticalFailure`; else `min(raise.max, existing.value + increment)`); `largerTempHp(existing, amount): number`; `selfEffects` block field shape `{ kind: "tempHp", amount: number } | { kind: "selfDamage", formula: string, damageType: string }`; the loop replaces the block's drained condition `value` with `raisedValue(...)` when `descriptor.raise` is set, then applies each self effect to `combatant` (temp HP through `actor.update({ "system.attributes.hp.temp": largerTempHp(...) })`; self damage through a `DamageRoll`, `actor.applyDamage`, `applyDefeatIfReducedToZero`) and notes each on the card line.

- [ ] **Step 1: Write failing tests:** `raisedValue` for every Review Focus value row (fresh failure 1, fresh critical failure 2, flagged 1 -> 2 and 3, flagged 3 + crit -> 4, flagged 4 stays 4, another creature's flag -> not raised and returns the fresh value so the helper never lowers, success -> null); `largerTempHp(15, 10) === 15`, `largerTempHp(0, 10) === 10`; the executor applies `raise` and `selfEffects` for a stub aura-linked descriptor (temp HP on a failure, none on success; self damage on a critical success when the block carries it; `none: true` block still runs `selfEffects`); `pickBlock` and `resolveBlockDurations` keep `selfEffects`.
- [ ] **Step 2: Run** `npx vitest run tests/aura-linked-save.test.mjs tests/dungeon-combat-aura-linked-raise.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers and the loop changes. `raise` is read from `descriptor.raise` (copied through `findAuraLinkedAbility`'s `structuredClone`); an entry without it behaves exactly as before.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/npc-aura-linked*.test.mjs tests/dungeon-combat-aura-linked*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1784: aura-linked raise and self effects`.

### Task 3: The two Consume Death entries

**Files:**
- Modify: `scripts/npc-aura-linked-abilities.mjs` (two entries after the last existing one, `creatures` set), `tests/npc-aura-linked-abilities.test.mjs` (extend), `tests/fixtures/` (the three real items: Vrolikai, Ziberae, Nabasu `Consume Death` plus each creature's `Death-Stealing Gaze` item)

**Interfaces:**
- Produces: entry `{ name: "Consume Death", save: "fortitude", siblingSave: true, verifiedText: [...], creatures, descriptor: { shape: { rangeFeet: 30 }, targetFilter: { requiresSight: true }, immuneUntil: "untilSourceNextTurn", raise, degrees: { criticalSuccess, success, failure, criticalFailure } } }`, where failure = `degree([cond("drained", 1, null, DEATH_GAZE_FAMILY)], ...)` with `selfEffects: [{ kind: "tempHp", amount: 10 }]`, critical failure the same with Drained 2, success `noEffect()`, and critical success `noEffect()` for the Vrolikai/Ziberae entry and `degree([], { none: true, selfEffects: [{ kind: "selfDamage", formula: "4d6", damageType: "mental" }], gmNote: "Nabasu's Starvation Vulnerability: disrupted by the gaze being refused (not tracked)." })` for the Nabasu.

- [ ] **Step 1: Write failing tests:** each real item resolves through `findAuraLinkedAbility`/`resolveSiblingCheck` to its entry (DC from its own Death-Stealing Gaze); a one-word change to any `verifiedText` string disables that entry only; `auraLinkedAuditRows` lists the two entries with their creatures; the Vrolikai entry has no self damage block, the Nabasu has one.
- [ ] **Step 2: Run** `npx vitest run tests/npc-aura-linked-abilities.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the entries from the real item texts; the `review` text says the critical-failure "+2" is a flagged reading, and the fallback if Task 1 could not tag the aura's Drained.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1784: Consume Death entries`.

### Task 4: Audit, architecture check and release

**Files:**
- Modify: `tools/audit-prose-long-tail.mjs` (remove the two `Consume Death` owner entries), `tests/fixtures/npc-prose-long-tail-audit.json`, `tests/fixtures/npc-prose-audit.json` and the aura-linked golden (regenerate with the repo's update flags; read `tests/npc-prose-long-tail-audit.test.mjs` and `tests/npc-self-parse-coverage.test.mjs` for the exact commands), `module.json`
- Test: the audit tests above

- [ ] **Step 1: Write failing tests:** the audit classifies the two Consume Death rows as modeled aura-linked and the aura-linked count rises by two.
- [ ] **Step 2: Run** the audit tests. Expected: FAIL.
- [ ] **Step 3: Implement** the audit edits and regenerate the goldens; review the diff (only these rows and counts move). #1773's tracker keeps #1785 and #1795. If an import edge was added in Tasks 1-2, run `update-architecture-docs`. Fetch `origin/main` and bump `module.json` past the highest version there.
- [ ] **Step 4: Run** the full suite once: `npx vitest run`. Expected: PASS (later rebases run only the targeted tests).
- [ ] **Step 5: Commit** `#1784: Consume Death audit rows and version bump`. Open the PR with "Refs #1784, stays open"; the ticket moves to `verification` for a live check: a Vrolikai gazes at a target already Drained 1 by its aura and fails the Fortitude save (Drained 2, +10 temp HP), then a second use the same round is refused, and a Nabasu critical success costs it mental damage.
