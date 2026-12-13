# Triangle Shot with Stunning Blows Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Automate the level 18 Monk feat Triangle Shot for human players (driven by the feat card) and AI Monks (a new `threeRangedStrikes` feat-action shape): three ranged bow Strikes at one target at the same current MAP step with a -2 from the feat's own `triangle-shot` roll option, combined damage, a 3d6 persistent bleed when all three hit, and Stunning Blows once with the three outcomes.

**Architecture:** A new pure file `scripts/triangle-shot-logic.mjs` shared by both paths; a new `scripts/triangle-shot.mjs` (the player card driver, mirroring `onFlurryCard`); a new shape in `scripts/feat-action-shapes.mjs` and `executeThreeRangedStrikes` in `scripts/dungeon-combat.mjs` (mirroring `executeTwoUnarmedStrikes`); `scripts/flurry-of-blows.mjs` exports its Stunning Blows runner for reuse.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-triangle-shot-stunning-blows-design.md`; builds on #1718 (Flurry), #1751 (Stunning Blows, reused unchanged), #960 (`applyConditionWithReactions`), and #1720's card-id-plus-target-id relay key (compatible).

## Global Constraints

- Feat text (pf2e 8.7.2, monk 18, 2 actions; traits concentrate, fortune, monk): requirements "You are in Monastic Archer Stance and wielding a bow usable with that stance." Effect: three ranged Strikes against a single target with the required weapon, each at the current multiple attack penalty with an additional -2; counts as two attacks for MAP; damage combined for resistances and weaknesses; Stunning Blows applies; if all three hit, 3d6 persistent bleed.
- Requirements gate: the actor has the stance effect (`stance-monastic-archer-stance`, the slug the system derives from the effect name, as `stance-arcane-cascade` is read in `spellstrike.mjs`; Task 4 Step 1 confirms it live) and a ready ranged bow Strike (group `bow`: longbow, shortbow or a monk bow); otherwise nothing rolls (player: a notice; AI: nothing spent).
- The three Strikes use the **same** MAP step (`mapVariantIndex(log)` for players, `mapIncrement` for the AI), not an escalating one; the -2 comes from passing the roll option `triangle-shot` on each roll (the feat's toggleable RollOption plus FlatModifier -2 on `ranged-attack-roll`), never a hand-built modifier. After the action the combatant counts as two attacks (Task 2 Step 1 and Task 3 Step 3).
- Early stop: when the damage already held would defeat the target (no resistances or immunities, `wouldDefeatHeld`) the remaining Strikes are not made; a target defeated early gets no bleed.
- Damage: each hit's damage is held and applied once as one combined roll with one instance per damage type. A hit reduced to nothing does not count as dealing damage.
- Bleed: only when all three Strikes hit; 3d6 persistent bleed applied after the combined damage as the `persistent-damage` condition (damage type bleed) through `applyConditionWithReactions(combat, target, condition, { source })`; not doubled by a critical hit.
- Stunning Blows: `resolveStunningBlows` unchanged, called once with the three outcomes after the combined damage; fires when any Strike hit and dealt damage (player: toggle on; AI: always tries). The player's client relays through the existing `stunningBlowsRelay` socket message keyed by card id (and target id once #1720 lands).
- Left out: other Monastic Archer feats. Runtime change (`scripts/`, `lang/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live; this plan PR is docs-only. "Refs #1754, stays open".

## Live shape of the fields read

Checked in the pack and the module source; Task 4 Step 1 is the worker's read-only live confirmation.

| Field | Compendium shape | Live shape |
|---|---|---|
| the feat | `feats/class/monk/level-18/triangle-shot.json`, `system.actionType.value: "action"`, `actions.value: 2`, rules `RollOption triangle-shot` (toggleable, domain `attack-roll`) and `FlatModifier -2` on `ranged-attack-roll` predicated `triangle-shot`; `system.slug` null in the source | the prepared item's `slug` is `triangle-shot`; the card's `flags.pf2e.origin` has `type: "feat"` and `rollOptions` an **Array** holding `origin:item:slug:triangle-shot` (as Flurry's card checks) |
| the stance effect | `feat-effects/stance-monastic-archer-stance.json`, `system.slug` null | an effect item on the actor whose `slug` is derived from the name (`stance-monastic-archer-stance`); read with `actor.itemTypes.effect` or `actor.items`, by `item.slug ?? sluggify(item.name)` |
| bow Strikes | n/a | `actor.system.actions`: an **Array** of StrikeData; `a.item.isRanged`, `a.item.system.group === "bow"`, `a.ready`, `a.totalModifier`, `a.variants[i].roll({ target, createMessage, skipDialog, options })` |
| roll options | n/a | `options` accepts an **Array**; the module's AI path already passes `options: [...extras.rollOptions]` (Twisting Tail); the rolled message's `flags.pf2e.context.options` is an Array and a Set can appear on the in-memory context, so readers accept both |
| tracker entry | n/a | the installed tracker ships `triangle-shot` with one Strike child `minOccurrences: 3, maxOccurrences: 3, modifiers: ["fixedMAP2", "deferMAP", "combineDamage"]`; `scripts/defensive-advance-logic.mjs` `countMapAttacks` drops `deferMAP` children (see findings) |
| the bleed condition | n/a | `persistent-damage` with `system.persistent.damageType: "bleed"`, built like the module's other persistent conditions (`applyNpcAbilityCondition`'s condition shape, `{ slug: "persistent-damage", ... }`; Task 3 Step 1 reads an existing caller) |

