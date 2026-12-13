# Diplomatic Solution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a Whisper Dragon rolls initiative it casts Calm on every enemy it can see within 60 feet: each target rolls the Will save and gets Calm's degree (unaffected; a -1 status penalty to attack rolls for 1 minute; a no-hostile-actions marker; the same marker that hostility from others does not end), and the dragon's own hostile action against any of them ends Calm for everyone it affected.

**Architecture:** Four hash-pinned entries (one per distinct text) in a new small table, run from #1026's initiative-reaction path (`applyInitiativeReactions` in `scripts/npc-ambush.mjs`, no round exists yet) under a new `rolledInitiative` trigger. Calm becomes a reviewed spell equivalent with three degree blocks in `data/npc-spell-equivalents.json`, applied by `applySpellEffects` (#1105), which today applies only a failure; its Charm break is generalised so one hostile action removes every Calm effect the dragon applied.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-diplomatic-solution-design.md`; builds on #1105 (spell outcomes, Charm) and #1026 (initiative-timing reactions).

## Global Constraints

- Hashes verified against the pf2e 8.7.2 packs (`descriptionHash`, `scripts/npc-prose-table.mjs`); each entry's rank is half the dragon's level rounded up, read from the dragon's own level: Whisper Dragon (Young, and Young Spellcaster) level 7, Will DC 23, hash `1449b35fe1d3cd`; (Adult, Spellcaster) level 11, DC 28, `016176bfed012a`; (Ancient, Spellcaster) level 16, DC 35, `068cca3eeff84b`; Whisper Archdragon (and Spellcaster) level 20, DC 42, `1c7e6845a0de5e` (this text says "affects", not "targets").
- Calm (pf2e 8.7.2 `spells/rank-2/calm`, 1 minute, sustained, Will save, no heightening): critical success unaffected; success a -1 status penalty to attack rolls (linked `Spell Effect: Calm`, `Qr5rgoZvI4KmFY0N`, rules `FlatModifier attack status -1`, 1 minute); failure emotion effects suppressed and it can't use hostile actions, and hostility from another creature ends it; critical failure as failure but hostility doesn't end it.
- The dragon never has to Sustain it; the break rule is "if the dragon takes any hostile action against those affected, it breaks the effect for all creatures".
- Foundry 14 only. Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- "Refs #1903, stays open"; no closing keyword even negated.

## Review Focus

- Only enemies the dragon can see within 60 feet are targeted; allies, defeated creatures, creatures beyond 60 feet or out of sight are not (Task 3).
- Each degree gives exactly its outcome, and the save uses the entry's own DC (Tasks 1, 3).
- A player-character target gets a visible marker and a GM note, not enforcement; an AI target cannot use hostile actions while the marker stands (Task 3).
- The dragon's hostile action against an affected creature ends the marker and the -1 effect on every creature it applied them to; a non-hostile action, or a hostile action against an unaffected creature, ends nothing (Task 2).
- A text that no longer matches its hash, a dragon whose level changes the rank, and a combat with no Whisper Dragon change nothing (Tasks 1, 3).
- The audit says why hostility from another creature is not modelled (Task 4).

## Planner findings

