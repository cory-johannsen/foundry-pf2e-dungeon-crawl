# Paired Shots Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Gunslinger wielding two loaded one-handed firearms or crossbows (one per hand) can use Paired Shots (2 actions): two ranged Strikes, one per weapon, at the same target, each at the current multiple attack penalty; when both hit the damage is combined into one instance per type so resistances and weaknesses apply once, with precision damage added only once; the activity counts as two attacks for the penalty.

**Architecture:** One new `GUNSLINGER_FEATS` entry (`kind: "pairedShots"`, text-pinned with `verifiedText`), a vocabulary branch and an executor modelled on Twin Shot Knockdown (#1879: `twinShotPair`, two Strikes by action, `executeTwoUnarmedStrikes`'s held-damage and `buildCombinedDamageRoll` combine from #1718), plus one pure helper that keeps precision damage on only one of the two combined hits.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-paired-shots-design.md`; builds on #1390/#1879 (`scripts/firearm-state.mjs`) and #1718 (`scripts/flurry-of-blows-logic.mjs`).

## Global Constraints

- The pin is the table's mechanism (`verifiedText`; not a description hash). Slug `paired-shots`, kind `pairedShots`. Pack facts, read by the planner in `feats/class/gunslinger/level-4/paired-shots.json`: type `feat`, `actionType` action, **`actions.value` 2**, trait gunslinger, level 4. Pins (verbatim from the pack text): "Make two Strikes, one with each of your two ranged weapons, each using your current multiple attack penalty.", "Both Strikes must have the same target.", "If both attacks hit, combine their damage and then add any applicable effects from both weapons.", "You add any precision damage, only once, to the attack of your choice.", "Combine the damage from both Strikes and apply resistances and weaknesses only once.", "This counts as two attacks when calculating your multiple attack penalty." The cost is read through `featActionCost(item)` (2). Its `reviewer`: "#2276 planner, read against pf2e 8.7.2 paired-shots". The audit comment in `firearm-state.mjs` (~353) that says Paired Shots is unmodelled is updated.
- Requirements and offer (re-read at execution; a pick that no longer holds returns `performed: false` and spends nothing): `twinShotPair(actor)` returns the two weapons (exactly two held, one per hand, each a loaded one-handed `isRangedFirearm`, `handsOf` 1, `handsHeldOf` 1, `ammoLoaded`, `firearmFunctional`); each weapon has a ready Strike in `actor.system.actions` (`strikeUsable(a) && a.item?.id === w.id`); the misfire rule is pinned (`misfireRulePinned()`); the target within `Math.min(maxRangeFeet(w0), maxRangeFeet(w1))` with line of sight; `actionsRemaining >= cost`. One entry per eligible foe (same cap and ordering as Twin Shot Knockdown).
- Strikes: both at `mapIncrement` (the turn's current variant), **not** `mapIncrement + 1` (Twin Shot's pattern is the opposite), each by its own action (`{ strikeAction: strikes[i] }`, two identical pistols share a slug), each spending its own ammunition and following its own misfire rule through the normal firearm Strike path. The result reports `attacks: 2` so the turn's MAP rises two steps afterwards (the same bookkeeping Twin Shot Knockdown uses for two Strikes). The second Strike is skipped only when the target is defeated by the first (as Twin Shot), and then `attacks` is 1; no combine happens.
- Damage: each Strike's damage is **held** (`extras.onDamage` returns true after pushing `{ roll, outcome }`, exactly as `executeTwoUnarmedStrikes`), then: both hit (each outcome `success` or `criticalSuccess`) -> one combined roll through `buildCombinedDamageRoll(held, { DamageRoll, targetActor, userId })` applied once with `applyDamageWithProtection` (resistances and weaknesses once to the one instance per type; both weapons' own damage dice and runes are in their held rolls, so "effects from both weapons" apply); only one hit -> that roll applies on its own as an ordinary Strike (precision kept); none -> nothing applies. Ammunition is spent either way (the Strikes were made).
- Precision once: `keepPrecisionOnce(hits, chosenIndex) => hits'` (pure, new, in `scripts/flurry-of-blows-logic.mjs` beside `combineHits`): for every hit except `chosenIndex`, each damage instance's `precision` is subtracted from its `total` and zeroed before `combineHits`; the chosen hit is untouched. The chosen hit is the critical hit when exactly one hit is a critical success (precision already doubled on it by the system), the first critical hit when both are, otherwise the first Strike. A critical hit's own doubling stays in its held roll; the combined roll is built with `degreeOfSuccess: 2` as the existing helper does, so totals are not doubled again. The card names the choice. For a human-driven Gunslinger the module has no prompt seam (these feats run only as agent candidates; a player rolls from the sheet): Task 2 Step 1 confirms by grepping the executor's callers, and if a human path exists the choice is a two-button chat card, otherwise the default rule applies and the owner-review point records it.
- The card names both weapons, each Strike's result, the combined damage, the precision choice and "resistances and weaknesses applied once".
- Left out: Ostentatious Reload (#2277), two-handed or one-weapon use.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2276, stays open"; the ticket goes to `verification` after merge. `gunslingerAuditRows` picks the entry up; update any test that counts rows.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers (Twin Shot Knockdown and the player-side Flurry). Task 1 Step 1 and Task 2 Step 1 are the worker's read-only live confirmations (the specifier asked whether the combine helpers work with ranged strike data and per-Strike critical state).

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feat | `actionType.value: "action"`, `actions.value: 2`, trait gunslinger | prepared feat item; `findGunslingerFeat` matches slug and `verifiedText` |
| held weapons | weapon `system.equipped { carryType, handsHeld }`, `system.range`, `system.ammo`, `system.usage` | prepared items; `wieldedWeapons(actor)`, `handsHeldOf(w)`; `twinShotPair` returns two items or null |
| the Strikes | n/a | StrikeData in `actor.system.actions` (`.item`, `.variants[i].roll`); two identical pistols share `slug` so Strikes are matched by `item.id` |
| held damage | n/a | `{ roll, outcome }` where `roll` is the system's `DamageRoll` (`roll.instances[i]` with `.type`, `.total`, `.componentTotal("precision")`, `.critImmuneTotal`); a critical roll's instances are already doubled |
| precision | n/a | `instance.componentTotal("precision")` Number (0 when none); doubled inside a critical roll |
| outcomes | n/a | strings `"criticalSuccess"`, `"success"`, `"failure"`, `"criticalFailure"` |
| MAP | n/a | `getAgentTurnState(combat, id).mapIncrement` Number; both Strikes use it unchanged |

Type branches: both hit vs one hit vs none; a critical on the first, the second or both; no precision vs precision on both hits; a target with a resistance or weakness to a damage type; pistol plus crossbow vs two identical pistols; a defeating first hit; a misfire on either Strike. Each is in the tests, with live-shaped `DamageRoll` instances (`componentTotal` function) beside plain-value instances.

## Review Focus

- Two identical pistols are both used, each Strike by its own action, each at the same unchanged MAP (Task 2).
- Resistance and weakness apply once to the combined damage, not once per hit (Task 2).
- Precision damage appears once in the combined damage; on a critical hit when there is one (Task 1).
- One hit applies as an ordinary Strike with its precision intact; no hit applies nothing; both ammunition spent (Task 2).
- One weapon, a two-handed weapon, an unloaded weapon or a target beyond either weapon's range is not offered (Task 1).

## Planner findings

- **The MAP differs from Twin Shot Knockdown:** Twin Shot's second Strike is one step further; Paired Shots uses the same penalty for both and counts as two attacks.
- **The player-side combine path reuses cleanly:** `executeTwoUnarmedStrikes` already holds damage through `onDamage` and applies one `buildCombinedDamageRoll`; the helpers read only `roll.instances`, so ranged `DamageRoll`s work the same; the live gate confirms with a pistol and a crossbow.
- **Precision is the new part:** `damageInstancesOf` already exposes `precision` per instance, and `combineHits` sums it; the plan adds `keepPrecisionOnce` so the sum has one weapon's precision.
- **No human prompt seam is expected:** these feats run as agent candidates; the default rule (critical hit, else the first Strike) is the module's choice, flagged to the owner.

---

### Task 1: The entry, the offering and `keepPrecisionOnce`

**Files:**
- Modify: `scripts/firearm-state.mjs` (`GUNSLINGER_FEATS` entry, the audit comment), `scripts/flurry-of-blows-logic.mjs` (`keepPrecisionOnce`, `choosePrecisionHit`), `scripts/dungeon-combat.mjs` (vocabulary branch beside `twinShotKnockdown` ~11507)
- Test: `tests/firearm-state.test.mjs`, `tests/flurry-of-blows-logic.test.mjs`, the vocabulary test file (name the real files in the PR)

**Interfaces:**
- Produces: vocabulary entries `gunslinger:paired-shots:<weaponA>+<weaponB>:<targetId>`; `keepPrecisionOnce(hits, chosenIndex) => hits'` (`hits` are arrays of `{ type, total, precision?, splash?, persistent? }` as `combineHits` takes); `choosePrecisionHit(outcomes) => 0 | 1` (the critical hit when exactly one is critical, the first critical when both are, else 0).

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** on the live world print a Gunslinger's two held pistols (`wieldedWeapons`, `twinShotPair`), their Strikes (`item.id`, `slug`) and a damage roll's `instances[i].componentTotal("precision")`; record on the ticket.
- [x] **Step 2: Write the failing tests:** the table has the entry with the six pins and a drifted text disables it; two loaded one-handed pistols (and a pistol plus a crossbow) with a foe in range of both is offered at cost 2 (from the item); not offered with one weapon, a two-handed weapon, an unloaded weapon, a jammed weapon, three held weapons, the foe beyond the shorter range, an unpinned misfire rule or too few actions; other Gunslinger kinds unchanged; `keepPrecisionOnce` leaves the chosen hit and removes the other's precision from its total; `choosePrecisionHit` returns the critical one, the first critical, else 0. Fixtures carry live-shaped weapons and `DamageRoll` instances beside plain values.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/firearm-state.test.mjs tests/flurry-of-blows-logic.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2276): Paired Shots entry, offering and precision-once helper`.

---

### Task 2: The two Strikes and the combined damage, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`pairedShots` branch beside `twinShotKnockdown` ~31019 in the Gunslinger executor), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-paired-shots.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: the `pairedShots` execution: `{ performed, attacks, strikeRecords, results }` (same shape as Twin Shot Knockdown).

- [x] (done by grep: the only caller is executeFeatCandidate, an agent path; no human path, no card needed; live part left to the ops-verifier) **Step 1 (live gate, worker, read-only):** list the callers of the Gunslinger executor and confirm none is a human-driven path (grep `agentControlled`); record on the ticket. If one exists, add the two-button precision card there and test it.
- [x] **Step 2: Write the failing tests:** both Strikes are made with different weapons (and with two identical pistols, each by `item.id`) at the same `mapIncrement`, the turn's MAP rises two steps, `attacks` is 2; both hit: one combined damage application with one instance per type, a 5 fire resistance subtracted once (not twice), precision present once, on the critical hit when there is one; one hit: that Strike's own damage applies with its precision; both miss: no damage and both ammunition spent; a defeating first hit skips the second (`attacks` 1); a misfire on either Strike follows the normal rule; the card names both weapons, results, the precision choice and the once-only resistance; a pick that no longer holds returns `performed: false` and spends nothing; Twin Shot Knockdown and the other kinds unchanged. Fixtures use live shapes.
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement.** Run `update-architecture-docs` (expected no change: no new file or import; confirm with `git diff --stat`).
- [x] (skipped: versions are assigned at merge; no full suite) **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/firearm-state.test.mjs tests/flurry-of-blows-logic.test.mjs tests/dungeon-combat-paired-shots.test.mjs` plus the Twin Shot Knockdown and player-side Flurry tests (name the real files); PASS; one full suite on the branch before the PR.
- [x] **Step 6: Commit** `feat(#2276): Paired Shots (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2276, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected; Task 2 confirms with `update-architecture-docs`.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Gunslinger with two loaded pistols uses Paired Shots on a fire-resistant foe: two Strikes at the same penalty, one combined damage application with the resistance subtracted once and the precision damage added once, ammunition spent in both pistols, and the next attack at the penalty two steps higher.
- **Owner-review points:** (1) the precision choice favours a critical hit, otherwise the first Strike, because the module has no prompt seam for a player Gunslinger; (2) the combine helpers are the player-side Flurry's, reused on ranged `DamageRoll`s (live gate); (3) a defeating first hit skips the second Strike, as Twin Shot Knockdown does.