Type branches: stance present or absent; bow present, absent, not ready; options as Array and Set; 0, 1, 2, 3 hits; early stop with and without resistances; player toggle on and off; AI always. Each is in the tests.

## Review Focus

- Three hits give the bleed; two hits and a miss give none (Task 1, Task 2, Task 3).
- All three Strikes use the same MAP variant, and the combatant is at MAP step 2 afterwards (Tasks 2, 3).
- A defeated-early target gets no bleed and no further Strikes (Task 1, Task 2).
- A crit on a hit does not double the bleed (Task 1).
- No stance or no bow: nothing rolls and nothing is spent (Tasks 2, 3).
- Stunning Blows runs once, not three times, and not at all when no damage got through (Tasks 2, 3).

## Planner findings

- **The tracker already models Triangle Shot** (`fixedMAP2`, `deferMAP`, three Strikes, `combineDamage`), so the player's card needs no corrective log edit. But `countMapAttacks` (the module's mirror of the tracker's MAP count, `defensive-advance-logic.mjs`) always drops `deferMAP` children, whereas the tracker adds them back once the activity is completed (`Tt` in the tracker's main.js); the module's count after Triangle Shot may therefore stay too low. Task 2 Step 1 is a live check; if the module's count is wrong the plan adds the completed-activity branch to `countMapAttacks` with a test (a Flurry and Triangle Shot log fixture).
- **The feat's requirements and effect text fall outside the shape grammar** (`parseWeaponRequirement` would reject the stance sentence; the effect has no "Make a Strike" sentence), so the new shape needs its own closed recognizer matching the exact requirement and every companion sentence, as Flurry's `FLURRY_KNOWN_RES` does; an unrecognised extra sentence still rejects the feat. The recognised sentences are taken from `renderPlain` of the real item (Task 3 Step 1 prints them; the en dash in "–2" is in the source).
- **`buildCombinedDamageRoll` already merges any number of hits**, but the early-stop test `wouldDefeatTarget` looks at one roll; Task 1 adds `wouldDefeatHeld(targetActor, rolls)` summing the held rolls.
- **The Stunning Blows runner is private to `flurry-of-blows.mjs`** (`runStunningBlows`, `appliedDamageAfter`, the relay); Task 4 exports it rather than copying it. #1720 changes the same file (relay key `cardId:targetId`, per-creature runs): serialize the two tickets.
- **Allowlist.** Triangle Shot has the `monk` class trait, which is in `FEAT_ACTION_CLASS_SET`, so it needs no archetype allowlist entry; the spec's "allowlist" is the shape table and the offer filter (`collectTargetedFeatOptions`), both edited in Task 3.

---

### Task 1: The shared pure logic

**Files:**
- Create: `scripts/triangle-shot-logic.mjs`
- Modify: `scripts/flurry-of-blows-logic.mjs` (export `wouldDefeatHeld`)
- Test: `tests/triangle-shot-logic.test.mjs` (new)

