# Gunslinger Misfire Feats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI gunslinger can use Risky Reload, Final Shot and Scatter Blast: the Strike, the reload, the extra black powder, the Off-Guard and Stunned 1 aftermath, the misfire on a failure and the Scatter Blast explosion on a critical failure, all on one shared `misfireOutcome` that stays inert until the owner pins the base misfire rule.

**Architecture:** Three reviewed entries in `GUNSLINGER_FEATS` (`scripts/firearm-state.mjs`, pinned by `verifiedText`), one pure `misfireOutcome(rule, facts)` over a reviewed `MISFIRE_RULE` constant that ships unpinned, vocabulary entries beside the existing Gunslinger ones (`computeGunslingerVocabularyEntries`), executors in `executeGunslingerFeat`, and the explosion through the existing shared damage-and-save body (`rollSharedDamageAndSaves`).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-gunslinger-misfire-feats-design.md`

## Global Constraints

- **OWNER-REVIEW GATE (blocking): the base misfire rule is not in the 8.7.2 data** (only Cobbled's "DC 5 flat check" and the Immolation Clan Pistol's "the flat check to avoid a misfire is DC 7 rather than DC 5" in equipment text; `grep -ril misfire ~/pf2e-data/packs/pf2e` shows no rules entry). `MISFIRE_RULE` therefore ships as `{ pinned: false, text: null, reviewer: null, flatCheckDc: null, effect: null }`, and **none of the three entries is offered or executed while `MISFIRE_RULE.pinned` is false**. The worker does not pin it; the owner supplies the rule text, and a follow-up one-line change sets the constant. Everything else in this plan is built and tested against an injected rule so the merge is safe with the entries off.
- The pins are exact substrings of the real 8.7.2 text (`feats/class/gunslinger/level-2/risky-reload.json`, `level-18/final-shot.json`, `level-6/scatter-blast.json`); a drifted text disables the entry.
- **Corrected 2026-12-12 against the book (Misfires, Classic Firearms, Guns & Gears (Remastered) pg. 150, https://2e.aonprd.com/Rules.aspx?ID=1649; the source limits quotation, the owner confirms the wording):** a misfire JAMS the firearm, it does not break it. The attack is an automatic critical failure (retroactively when the misfire comes from an attack), and an Interact action is needed to clear the jam before reloading and firing again. A jammed firearm (a `jammed` flag on the weapon) cannot be reloaded or fired: the offer builders and `reloadsWithOneInteract` exclude it, and a one-action Interact candidate clears the flag. Only Scatter Blast's explosion breaks the firearm (the feat's own text), through the durability model (`itemBreak`, `snapshotItem` in `scripts/equipment-damage.mjs`); a broken firearm is excluded as before (`strikeUsable` already does, `dungeon-combat.mjs:10423`). The base rule's DC 5 flat check for an uncleaned firearm is not modelled.
- Foundry 14 only. Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- "Refs #1876, stays open". The ticket goes to `verification` only after the rule is pinned and the owner's live check passes; until then it stays `planned`-complete but gated (see Gate).

## Review Focus

- With `MISFIRE_RULE.pinned` false: no entry offered, an executor called anyway returns `performed: false` and spends nothing (Task 1 and every later task).
- A misfire jams the firearm and makes the attack an automatic critical failure: it cannot be reloaded or Struck with until an Interact clears the jam, a jammed firearm is never offered Risky Reload, Final Shot or Scatter Blast, and the clear-jam Interact is offered for a jammed firearm (Task 1). A broken firearm (Scatter Blast's explosion) is excluded as before.
- Final Shot with only two spare black powder doses is not offered; with three, exactly three extra are spent on top of the normal reload, and Off-Guard and Stunned 1 land on a success, a failure and a critical failure alike (Task 2).
- Final Shot on a success becomes a critical success for damage and the event log; on a failure it misfires (Task 2).
- Scatter Blast critical failure: the firearm breaks and every creature within 20 ft of the shooter takes the weapon's normal damage with its own basic Reflex save against the class DC, the shooter and allies included, defeated creatures excluded (Task 3).
- Scatter Blast on a plain failure misfires but does not explode (Task 3).
- A firearm without the `scatter-N` trait is never offered Scatter Blast (Task 3).

## Planner findings

- **The module models neither scatter splash nor range-increment growth.** `grep -ni scatter scripts/` is empty; the Strike path applies no splash. Scatter Blast's "+20 ft range increment and +20 ft scatter radius" therefore cannot be applied as a modifier today. The plan offers Scatter Blast only for targets within the weapon's own first increment (so the range-penalty change cannot matter) and records that the radius growth is not modelled, with a GM note on use. This is raised as an owner-review point: modelling scatter splash is its own ticket.
- **The explosion centre.** "Centered on the firearm" is the Gunslinger's own position (a held weapon); the burst is every non-defeated combatant whose token is within 20 ft of the shooter's token by `pf2eDistanceFeet`, the shooter included. The shared body `rollSharedDamageAndSaves(combat, mover, victims, { parts, save, dc, flavor, lead })` (`dungeon-combat.mjs:18721`) rolls the damage once and has each victim roll its own basic save (with save reactions), so the explosion reuses it. `parts` comes from the weapon's own damage formula; a gate step confirms how to read the formula including runes (the Strike's `damage({ getFormula: true })` pattern).
- **Class DC:** `classDcOf(actor)` (`feat-action-sequences.mjs:324`) is the actor's highest class DC; the Gunslinger's is the maximum of its class DCs.
- **Black powder doses** are `consumable` items (`equipment/black-powder-dose.json`, `uses` max 1, quantity-stacked); the three extra doses are three units of quantity across `black-powder-dose` items on the actor, checked before the offer and spent after the reload succeeds. A gate step confirms the live item slug.
- **Existing seams to reuse:** `reloadOneInteract` (`dungeon-combat.mjs:28578`), `rollAndApplyStrikeAtVariant`, `gunslingerFeatNow` (`:28597`, re-checks pin, cost and requirements), the Gunslinger candidate fields `GUNSLINGER_FIELDS` and `GUNSLINGER_STRIKE_KINDS` (`agent-candidates.mjs:1511`; the three new kinds all make a Strike, so they join `GUNSLINGER_STRIKE_KINDS` and a finisher bars them).
- **Final Shot's Requirement "unloaded firearm"** is read by `parseFeatRequirements` (the existing Gunslinger requirement grammar); a gate step confirms it parses to a requirement the closed set understands, and if not the entry checks `loadedRounds(weapon) === 0` itself (the same check, written in the vocabulary builder).

---

### Task 1: The pinned-rule gate, `misfireOutcome`, the jam flag and the firearm guards (pure)

**Files:**
- Modify: `scripts/firearm-state.mjs` (`MISFIRE_RULE`, `misfireRulePinned`, `misfireOutcome`, `GUNSLINGER_FEATS` unchanged until Task 2), `scripts/dungeon-combat.mjs` (`reloadsWithOneInteract` ~10786)
- Test: `tests/firearm-state.test.mjs`, `tests/gunslinger-feats.test.mjs`

**Interfaces:**
- Produces: `export const MISFIRE_RULE = Object.freeze({ pinned: false, text: null, reviewer: null, flatCheckDc: null, effect: null })` (the owner pins `text`, `reviewer` and `effect` (`"jam"`; any other value is rejected by the validator and needs a plan amendment); `flatCheckDc` stays null because the feats' misfires are direct); `validateMisfireRule(rule): string[]` (problems; an unpinned rule has none, a pinned rule with no `text`, no `reviewer` or an unknown `effect` has problems); `misfireRulePinned(rule = MISFIRE_RULE): boolean` (true only when pinned and valid); `misfireOutcome(rule): null | { misfired: true, jammed: true, autoCriticalFailure: true, text: string }` (null while the rule is unpinned; the effect always applies); `reloadsWithOneInteract` returns false for a weapon that is jammed or has `isBroken === true`; a `clearJam` Interact candidate and executor clear the flag.

- [ ] **Step 1: Write the failing tests.** `firearm-state.test.mjs`: the shipped `MISFIRE_RULE` is unpinned and `misfireRulePinned()` is false; `validateMisfireRule` rejects a pinned rule missing `text` or `reviewer` and one with `effect: "explodes"` or `"broken"`; with an injected pinned rule (`effect: "jam"`) `misfireOutcome` is `{ misfired: true, jammed: true, autoCriticalFailure: true }`; with an unpinned rule it returns null. `gunslinger-feats.test.mjs`: `reloadsWithOneInteract` is false for a jammed or broken firearm that is otherwise reloadable; a jammed firearm is offered the clear-jam Interact and none of the three feats; clearing the jam makes it usable again.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/firearm-state.test.mjs tests/gunslinger-feats.test.mjs` FAIL.
- [ ] **Step 3: Implement** the rule constant, the validator, `misfireRulePinned`, `misfireOutcome`, the jam flag and the clear-jam Interact, and the broken check.
- [ ] **Step 4: Run to verify they pass, then the neighbours.** The two files above plus `tests/dungeon-combat-gunslinger.test.mjs` (`ls tests | grep -i gunslinger` for the exact names) PASS.
- [ ] **Step 5: Commit** `feat(#1876): misfire rule gate, misfireOutcome, jam flag and firearm guards`.

