# Siegebreaker and Blast Tackle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Gunslinger with a kickback or scatter firearm or a two-handed crossbow can use Siegebreaker (2 actions: Stride, then a Strike against an adjacent target with extra 3d8 bludgeoning, then Immobilized with +1 circumstance AC, +2 with the parry trait, until the start of its next turn) and, at level 14, Blast Tackle (2 actions: an Athletics Grapple, and on a success an immediate Strike with extra 3d6 precision damage).

**Architecture:** Two new `GUNSLINGER_FEATS` entries (`siegebreaker`, `blastTackle`, both text-pinned with `verifiedText`); two executors in `dungeon-combat.mjs` composed from existing parts (`strideByPosture` as Sudden Charge uses it, `executeManeuverCandidate` as Entomb uses it, `rollAndApplyStrikeAtVariant`, `applyChargeExtraDamage` for the rider); a hand-built Siegebreaker effect after the model of `finalShotAftermathSource`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-siegebreaker-blast-tackle-design.md`; builds on #1390/#1879 (`scripts/firearm-state.mjs`), `executeSuddenCharge` (~29271), #1980's Entomb Grapple (`applyNpcAfterStrikeUse`, ~17863) and `scripts/npc-move-trailing.mjs` (`applyChargeExtraDamage`, `doubleOnCrit`).

## Global Constraints

- The pin is the table's mechanism (`verifiedText`; not a description hash). Pack facts, read by the planner: **Siegebreaker** is a class **action** (`actions/class/gunslinger/siegebreaker.json`, `A4L90h7FIgO5EyBx`, `actions.value` 2, trait gunslinger, no level), a class action found in `actor.itemTypes.action`, which `computeGunslingerVocabularyEntries` already iterates (`feat` and `action` item types); **Blast Tackle** is a level 14 feat (`feats/class/gunslinger/level-14/blast-tackle.json`, `r4ZVpDjX2X0yrmhw`, `actions.value` 2, trait gunslinger). Slugs `siegebreaker` and `blast-tackle`, kinds `siegebreaker` and `blastTackle`. Pins (verbatim) Siegebreaker: "Leap or Stride, then make a Strike with the required firearm or crossbow against an adjacent target." (the pack text reads "[[/act leap]] or Stride", the pin is "or Stride, then make a Strike with the required firearm or crossbow against an adjacent target."), "This Strike deals an additional 3d8 bludgeoning damage and ignores 10 points of the target's Hardness", "you become" and "Immobilized", "a +1 circumstance bonus to AC, or a +2 circumstance bonus if the chosen weapon has the parry trait", "Both effects last until the start of your next turn."; Blast Tackle: "Attempt to", "Grapple; if you're wielding your weapon in both hands, you Release one hand to do so.", "If your Grapple succeeds, you can immediately Strike the target of the Grapple with the required weapon", "This Strike deals an additional 3d6 precision damage." Cost through `featActionCost(item)` (2 each). `reviewer`: "#2284 planner, read against pf2e 8.7.2 siegebreaker / blast-tackle". The audit comment in `firearm-state.mjs` naming both as unmodelled is updated. A worker confirms in Task 1 Step 1 that a class `action` item reaches `findGunslingerFeat`.
- **Requirement (both):** a wielded weapon that is a firearm with the `kickback` or `scatter` trait (or a `scatter-N` trait: `scatterFeet(weapon)`, `firearm-state.mjs` ~675) **or** a two-handed crossbow (`handsOf(weapon) === 2`, group crossbow), functional (`firearmFunctional`). New pure `siegebreakerWeapon(actor) => weapon | null` reads the held weapons, preferring one the module can Strike with now. Not required loaded: the Strike is made with the weapon as is, a firearm that is not loaded fails the Strike path's own ammunition check (no new rule); the offer requires `ammoLoaded` so the model does not pick a Strike it cannot make (state this in the vocabulary line).
- **Siegebreaker's move:** `strideByPosture(combat, combatant, "approach", target)` once (as `executeSuddenCharge` calls it twice), the model picks the target; Leap is not modelled (a Stride only; the card says "Stride"). Owner-review point: Leap not modelled. If the target is not adjacent after the Stride (`strikeInReach`) the Strike is not made and the card says so; the actions are still spent (the Stride happened).
- **The Strike and rider:** the Strike through `rollAndApplyStrikeAtVariant(combat, combatant, target, strikeSlug, mapIncrement, { strikeAction })` (`strikeAction` = the weapon's Strike, as #1402 does) at the turn's MAP; on a hit the extra damage is rolled and applied by `applyChargeExtraDamage(target, { formula: "3d8", type: "bludgeoning" }, outcome, ...)` (Siegebreaker) or `{ formula: "3d6", type: "precision" }` (Blast Tackle): rolled after the Strike, **doubled on a critical hit** (the helper does), none on a miss. Precision is a damage category the helper treats as the stated `type` string; the worker confirms in Task 2 Step 1 that the system accepts `3d6[precision]` through `DamageRoll` (it does for sneak attack) and that precision damage is not duplicated by the Strike's own precision.
- **Hardness (Siegebreaker):** ignored 10 Hardness matters only against objects and shields. The module resolves creature Strikes through the system and does not model an object target's Hardness, so the plan adds a **card note** ("ignores 10 Hardness") and, when the Strike is blocked by a Shield Block (the existing #1051 shield-block hook in the Strike path), nothing more; `equipment-damage.mjs` `itemDamage(item, { hardnessReduction: 10 })` is available if a shield takes damage, and the worker wires `hardnessReduction: 10` into the shield-damage call **only if** Task 2 Step 1 finds a single shield-damage call site on the Strike path; otherwise the note stands. Owner-review point: the Hardness bypass is mostly a note (spec).
- **Siegebreaker's stance:** one effect on the Gunslinger, hand-built (the pack's `Effect: Siegebreaker` `mXn36jST9Qu1u0zD` carries a ChoiceSet for the parry bonus, which the module's self-effect screen treats as unresolved): `siegebreakerEffectSource({ parry, initiative, worldTime })`: name "Effect: Siegebreaker", duration `{ value: 1, unit: "rounds", expiry: "turn-start", sustained: false }` with `system.start { value: worldTime, initiative }` (the #1762/#1876 idiom, as `finalShotAftermathSource`), rules `GrantItem` Immobilized (`conditionItemUuid("immobilized")`, `inMemoryOnly: true`) and `FlatModifier { selector: "ac", type: "circumstance", value: parry ? 2 : 1 }`, flag `agentSelfEffect: true` so combat end removes it. `parry` = the weapon has the `parry` trait. Applied after the Strike whether it hit or missed ("After the Strike"). The forced-move class DC check is a card note ("a force that would move it needs a check against its class DC"), as the spec says.
- **Blast Tackle:** `executeManeuverCandidate(combat, combatant, { slug: "grapple", targetId, skill: "athletics" })` (the module's Grapple at the turn's MAP, with the RAW outcome and grab record, as Entomb uses it); the Grapple is an attack-trait check, so it counts toward MAP. Releasing a hand is a card note. On `success` or `criticalSuccess` the Gunslinger immediately Strikes the grappled target (adjacent by definition) at the **next** MAP step (the Grapple counted), with the 3d6 rider; a failed Grapple ends the activity (no Strike) and the card says so. Left out (spec): the one-hand reload and Strike while Grabbed/Restrained.
- **MAP:** Siegebreaker is one Strike (`attacks: 1`); Blast Tackle is a Grapple plus a Strike (`attacks: 2` when both made, 1 when the Grapple failed).
- The card: the move or Grapple, the Strike result, the extra damage, the effect applied.
- Left out: Leap, the class DC forced-move check (note only), Blast Tackle's one-hand reload.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2284, stays open"; the ticket goes to `verification` after merge. `gunslingerAuditRows` picks the entries up; update any test that counts rows.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers. Task 1 Step 1 and Task 2 Step 1 are the worker's read-only live confirmations.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| Siegebreaker | action item, `actions.value: 2`, no level | `actor.itemTypes.action` entry (class action); `featActionCost(item)` reads the cost |
| Blast Tackle | feat, `actions.value: 2`, level 14 | `actor.itemTypes.feat` entry |
| weapon traits | `system.traits.value` Array of strings (`kickback`, `scatter-10`, `parry`) | prepared `weapon.system.traits.value` Array; `scatterFeet(weapon)` reads `scatter-N`; `weapon.traits` is a Set on the prepared item (read both, as the module's other trait checks do) |
| two-handed crossbow | `system.group: "crossbow"`, `system.traits.value` includes `two-hand-d*` or `usage` two hands | `handsOf(weapon)` and the group; a crossbow's `isRangedFirearm`-style check is not true for it, so the plan reads group `crossbow` and `handsOf(weapon) === 2` |
| the Strike | n/a | `actor.system.actions` Strike whose `.item.id` is the weapon; `strikeAction` option of `rollAndApplyStrikeAtVariant` |
| the Grapple | n/a | `executeManeuverCandidate` returns `{ outcome, text, gmNote }` and records the grab (`recordGrab`) on success |
| extra damage | n/a | `applyChargeExtraDamage(target, { formula, type }, outcome, fallbackType)` applies through `target.actor.applyDamage` and doubles on a critical hit unless immune |
| the effect | pack effect carries a ChoiceSet | hand-built source on the actor with `GrantItem inMemoryOnly` and a `FlatModifier`, as `finalShotAftermathSource` writes them |

Type branches: kickback vs scatter vs scatter-N vs two-handed crossbow vs none; parry vs no parry; each degree of the Strike; Grapple success, failure, critical failure; a target not adjacent after the Stride; a defeated target. Each is in the tests, with live-shaped weapons (trait Array, Set) beside plain values.

## Changes at execution (worker-2, accepted by the dispatcher)

Plan changed to use the item's own rule elements, and to put the code in a new module (#2388):

- **The extra dice are the items' own rule elements, not `applyChargeExtraDamage`.** Siegebreaker carries `RollOption siegebreaker-damage` (domain `all`) and a `DamageDice` 3d8 bludgeoning on `firearm-weapon-group-damage` / `crossbow-weapon-group-damage`; Blast Tackle carries `RollOption blast-tackle` (domain `strike-damage`) and a `DamageDice` 3d6 precision. The executors switch the option on through `setStrikeToggle` (`combat-leaves.mjs`, #1980; no second toggle helper) just before the Strike and clear it in a `finally` on every exit path (a miss, a throw, the actor dying, a failed Grapple). The system then rolls one damage roll, doubled on a critical hit, with resistance applied once. The precision/3d8 checks the plan asked of `DamageRoll` are moot.
- **No code in `dungeon-combat.mjs` beyond dispatch.** The executors, the effect source and the requirement reader are in the new `scripts/siegebreaker.mjs`, which takes a `core` object (`strideByPosture`, `rollAndApplyStrikeAtVariant`, `executeManeuverCandidate`, `getAgentTurnState`, `strikeUsable`, `chebyshevSquares`, `REACH_EPSILON`) and never imports `dungeon-combat.mjs`. `dungeon-combat.mjs` gets a `SIEGEBREAKER_CORE` constant and two dispatch lines. Wherever this plan says `executeSiegebreaker`/`executeBlastTackle`/`siegebreakerEffectSource` go "in `dungeon-combat.mjs`", read `scripts/siegebreaker.mjs`.
- **No version bump.** The version steps are obsolete (#2386): the `assign-version` job numbers the merge; never touch `version` or `download`.
- The Hardness bypass stays a card note, stated in the entry's limitations.

## Review Focus

- Neither entry is offered without a kickback or scatter firearm or a two-handed crossbow (Task 1).
- Siegebreaker's extra 3d8 is added only on a hit and doubled on a critical hit; the stance applies after the Strike hit or miss with +2 only with parry (Task 2).
- A failed Grapple ends Blast Tackle with no Strike; a success Strikes with the 3d6 precision rider (Task 2).
- MAP counts the Grapple and the Strike (Task 2).
- The Stride stopping short of adjacent makes no Strike and still spends the actions (Task 2).

## Planner findings

- **Siegebreaker is an `action`, not a feat:** `computeGunslingerVocabularyEntries` already scans both item types, so only the table entry is new.
- **The pack effect is not usable as is** (parry ChoiceSet), so the effect is hand-built, as for Called Shot (#2281).
- **The pieces chain without new machinery:** `executeSuddenCharge` (Stride then Strike), `applyNpcAfterStrikeUse` (Grapple through `executeManeuverCandidate`) and `applyChargeExtraDamage` (a rider after a Strike) compose; no new module.
- **Leap is not modelled;** the Strike's Hardness bypass is a card note unless a single shield-damage call is found.
- **A two-handed crossbow** is not caught by the firearm helpers (`isRangedFirearm`), so the requirement reader checks group and hands directly.

---

### Task 1: The entries, the requirement reader and the offering

**Files:**
- Modify: `scripts/firearm-state.mjs` (two `GUNSLINGER_FEATS` entries, `siegebreakerWeapon`, the audit comment), `scripts/dungeon-combat.mjs` (vocabulary branch beside the shot feats ~11506)
- Test: `tests/firearm-state.test.mjs`, the vocabulary test file (name the real files in the PR)

**Interfaces:**
- Produces: `siegebreakerWeapon(actor) => weapon | null`; vocabulary entries `gunslinger:siegebreaker:<targetId>` and `gunslinger:blast-tackle:<targetId>`.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print a Gunslinger's `actor.itemTypes.action` and feats (Siegebreaker's slug and item type), a kickback pistol's and a crossbow's `system.traits.value`, `system.group`, `handsOf`; record on the ticket.
- [ ] **Step 2: Write the failing tests:** both entries have their pins and a drifted text disables each; `siegebreakerWeapon` accepts a kickback firearm, a scatter and a `scatter-10` firearm, a two-handed crossbow, rejects a one-handed crossbow, a plain pistol, a broken weapon, no weapon; each entry is offered at cost 2 (from the item) with a qualifying loaded weapon and an enemy, not without, not out of reach of a Stride plus one square, not with fewer than 2 actions; the feat (Blast Tackle) needs level 14 through the item's presence, the action (Siegebreaker) needs none; other kinds unchanged. Fixtures carry live-shaped weapons (trait Array and Set) beside plain values.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/firearm-state.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2284): Siegebreaker and Blast Tackle entries and requirement`.