**Interfaces:**
- Produces: `TRIANGLE_SHOT_SLUG = "triangle-shot"`, `TRIANGLE_SHOT_OPTION = "triangle-shot"`, `STANCE_SLUG = "stance-monastic-archer-stance"`; `isTriangleShotMessage(message)` (feat card with `origin:item:slug:triangle-shot`, as `isFlurryMessage`); `inMonasticArcherStance(actor)`; `pickBowStrike(actions, distanceSquares, { reachOf }) => action | null` (ready ranged Strikes whose item group is `bow`, best `totalModifier`, within range per `reachOf`); `triangleShotVariant(log)` (the current `mapVariantIndex`, the same for all three); `allThreeHit(outcomes)` (three outcomes, each `success` or `criticalSuccess`); `bleedCondition()` (`{ slug: "persistent-damage", ... }` bleed 3d6, never doubled); `stunTriggers(outcomes, appliedDamage)` (any hit and damage above 0); `wouldDefeatHeld(targetActor, rolls)` (the sum of the held rolls' totals against hit points plus temporary hit points, false with resistances or immunities).

- [x] **Step 1: Write the failing tests:** the card message predicate (Array rollOptions; a non-feat origin; Flurry's card); stance read from an effects list whose `slug` is null (name `Stance: Monastic Archer Stance`) and set; no stance; `pickBowStrike` picks the best ready bow, ignores melee, a crossbow, a not-ready Strike and an out-of-range one; `allThreeHit` for hit-hit-hit, crit mixes, two hits and a miss, fewer than three outcomes; the bleed condition is 3d6 bleed whatever the outcomes (a critical gives the same); `stunTriggers`; `wouldDefeatHeld` with one, two and three rolls and with a resistance present.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/triangle-shot-logic.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass,** plus `tests/flurry-of-blows-logic.test.mjs`. PASS.
- [x] **Step 5: Commit** `feat(#1754): Triangle Shot logic`.

---

### Task 2: The player card driver

**Files:**
- Create: `scripts/triangle-shot.mjs`
- Modify: `scripts/flurry-of-blows.mjs` (export `runStunningBlows`), `scripts/module.mjs` (register the hook next to `registerFlurryOfBlowsHooks`), `lang/en.json`
- Test: `tests/triangle-shot.test.mjs` (new; model on `tests/flurry-of-blows.test.mjs`)

**Interfaces:**
- Produces: `onTriangleShotCard(message, deps = {})` and `registerTriangleShotHooks(hooks)`: `createChatMessage` on the author's own client, the same guards as `onFlurryCard` (author, module combat, own turn, not AI-controlled, tracker log wait, one target); no stance, no bow in range, or a missing target: `PF2EDC.Dungeon.Combat.TriangleShot.NoStance`, `NoBow`, `NoTarget` notices and nothing rolled; rolls `variants[triangleShotVariant(log)].roll({ target, createMessage: true, skipDialog: true, options: ["triangle-shot"] })` three times, damage through `rollStrikeDamage(..., { createMessage: false })` held; stops early on `wouldDefeatHeld`; posts the combined damage once (`postFlurryDamage` reused with the bow Strike); applies the bleed after the damage through `applyConditionWithReactions` on the GM client or the existing relay when the player cannot update the target (reuse the pattern `runStunningBlows` uses); calls the exported `runStunningBlows` once with all outcomes.

- [x] (skipped: live gate, left to the ops-verifier; `countMapAttacks` decided from the tracker SOURCE instead: main.js `Tt` strips `deferMAP` from a completed activity's children, so the completed-activity branch was added with Flurry and Triangle Shot log fixtures) **Step 1 (live gate, worker):** read-only: on a live level 18 Monk in the stance, print the stance effect's `slug`, the Triangle Shot feat card's `flags.pf2e.origin`, and, after the player's own Triangle Shot, the tracker log's entries and `countMapAttacks(log)` against the tracker's own displayed MAP. Record on the ticket whether `countMapAttacks` counts the activity as two; if not, add the completed-activity branch to `countMapAttacks` in this task with a fixture from the recorded log. A live Triangle Shot rolls dice and writes chat: do it only with the owner's confirmation or a playtest.
- [x] **Step 2: Write the failing tests** (fakes as in the Flurry test, with a Set and an Array of roll options on the rolled message): the three rolls use one variant index (current MAP step) and each passes `options` containing `triangle-shot`; damage is posted once, combined; two hits and a miss: no bleed; three hits: the bleed condition applied once after the damage and not doubled by a crit; the early stop (`wouldDefeat` true after the first hit) makes one or two rolls and no bleed; no stance and no bow notify and roll nothing; a second target notifies; Stunning Blows called once with three outcomes and the combined applied damage; toggle off (`stunningBlowsActive` false) none; a thrown roll error is logged once and does not escape.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/triangle-shot.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass,** plus `tests/flurry-of-blows.test.mjs` and `tests/stunning-blows-flurry.test.mjs`. PASS.
- [x] **Step 6: Commit** `feat(#1754): Triangle Shot for players`.

---

### Task 3: The AI shape and executor

**Files:**
- Modify: `scripts/feat-action-shapes.mjs` (recognizer, `explainTargetedFeat`, `summarizeTargetedFeat`), `scripts/dungeon-combat.mjs` (`collectTargetedFeatOptions` offer filter ~11445, `executeThreeRangedStrikes`, the shape switch ~28714)
- Test: `tests/feat-action-shapes.test.mjs` (or the file that tests `twoUnarmedStrikes`: `grep -ln twoUnarmedStrikes tests`), `tests/dungeon-combat-three-ranged-strikes.test.mjs` (new)

**Interfaces:**
- Produces: shape `threeRangedStrikes`, descriptor `{ shape, params: { count: 3, penalty: -2, bleed: "3d6" }, requirements: { weapon: null, stance: "monastic-archer-stance" } }` recognised only when the Requirements sentence is exactly the stance-and-bow sentence and every effect sentence matches the closed list (the five sentences of the feat, taken from `renderPlain` of the real item); `executeThreeRangedStrikes(combat, combatant, item, descriptor, target) => { performed, attacks: 2, strikeOutcomes, text, tone, gmNote? }`: no stance, no line of sight, no bow in range, or a hostile out of range: `{ performed: false }` and nothing spent; otherwise `spendTargetedFeatUse(item)`, three `rollAndApplyStrikeAtVariant(combat, combatant, target, bowSlug, mapIncrement, { rollOptions: ["triangle-shot"], onDamage })` calls (the same `mapIncrement` each, early stop on `wouldDefeatHeld`), one combined damage application (the `executeTwoUnarmedStrikes` sequence), the bleed through `applyConditionWithReactions` when `allThreeHit` and the target is alive, `resolveStunningBlows` once with `agentControlled: true`, and the returned `attacks: 2` so the turn state advances MAP by two; the offer filter lists a target only with a bow in range and the stance; `summarizeTargetedFeat` names "three ranged Strikes at <target>; damage combined; bleed if all hit".

- [x] **Step 1: Write the failing tests:** the recognizer accepts the real item text (fixture slice of the pack item with the en dash and the `@Damage` link rendered) and rejects each of: a changed requirement, an extra sentence, a changed bleed dice, a missing Stunning Blows sentence; the offer filter omits a Monk without the stance or without a bow, and offers one with both; the executor rolls three variants at one `mapIncrement` with the `triangle-shot` option, combines the damage once, adds the bleed on three hits only, calls `resolveStunningBlows` once, returns `attacks: 2`, stops early when the held damage would defeat the target, and spends nothing with no bow or no stance; a Monk with the item and no stance in the live shape (an effects list whose slugs differ) is rejected.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement** (the executor shares `triangle-shot-logic.mjs` with Task 2; no copied logic). If Task 2 Step 1 found `countMapAttacks` wrong, the `attacks: 2` return is what keeps the AI's own MAP right.
- [x] **Step 4: Run to verify they pass,** plus the neighbours (`ls tests | grep -i "feat-action\|targeted-feat\|two-unarmed"`, name them). PASS.
- [x] **Step 5: Commit** `feat(#1754): Triangle Shot for AI Monks`.

---

### Task 4: Architecture docs and the version bump

**Files:**
- Modify: `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [x] **Step 1: Run `update-architecture-docs`** (new files `triangle-shot-logic.mjs` and `triangle-shot.mjs` with their imports) and commit the refreshed `docs/architecture.md`.
- [x] (skipped: no version bump, the assign-version job numbers the merge; no full suite, CI runs it; the named tests were run, see the final report) **Step 2: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; `npx vitest run tests/module-manifests.test.mjs tests/triangle-shot-logic.test.mjs tests/triangle-shot.test.mjs tests/dungeon-combat-three-ranged-strikes.test.mjs tests/flurry-of-blows.test.mjs tests/flurry-of-blows-logic.test.mjs tests/stunning-blows-flurry.test.mjs` PASS; one full suite on the branch before the PR.
- [x] **Step 3: Commit** `feat(#1754): Triangle Shot (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1754, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** two new files and edits to the Flurry and feat-action files; Task 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `lang/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a level 18 Monk in the stance with a bow rolls three Strikes at one creature, gets one combined damage message, the bleed on three hits and a stun on a failed save; an AI Monk does the same.
- **Owner-review points:** (1) the stun fires when any Strike hit and dealt damage (the spec's choice, matching Flurry); (2) the early stop is conservative (only without resistances or immunities, as Flurry's); (3) the live MAP check may add a completed-activity branch to `countMapAttacks`, which changes Flurry-adjacent counting.

## Worker deviations (#1754)

- **Bleed mechanism.** `applyConditionWithReactions` with `{ slug: "persistent-damage" }` cannot work: pf2e's `increaseCondition("persistent-damage")` opens a dialog and returns null (pf2e.mjs ~34197), and `applyNpcAbilityCondition` only knows slug and value. The bleed is a persistent `DamageRoll` (`(3d6)[persistent,bleed]`) applied through `actor.applyDamage` as a plain success, as #1672's bleed does; pf2e builds the condition (`criticalHit` only for degree 3, so never doubled). A player client relays to the GM through a `triangleShotBleedRelay` socket message handled in `scripts/triangle-shot.mjs`.
- **Executor location.** `executeThreeRangedStrikes` lives in a new `scripts/combat-three-ranged-strikes.mjs` (dependency injection, no import of `dungeon-combat.mjs`), not in `dungeon-combat.mjs` (#2388).
- **`countMapAttacks`** now counts a completed activity's `deferMAP` children (tracker `Tt`); flagged for owner review.
- **Version bump and the full suite** are skipped (assign-version job numbers the merge; CI runs the suite).