---

### Task 2: Risky Reload and Final Shot

**Files:**
- Modify: `scripts/firearm-state.mjs` (`GUNSLINGER_FEATS`), `scripts/dungeon-combat.mjs` (`computeGunslingerVocabularyEntries` ~10800, `executeGunslingerFeat` ~28640, a new `applyMisfire(combat, combatant, weapon, ...)`), `scripts/agent-candidates.mjs` (`GUNSLINGER_STRIKE_KINDS` ~1513), `tests/feat-population-audit.test.mjs` (`reviewed`)
- Test: `tests/gunslinger-feats.test.mjs`, `tests/gunslinger-feats-exec.test.mjs` (new, or extend the existing Gunslinger execution test), `tests/feat-population-audit.test.mjs`

**Interfaces:**
- Consumes: Task 1's `misfireRulePinned`, `misfireOutcome`.
- Produces: `GUNSLINGER_FEATS` entries `risky-reload` (`kind: "riskyReload"`, pins: `"Interact to reload a firearm, then make a Strike with that firearm. If the Strike fails, the firearm misfires."`) and `final-shot` (`kind: "finalShot"`, pins: `"expending three doses of black powder in addition to your normal black powder or ammunition"`, `"If you roll a success, the attack is instead a critical success, but if you roll a failure, the weapon misfires."`, `"Regardless of your roll, after the attack you're"` and `"until the start of your next turn and"`); vocabulary entries (`kind: "gunslinger"`, `gunslingerKind`, one per (firearm, foe); Risky Reload for a wielded firearm with an empty chamber and ammunition and a foe within range, Final Shot for an unloaded firearm, ammunition, at least three black powder doses and a foe within the first range increment); `applyMisfire(combat, combatant, weapon, { flatTotal }) -> { text, broken }` in `dungeon-combat.mjs` (rolls the flat check when the pinned rule has a DC, then breaks the firearm via `itemBreak` and an `item.update({ "system.hp.value": newHp })` when the outcome says so); executor branches `riskyReload` and `finalShot`.