- **`applySpellEffects` applies only the failure degree** (`npc-spell-outcome.mjs:312`: any other degree returns `applied: false`), and the reviewed-equivalent table has only Charm and Sleep. Calm needs a success effect and a critical-failure marker, so Task 1 gives an equivalent optional `success` and `criticalFailure` blocks and lets `applySpellEffects` pick the block for the degree. Charm and Sleep are unchanged.
- **The success effect is a linked effect, not a condition.** The reviewed block kinds are `hostileActionBlock` and `noteMarker`; the -1 status attack penalty is the pack's own `Spell Effect: Calm`. Task 1 adds a third kind `linkedEffect` (a Compendium effect uuid) applied through the existing timed-effect creator.
- **The break rule is RAW "against those affected", not "any hostile action"** as the spec's design item 4 reads loosely: a hostile action against a creature Calm did not affect breaks nothing, and when it does break, it breaks every Calm effect that dragon applied (marker and -1 effect). Task 2 implements the rule as written in the item; the audit and the tests say so. If the owner prefers the looser reading it is a one-line change in the predicate.
- **`rolledInitiative` is not a normal trigger.** #1026's initiative triggers never go through `resolveReactions`; they are `REACTION_DEFS` rows matched by name and run from the combat-start flow (`applyInitiativeReactions`, `npc-ambush.mjs:324`, "called once every plain roll has been made"). The new trigger follows that path, and the entries live in a small table (`data/npc-initiative-spells.json`) so their DC, rank rule and hash are reviewable; a fixture-matching row `diplomatic-solution` in `REACTION_DEFS` names the trigger.
- **Calm's "hostile actions" are all hostile actions, not only against the dragon.** Charm's enforcement (`charmCandidates`) removes hostile candidates targeting the charmer; Calm must remove every hostile candidate. Task 3 adds `calmCandidates` beside it (same `NON_HOSTILE_TYPES`, `endTurn` kept).
- **Not modelled, as the spec says:** hostility from another creature ending the failure effect, and the suppression of emotion effects; the marker's text and the GM note say so.

---

### Task 1: Calm as a three-degree reviewed equivalent

**Files:**
- Modify: `scripts/npc-spell-outcome.mjs` (`SPELL_EQUIVALENT_EFFECT_KINDS`, `validateSpellEquivalentEntry`, `equivalentBlock`, `applySpellEffects` ~311), `scripts/save-outcome-effects.mjs` (`applyOutcomeEffects`, a `linkedEffect` case), `data/npc-spell-equivalents.json` (add `calm`), `data/schema/` if the equivalents schema exists
- Test: `tests/npc-spell-outcome.test.mjs` (`ls tests | grep spell-outcome`), `tests/save-outcome-effects.test.mjs`

**Interfaces:**
- Produces: equivalent entries may carry `success` and `criticalFailure` blocks of the same shape as `failure`; `applySpellEffects({ ..., degree })` uses the block for `degree` (`success`, `failure`, `criticalFailure`; a degree the entry has no block for, including `criticalSuccess`, returns `{ applied: false, via: "none", items: [], reason }`); effect kind `linkedEffect` `{ kind: "linkedEffect", uuid, durationSeconds }` (the effect created on the target through `createTimedEffectFromRules`' effect path with the Compendium effect's rules and its own name); the `calm` row: slug `calm`, `baseRank` 2, `textHash` of the pack text (computed with `spellReviewHash`), `reviewedText` the pack text, `success` `{ durationSeconds: 60, conditions: [], effects: [{ kind: "linkedEffect", uuid: "Compendium.pf2e.spell-effects.Item.Qr5rgoZvI4KmFY0N", durationSeconds: 60 }] }`, `failure` `{ durationSeconds: 60, conditions: [], effects: [{ kind: "hostileActionBlock", durationSeconds: 60, endsOn: "hostileActionBySource", scope: "all", note: "can't use hostile actions; emotion effects suppressed (not modelled); hostility from another creature ending it is not modelled" }] }`, `criticalFailure` the same marker as `failure` (the dragon's own hostile action still breaks it, as the ability text says), differing only in its note, which says hostility from others does not end it; `heightened: []`.

- [x] **Step 1: Write the failing tests.** Validator: an entry with `success`/`criticalFailure` blocks validates; a `linkedEffect` without a uuid, a bad uuid and a `success` block with a non-positive duration are problems; Charm and Sleep still validate unchanged. Resolution: `applySpellEffects` with `degree: "success"` creates the -1 effect for 60 seconds on the target (stubbed creators), `failure` and `criticalFailure` create the marker, `criticalSuccess` creates nothing and says so; the marker carries `spell: "calm"`, the source token and `scope: "all"`; Charm's failure path is byte-for-byte unchanged (existing tests).
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-spell-outcome.test.mjs tests/save-outcome-effects.test.mjs` FAIL.
- [x] **Step 3: Implement** the validator change, the `linkedEffect` kind, the per-degree block choice and the `calm` row.
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#1903): Calm as a reviewed spell equivalent with three degrees`.

---

### Task 2: The break rule and the Calm marker readers

**Files:**
- Modify: `scripts/npc-spell-outcome.mjs` (`calmMarkersOf`, `endCharmOnHostileAction` ~467, `removeMarkers`), `scripts/dungeon-combat.mjs` (`runSpellOutcomeMessage` ~22993: the `allActors` dependency)
- Test: `tests/npc-spell-outcome-charm.test.mjs` (the file holding the `endCharmOnHostileAction` tests: `grep -ln endCharmOnHostileAction tests/`), `tests/dungeon-combat-calm-break.test.mjs` (new)

**Interfaces:**
- Produces: `calmMarkersOf(actor)` (the `hostileActionBlock` markers with `spell === "calm"`) and `calmEffectsOf(actor)` (those plus the linked -1 effects stamped `saveOutcome.spell === "calm"`); the extension of `endCharmOnHostileAction`: when the hostile action's speaker is the source of a Calm effect on the victim (same source token or actor uuid as Charm's `fromCharmer`), every Calm marker and linked effect that source applied, on any creature `deps.allActors()` returns, is removed through `removeMarkers`, with one announcement naming the dragon ("Calm ends: <dragon> took a hostile action"); Charm's own removal is unchanged; `runSpellOutcomeMessage` passes `allActors: () => Array.from(game.combat?.combatants ?? []).map((c) => c.actor).filter(Boolean)`.