---

### Task 2: The executors, the effect, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeSiegebreaker`, `executeBlastTackle`, `siegebreakerEffectSource`, dispatch in the Gunslinger executor), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-siegebreaker.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `siegebreakerEffectSource({ parry, initiative, worldTime }) => effectSource` (pure); `executeSiegebreaker(combat, combatant, target, weapon)` and `executeBlastTackle(combat, combatant, target, weapon)`, each `=> Promise<{ performed, attacks, results, gmLines }>` (never throw; re-read the pick).

- [ ] **Step 1 (live gate, worker, read-only):** confirm `3d6[precision]` and `3d8[bludgeoning]` roll and apply through `applyChargeExtraDamage` against a scratch creature; find the shield-damage call site on the Strike path (Hardness wiring, see Global Constraints); record on the ticket.
- [ ] **Step 2: Write the failing tests:** Siegebreaker Strides, Strikes at the turn's MAP, adds 3d8 bludgeoning on a hit, doubles it on a critical hit, adds none on a miss, then applies the effect with +1 AC (+2 with parry), Immobilized, a turn-start expiry from the Gunslinger's initiative, whether the Strike hit or missed; a target still not adjacent after the Stride gets no Strike and the effect is not applied and the card says so; the card notes the Hardness bypass and the class DC forced-move check; Blast Tackle Grapples (the maneuver check at the turn's MAP), on success Strikes with the 3d6 precision rider (doubled on a crit) at the next MAP step and `attacks: 2`, on a failure makes no Strike and `attacks: 1`; the card notes the released hand; a pick that no longer holds returns `performed: false` and spends nothing; a defeated target is skipped. Fixtures use live shapes.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/dungeon-combat-siegebreaker.test.mjs` FAIL.
- [ ] **Step 4: Implement.** Run `update-architecture-docs` (expected no change: no new file; confirm with `git diff --stat`).
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/firearm-state.test.mjs tests/dungeon-combat-siegebreaker.test.mjs` plus the Sudden Charge and Entomb tests (name the real files); PASS; one full suite on the branch before the PR.
- [ ] **Step 6: Commit** `feat(#2284): Siegebreaker and Blast Tackle (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2284, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected; Task 2 confirms with `update-architecture-docs`.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Gunslinger with a kickback pistol uses Siegebreaker on a foe two squares away: Stride, Strike with extra 3d8 on a hit, then Immobilized with +1 AC (+2 with a parry weapon) until its next turn; a level 14 Gunslinger uses Blast Tackle: a Grapple, and on a success an immediate Strike with extra 3d6 precision (doubled on a crit), nothing further on a failed Grapple.
- **Owner-review points:** (1) Leap is not modelled (Stride only); (2) the Hardness bypass is a note unless a single shield-damage call is found; (3) the hand-built effect replaces the pack's `Effect: Siegebreaker` (parry ChoiceSet).