- [ ] **Step 1 (gate): confirm the item facts.** Read the two real items and record in a test comment their action costs (1 and 3), traits and requirements; recompute that each pin is a substring of the plain text; confirm the live slug of a black powder dose item on an actor (the pack slug `black-powder-dose`) and that `parseFeatRequirements` handles Final Shot's "unloaded firearm" (if not, the vocabulary builder checks `loadedRounds(weapon) === 0`).
- [ ] **Step 2: Write the failing tests** (real item JSON as fixtures; every test also runs with the shipped unpinned rule to prove the entry is off, and with an injected pinned rule to prove it works): unpinned rule: neither feat is offered and each executor returns `performed: false` with nothing spent; pinned: Risky Reload offered with a reloadable firearm and a foe in range, not with a full firearm, no ammunition or a broken firearm; Risky Reload reloads first (one round spent as `reloadOneInteract` spends it) then makes one Strike at the current MAP, a failure or critical failure applies `applyMisfire`, a success or critical success does not; Final Shot offered only with an unloaded firearm and 3+ black powder doses and a foe in the first increment; it spends the normal reload plus exactly three doses, a success is treated as a critical success (the Strike result and event record say `criticalSuccess`), a failure applies `applyMisfire`, Off-Guard until the start of the Gunslinger's next turn and Stunned 1 apply on every degree (assert on a success, a failure and a critical failure); a missing flat roll never skips the misfire effect with an always-effect rule; both are barred after a finisher; a changed text disables each entry; `applyMisfire` breaks the firearm through the durability model so `isBroken` is true afterwards and Risky Reload is no longer offered.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/gunslinger-feats.test.mjs tests/gunslinger-feats-exec.test.mjs tests/feat-population-audit.test.mjs` FAIL.
- [ ] **Step 4: Implement** the entries, the vocabulary branches (each guarded by `misfireRulePinned()`), the executor branches and `applyMisfire`; add `riskyReload` and `finalShot` to `GUNSLINGER_STRIKE_KINDS` and `GUNSLINGER_FIELDS` if a new field is carried; add both slugs to `reviewed` in the audit test.
- [ ] **Step 5: Run to verify they pass, then the neighbours.** The three files above plus the existing Gunslinger vocabulary and execution tests and `tests/equipment-damage.test.mjs` PASS.
- [ ] **Step 6: Commit** `feat(#1876): Risky Reload and Final Shot`.

---

### Task 3: Scatter Blast and the explosion; the audit row; version bump

