# Penetrating Fire Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Gunslinger with a loaded firearm or crossbow can use Penetrating Fire (2 actions): one ranged Strike, one attack roll compared against two foes' ACs (each its own degree), the nearer foe's lesser cover ignored for the farther, damage rolled once and applied to each foe hit (doubled on that foe's critical hit), counting as two attacks for the multiple attack penalty.

**Architecture:** One new `GUNSLINGER_FEATS` entry (`kind: "penetratingFire"`, text-pinned with `verifiedText`); a pure pair finder `penetratingFirePairs(...)` in `scripts/firearm-state.mjs` fed by `coverBetween`; an executor modelled on the module's own one-roll-many-ACs path `executeSingleRollMultiAC` (#933), made for a character Strike, with a `withCoverBonus` option that drops the nearer foe's lesser cover for the farther target.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-penetrating-fire-design.md`; builds on #1390/#1879 (`scripts/firearm-state.mjs`), `scripts/cover-calc.mjs` (`coverBetween`) and `executeSingleRollMultiAC` in `scripts/dungeon-combat.mjs` (~21744).

## Global Constraints

- The pin is the table's mechanism (`verifiedText`; not a description hash). Slug `penetrating-fire`, kind `penetratingFire`. Pack facts, read by the planner in `feats/class/gunslinger/level-10/penetrating-fire.json`: type `feat`, `actionType` action, **`actions.value` 2**, trait gunslinger (no flourish, so no one-flourish gate), level 10. Pins (verbatim): "You're wielding a loaded firearm or crossbow.", "Choose two targets, one of which would give the other lesser cover against your ranged attacks.", "Make a single ranged Strike with the required weapon against both targets.", "This attack ignores any lesser cover the nearer target provides the other.", "Roll damage only once and apply it to each creature you hit.", "counts as two attacks for your multiple attack penalty". Cost through `featActionCost(item)` (2). `reviewer`: "#2283 planner, read against pf2e 8.7.2 penetrating-fire". The audit comment in `firearm-state.mjs` naming Penetrating Fire as unmodelled is updated.
- **Offer (re-read at execution; a pick that no longer holds returns `performed: false`, nothing spent):** a wielded loaded ranged firearm or crossbow (`isRangedFirearm`, `firearmFunctional`, `ammoLoaded`, `misfireRulePinned()`, as the other shot feats); `actionsRemaining >= 2`; and at least one qualifying pair.
- **The pair (pure):** `penetratingFirePairs({ attackerCell, foes, coverFor, maxRangeFeet, distanceFeet }) => [{ nearId, farId, value }]`: foes are living opponents with line of effect; for each ordered pair (near, far) with `distanceFeet(attacker, near) < distanceFeet(attacker, far)`, both within `maxRangeFeet`, `coverFor(far)` (`coverBetween` with the real `creatures` list) is exactly `lesser` **and its source is `creature` caused by the near foe** (`coverBetween` returns only a level and source, so the finder re-runs it with the creatures list **minus the near foe** and requires the level to drop below `lesser`: that proves the near foe is the one giving the lesser cover); a far foe that also has standard or greater cover from a wall or item is **not** a pair (this attack only ignores lesser cover, so the far foe would still have standard cover; the plan offers the pair anyway when the remaining cover without the near foe is `none`, and not otherwise, so the spec's "other cover still applies" is honoured by the roll, not by silently dropping the pair; see Task 1 tests). `value` = sum of the module's existing foe values (`targetValue`-style scorer the Gunslinger entries already use; the worker names it). One candidate per pair, ranked by `value`, capped by `GUNSLINGER_VOCABULARY_CAP`.
- **Ignoring the lesser cover:** `withCoverBonus(combat, attacker, target, roll, { ignoreCreatureIds })` (~15302) gains an optional `ignoreCreatureIds: Set<string>`; `coverInputFor(combat, attacker, target, { ignoreCreatureIds })` (~15236) skips those tokens when building `creatures`, so a wall or cover item between still counts. Only the near foe is ignored, and only for the far target.
- **One roll, two ACs:** model on `executeSingleRollMultiAC`: the primary (the **near** target) goes through `rollAndApplyStrikeAtVariant(combat, combatant, primary, strikeSlug, mapIncrement, { report })` which sets `report.attackRoll`; the far target's degree is `degreeOfSuccess(total, ac, naturalD20(roll))` (`scripts/npc-reactions.mjs`) with `ac` = the far target's AC **plus the cover it still has** (the existing cover effect mechanism: the far target's cover bonus from `coverBetween` with the near foe ignored is added to its AC for the comparison; the near target's own cover is applied by the normal Strike path). Natural 20 and 1 shift degrees as `degreeOfSuccess` does. **A misfire** (natural 1 on a firearm, `#1390` misfire code in the Strike path) applies to the whole attack: when the primary's Strike reports a misfire, the far target gets no damage and the card says so.
- **Damage once:** the damage is rolled **once** (not per target as `executeSingleRollMultiAC` does, whose card admits "RAW: once for all"): roll through the Strike's damage path once for the primary's outcome (`rollStrikeDamage(action, { target, outcome, createMessage: true })`), keep the **uncritical base** `DamageRoll`, and apply it to each foe hit: a foe hit normally takes the base roll, a foe the roll critically hits takes `doubleOnCrit(roll, "criticalSuccess", target.actor)` (`scripts/npc-move-trailing.mjs` ~115, the module's existing crit doubling) of the **same** dice, with `target.actor.applyDamage({ damage, token, outcome })`, so resistances and weaknesses apply per target through the system. Worker confirms in Task 2 Step 1 how the Strike path exposes the un-doubled roll; if it only returns the already-doubled roll for a primary crit, the plan's fallback is to roll the damage formula once through `rollStrikeDamageOverride` and apply the per-target doubling. After each application `applyDefeatIfReducedToZero(target)`. Owner-review point (spec): per-target crit doubling follows `doubleOnCrit`.
- **MAP and ammunition:** the Strike uses the current `mapIncrement` once; it counts as two attacks, so after it `mapIncrement` rises **two steps** (`attacks: 2` in the executor's return, as Paired Shots/Twin Shot do); one round is spent as the Strike path already does, once.
- The card: both targets, the one roll total, each target's degree, the damage each took.
- Left out: a player prompt (players roll from the sheet), a pair where no foe gives lesser cover (not offered).
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2283, stays open"; the ticket goes to `verification` after merge. `gunslingerAuditRows` picks the entry up; update any test that counts rows.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers. Task 1 Step 1 and Task 2 Step 1 are the worker's read-only live confirmations.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feat | `actionType.value: "action"`, `actions.value: 2` | prepared feat item |
| cover input | n/a | `coverInputFor(combat, attacker, target)`: cells `{ gx, gy, id, size }`, `creatures` with `cells`, `coverCells`, `targetEffectLevel`, `lineBlocked` from live tokens |
| AC | `system.attributes.ac.value` | `actor.armorClass.value` (prepared Statistic) or `system.attributes.ac.value`, as `executeSingleRollMultiAC` reads it |
| attack roll | n/a | `report.attackRoll` = the chat message's first `Roll` (`rolls[0]`), `.total`, d20 via `naturalD20(roll)` |
| damage | n/a | `DamageRoll` from `rollStrikeDamage`; `doubleOnCrit(roll, outcome, actor)` returns a new roll; `actor.applyDamage({ damage, token, outcome })` applies with resistances |
| firearm state | n/a | `isRangedFirearm`, `ammoLoaded`, `firearmFunctional` read prepared items as the other Gunslinger entries do |

Type branches: a pair with a wall behind the near foe vs none; the near foe giving lesser vs standard (large creature) cover; each degree on each target; a natural 20 or 1; a misfire; a miss on both; a crit on one and a hit on the other; resistances per target. Each is in the tests, with live-shaped cover inputs beside plain cells.

## Review Focus

- The far foe's cover from the near foe is ignored but a wall or cover item between still applies (Task 1 and Task 2).
- Damage is rolled once, a crit foe takes the doubled same roll and a normal hit the base roll, with per-target resistances (Task 2).
- The Strike counts as two attacks: MAP rises two steps, one round is spent, a misfire is for the whole attack (Task 2).
- A pair is offered only with a real lesser-cover relation, both in range (Task 1).

## Planner findings

- **The module already has the one-roll-many-ACs path** (`executeSingleRollMultiAC`, #933), but it rolls damage per target and is NPC-only; this plan copies its degree logic and rolls damage once as the feat text requires.
- **`coverBetween` returns a level, not a source foe,** so "which foe gives the lesser cover" is found by re-running it without the near foe; `withCoverBonus` needs an `ignoreCreatureIds` option so the far foe's cover from the near foe is dropped for this attack.
- **The far target's other cover still applies,** so its AC for the comparison is its AC plus the remaining cover bonus.
- **No flourish trait,** so the one-flourish gate does not apply.

---

### Task 1: The entry, the pair finder and the cover option

**Files:**
- Modify: `scripts/firearm-state.mjs` (`GUNSLINGER_FEATS` entry, `penetratingFirePairs`, the audit comment), `scripts/dungeon-combat.mjs` (`coverInputFor`, `withCoverBonus` option; vocabulary branch beside the shot feats ~11506)
- Test: `tests/firearm-state.test.mjs`, `tests/dungeon-combat-cover.test.mjs` (the real cover test file; name it in the PR), the vocabulary test file

**Interfaces:**
- Produces: `penetratingFirePairs(input) => [{ nearId, farId, value }]` (pure); `coverInputFor(combat, attacker, target, opts?: { ignoreCreatureIds?: Set<string> })`; `withCoverBonus(combat, attacker, target, roll, opts?)`; vocabulary entries `gunslinger:penetrating-fire:<nearId>:<farId>`.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print `coverBetween` for a Gunslinger, a near foe and a far foe in a line, with and without the near foe in `creatures`; record on the ticket.
- [ ] **Step 2: Write the failing tests:** the table has the entry with the six pins and a drifted text disables it; `penetratingFirePairs` returns a pair when the near foe gives the far foe lesser cover and the far foe has none without it, returns nothing when no foe stands between, when the cover is standard (a creature two sizes larger), when a wall also covers the far foe, when either is out of range, or when a foe is defeated; ranks by value and caps; `coverInputFor` with `ignoreCreatureIds` omits that token but keeps `coverCells`; `withCoverBonus` with the option applies no creature cover but still applies wall cover; the entry is offered at cost 2 (from the item) with a pair and a loaded ranged weapon, not without; other kinds unchanged. Fixtures carry live-shaped cover inputs beside plain cells.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/firearm-state.test.mjs` plus the cover test file: FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2283): Penetrating Fire entry, pair finder and cover option`.

---

### Task 2: The Strike, damage once, MAP, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`penetratingFire` branch in the Gunslinger executor, `executePenetratingFire`), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-penetrating-fire.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 1's pair ids and `withCoverBonus` option.
- Produces: `executePenetratingFire(combat, combatant, near, far, weapon) => Promise<{ performed, attacks: 2, results, gmLines }>` (never throws; re-reads the pick).

- [ ] **Step 1 (live gate, worker, read-only):** confirm how `rollAndApplyStrikeAtVariant` and `rollStrikeDamage` expose the un-doubled damage roll for a critical primary (see Global Constraints: fallback if not); record on the ticket.
- [ ] **Step 2: Write the failing tests:** one attack roll is compared with each foe's AC with its own degree (a hit on one, a miss on the other; a natural 20 shifts a degree); the far foe's AC includes only its remaining cover (a wall) and not the near foe's lesser cover; damage is rolled once (assert one roll call), the base roll is applied to a normally hit foe and the doubled roll to a critically hit one, with `applyDamage` called per foe hit and not for a miss; resistances are applied by the system per target (assert `applyDamage` receives the roll and token); `attacks` is 2 (MAP rises two steps) and one round is spent; a misfire applies no damage to the far foe and the card says so; a pick that no longer holds returns `performed: false` and spends nothing; a defeated foe at execution is skipped. Fixtures use live shapes.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/dungeon-combat-penetrating-fire.test.mjs` FAIL.
- [ ] **Step 4: Implement.** Run `update-architecture-docs` (expected no change: no new file; confirm with `git diff --stat`).
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/firearm-state.test.mjs tests/dungeon-combat-penetrating-fire.test.mjs` plus the cover, Twin Shot and `executeSingleRollMultiAC` tests (name the real files); PASS; one full suite on the branch before the PR.
- [ ] **Step 6: Commit** `feat(#2283): Penetrating Fire (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2283, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected; Task 2 confirms with `update-architecture-docs`.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Gunslinger with a loaded pistol, two foes in a line (the near one giving the far one lesser cover): the pair is offered; one attack roll is shown, each foe gets its own degree; damage is rolled once and applied to each foe hit, doubled on a critical hit; the next Strike carries two steps of MAP; with a wall behind the near foe the far foe keeps its wall cover.
- **Owner-review points:** (1) per-target crit doubling follows the module's `doubleOnCrit` (spec); (2) damage is rolled once, unlike the existing NPC multi-AC path; (3) a pair is offered only when the near foe is the sole source of the far foe's cover (a far foe with wall cover as well is still offered, its wall cover kept in its AC).