- [x] **Step 1: Write the failing tests.** The dragon's attack roll against a Calm-affected creature removes the markers and the -1 effects on all affected creatures, once (the `handledMessages` guard); its damaging save against an affected creature does the same; its attack against an unaffected creature and a non-hostile message remove nothing; another creature's attack on an affected one removes nothing (hostility from others is not modelled); a Charm marker from the same dragon is handled exactly as before.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/dungeon-combat-calm-break.test.mjs` plus the Charm test file FAIL.
- [x] **Step 3: Implement** the readers and the break.
- [x] **Step 4: Run to verify they pass.** PASS, Charm tests included.
- [x] **Step 5: Commit** `feat(#1903): the dragon's hostile action ends every Calm it applied`.

---

### Task 3: The trigger, the four entries and enforcement

**Files:**
- Create: `data/npc-initiative-spells.json`, `scripts/npc-initiative-spells.mjs` (validator, loader, `initiativeSpellFor(item)` by name and hash)
- Modify: `scripts/npc-reactions.mjs` (a `diplomatic-solution` row and `"rolledInitiative"` in the trigger list), `scripts/npc-ambush.mjs` (`applyInitiativeReactions` runs the new spell step), `scripts/dungeon-combat.mjs` (the live deps for the step), `scripts/npc-spell-outcome.mjs` (`calmCandidates`) and the candidate chain at `dungeon-combat.mjs:15883` (beside `charmCandidates`), `scripts/module.mjs` (load the table at `ready`)
- Test: `tests/npc-initiative-spells.test.mjs` (new), `tests/npc-ambush-initiative-spells.test.mjs` (new), `tests/npc-spell-outcome-calm-candidates.test.mjs` (new)

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: table rows `{ key: "initiative-spell|<slug>", name: "Diplomatic Solution", descriptionHash, spell: "calm", dc, rangeFeet: 60, rankRule: "halfLevelUp", reviewer, fixture: { name, descriptionHash } }` for the four hashes with DCs 23, 28, 35, 42; `loadInitiativeSpellTable()`, `getInitiativeSpellTable()`, `setInitiativeSpellTable(rows)`, `initiativeSpellFor(item)`; `executeInitiativeSpell(dragon, row, item, deps)` in `npc-ambush.mjs`: for each enemy of the dragon that is not defeated, within `rangeFeet` and seen (`deps.canSee(dragon, enemy)`), `deps.rollWill(enemy, row.dc)` then `deps.applyCalm(enemy, outcome, rank)` (the `applySpellEffects` call with the degree); `rank = Math.ceil(dragon level / 2)`; one chat line listing who was calmed and by what degree; a player-character target carries the marker with a GM whisper "Calm is not enforced for player characters; remind <name>"; `calmCandidates(candidates, actor, combat)` removing every hostile candidate (not `NON_HOSTILE_TYPES`) for an actor with a Calm marker, keeping `endTurn`.

- [x] **Step 1 (gate): the initiative step.** Read `applyInitiativeReactions` and its caller and confirm it runs after every combatant has an initiative, for NPCs the module controls, and that a dragon with the item is findable from `combatants`; record the call site in the test header. If the step cannot see the party's positions yet (tokens not placed), the entry is off with that reason and the audit says so.
- [x] **Step 2: Write the failing tests.** Table: four rows validate, each hash equals a real item's (from the fixture slice `tests/fixtures/npc-diplomatic-solution-slice.json`, built from the pack by the scratchpad scan), `initiativeSpellFor` returns each row for its own item and null for a drifted text. Execution (stubs): the targets are the visible enemies within 60 feet; each degree calls the right outcome; the rank is 4, 6, 8 and 10 for levels 7, 11, 16 and 20; a combat with no Whisper Dragon does nothing; one failing target never stops the others. Enforcement: an AI creature with a Calm marker has no hostile candidate, still has `stride` and `endTurn`; one without it is unchanged.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-initiative-spells.test.mjs tests/npc-ambush-initiative-spells.test.mjs tests/npc-spell-outcome-calm-candidates.test.mjs` FAIL.
- [x] **Step 4: Implement** the table, the loader, the executor, the trigger row, the live deps and `calmCandidates`.
- [x] **Step 5: Run to verify they pass,** then `npx vitest run tests/npc-ambush.test.mjs tests/npc-reactions.test.mjs` (`ls tests | grep -i "ambush\|initiative"` for the real names). PASS.
- [x] **Step 6: Commit** `feat(#1903): Diplomatic Solution casts Calm when the dragon rolls initiative`.

---

### Task 4: The audit and the version bump

**Files:**
- Modify: `tests/fixtures/npc-save-ability-audit.json` (regenerated; the Diplomatic Solution rows are in it) and any other audit that lists them (`grep -ln "Diplomatic Solution" tests/fixtures/*.json`), with their count constants; `module.json` (`version`, `download`)
- Test: the audit tests those fixtures belong to, `tests/module-manifests.test.mjs`

- [x] **Step 1: Regenerate the audit fixtures** with the commands named in their tests' headers. Confirm the diff moves every Diplomatic Solution row (the eight stat blocks, four hashes) to offered with a note that hostility from another creature and emotion-effect suppression are not modelled, and changes nothing else.
- [x] **Step 2: Update the count constants** to the regenerated values.
- [x] **Step 3: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [x] **Step 4: Run the neighbours.** `npx vitest run tests/npc-spell-outcome.test.mjs tests/save-outcome-effects.test.mjs tests/dungeon-combat-calm-break.test.mjs tests/npc-initiative-spells.test.mjs tests/npc-ambush-initiative-spells.test.mjs tests/npc-spell-outcome-calm-candidates.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [x] **Step 5: Commit** `feat(#1903): Diplomatic Solution audit and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1903, stays open"); the ticket moves to `verification` for the live check.

---

## Gate

- **Architecture impact:** a new `scripts/npc-initiative-spells.mjs` imported by `npc-ambush.mjs`, `dungeon-combat.mjs` and `module.mjs`: run `update-architecture-docs` in the same PR (the spec says "none expected"; the new file changes that).
- **Deployment impact:** `scripts/` and `data/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Whisper Dragon rolls initiative against a party, each enemy in sight within 60 feet rolls the save and gets its degree; the dragon then attacks one of them and every Calm effect ends.
- **Owner review points:** (1) hostility from another creature ending the failure effect, and the suppression of emotion effects, are not modelled (marker note and audit say so); (2) the break rule reads "against those affected" as written, narrower than "any hostile action"; (3) Calm is not enforced for player characters (a marker and a GM note, as Charm's is); (4) the plan depends on the initiative step seeing placed tokens (Task 3 Step 1).