**Files:**
- Modify: `scripts/firearm-state.mjs` (`GUNSLINGER_FEATS`), `scripts/dungeon-combat.mjs` (vocabulary and `executeGunslingerFeat`, a new `explodeFirearm`), `module.json` (`version`, `download`), `tests/feat-population-audit.test.mjs`
- Test: `tests/gunslinger-feats.test.mjs`, `tests/gunslinger-feats-exec.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 1's rule gate and Task 2's `applyMisfire`.
- Produces: `GUNSLINGER_FEATS` entry `scatter-blast` (`kind: "scatterBlast"`, pins: `"The firearm's range increment increases by 20 feet and the radius of its scatter increases by 20 feet."`, `"The firearm misfires, but it doesn't cause the other critical failure effects listed below."`, `"It becomes broken, and it deals its normal weapon damage to all creatures in a"`); a vocabulary entry per (firearm with a `scatter-N` trait and a loaded round, foe within the weapon's first range increment); `explodeFirearm(combat, combatant, weapon) -> { results, lines }` (breaks the firearm, then calls `rollSharedDamageAndSaves` with the weapon's normal damage formula as `parts`, `save: "reflex"`, `dc: classDcOf(actor)`, `victims` every non-defeated combatant within 20 ft of the shooter's token including the shooter).

- [ ] **Step 1 (gate): confirm the damage formula and the burst.** Read how a Strike's damage formula including property runes is obtained from the live strike (`strike.damage({ getFormula: true })` in the pf2e system); record the call and its return in a comment on `explodeFirearm`. Confirm `pf2eDistanceFeet(combatant.token, other.token, gridSize, gridDistanceFt) <= 20` as the burst membership test and that the shooter's own combatant is included. If the formula cannot be read, the explosion breaks the firearm and posts a GM note to roll the damage by hand (the test pins that fallback).
- [ ] **Step 2: Write the failing tests.** Unpinned rule: not offered, executor refuses and spends nothing. Pinned: offered only for a loaded firearm with `scatter-10` (or another `scatter-N`), a foe within the first increment, and 2 actions; a plain failure applies `applyMisfire` alone (no explosion, no victims); a critical failure applies `applyMisfire`, breaks the firearm and runs the explosion: victims are exactly the non-defeated combatants within 20 ft of the shooter (an ally 15 ft away, an enemy 15 ft away and the shooter hit; a creature 25 ft away and a defeated creature at 10 ft not), the damage is rolled once and each victim rolls its own basic Reflex save at the class DC; a success and critical success do not misfire; a GM note says the radius growth is not modelled; a firearm without the scatter trait is never offered; a changed text disables the entry. Audit: `scatter-blast` joins `reviewed`; `trick-shot` stays unmodelled with its reason in the fixture (assert the fixture row's `outcome` is not `override`).
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/gunslinger-feats.test.mjs tests/gunslinger-feats-exec.test.mjs tests/feat-population-audit.test.mjs` FAIL.
- [ ] **Step 4: Implement** the entry, the vocabulary branch, the executor branch and `explodeFirearm`.
- [ ] **Step 5: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 6: Run the neighbours.** `npx vitest run tests/firearm-state.test.mjs tests/gunslinger-feats.test.mjs tests/gunslinger-feats-exec.test.mjs tests/feat-population-audit.test.mjs tests/equipment-damage.test.mjs tests/module-manifests.test.mjs` plus every existing Gunslinger and reload test (`ls tests | grep -i "gunslinger\|firearm\|reload"`) PASS; one full suite on the branch before the PR.
- [ ] **Step 7: Commit** `feat(#1876): Scatter Blast and the firearm explosion (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1876, stays open"). Do not move the ticket to `verification` while `MISFIRE_RULE.pinned` is false: comment that the entries are off pending the owner's rule text and leave the ticket open.

---

## Gate

- **Owner review gate (blocking for the feature, not for the merge):** the owner supplies the base misfire rule text (the exact wording of the Misfires section cited above: a misfire jams the firearm, the attack is an automatic critical failure, an Interact clears the jam); a one-line change then sets `MISFIRE_RULE` (`pinned: true`, `text`, `reviewer`, `effect: "jam"`). Until then the three entries are off by construction, the merge changes no behaviour, and the ticket stays open.
- **Architecture impact:** none (edits to existing files).
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, after the rule is pinned, ticket to `verification`):** a live AI gunslinger uses each feat, with a forced failed roll to see the misfire and a forced critical failure of Scatter Blast to see the explosion and the basic Reflex saves.
- **Owner review points:** (1) the base misfire rule text; (2) Scatter Blast's +20 ft range and radius are not modelled because the module has no scatter splash or range-increment growth, so it is offered only inside the first increment; (3) the explosion's burst is centred on the shooter's token, the shooter included.
