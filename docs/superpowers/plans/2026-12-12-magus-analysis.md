# Magus's Analysis Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI magus with a spent Spellstrike can use Magus's Analysis (level 1, 1 action) on a visible creature: a Recall Knowledge check through the system's own action with the best applicable knowledge skill (+1 circumstance if it hit that creature with a Strike earlier this turn), then Spellstrike recharges whatever the degree, and that creature is immune to Magus's Analysis for 1 day.

**Architecture:** One reviewed entry in the Magus feat table (`kind: "magusAnalysis"`, pinned by `verifiedText`), vocabulary entries beside Recharge Spellstrike, and a branch in `executeSpellstrikeSupport` that re-checks, rolls the system's `recall-knowledge` action, recharges through `recordSpellstrikeCharge`, and records the immunity with the #1817 actor-flag helpers.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-magus-analysis-design.md`

## Global Constraints

- The feat is a `feat` item, `actionType` `action`, `actions` 1, trait `magus`, no frequency (`feats/class/magus/level-1/maguss-analysis.json`, slug `maguss-analysis`), pinned by `verifiedText` pieces of its 8.7.2 text; a drifted text disables the entry.
- The check is the system's own Recall Knowledge action (`recall-knowledge`, statistics arcana, crafting, medicine, nature, occultism, religion, society); the module never invents a DC.
- Recharge happens on every degree and when no check could be rolled; it uses `recordSpellstrikeCharge(combat, combatantId, true)` exactly as Recharge Spellstrike does (`dungeon-combat.mjs:28498`).
- Immunity: 1 day (86400 s of world time) per target, stored on the Magus actor with the #1817 helpers (`withImmunityEntry`, `readActorImmunity`, `immunitySourceKey` in `scripts/npc-ability-immunity-record.mjs`), keyed by the analysed creature's token UUID and the slug `maguss-analysis`, so it holds across combats.
- Foundry 14 only. Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- "Refs #1874, stays open". The ticket goes to `verification` after merge (a live AI magus with a spent Spellstrike using it on a creature).

## Review Focus

- Offered only with the Spellstrike spent; with it charged there is nothing to recharge and it is not offered (Task 1).
- A creature already analysed within the day is not offered, another creature is; the window ends after 86400 s of world time and survives a new combat (Task 1 and Task 2).
- The +1 applies only after a Strike that hit that same creature earlier this turn (not a miss, not another creature, not last turn); a missing or unreadable log means no bonus (Task 1).
- A target with no identification DC (a character, or no matching skill) still recharges and still records the immunity, with a GM note and no crash (Task 2).
- The check rolling throwing or returning no outcome still recharges (Task 2).
- The Magus has none of the knowledge skills trained: the best modifier is still chosen (an untrained skill rolls), never `undefined` (Task 1).

## Planner findings

- **The spec's open question: does the system compute a Recall Knowledge DC and degree for a target creature? Yes, for an NPC target.** Read from `src/module/system/action-macros/general/recall-knowledge.ts` in the pf2e system: the variant's `use(options)` requires `options.statistic`; if no `difficultyClass` is given and the target actor is an `NPCPF2e` and the statistic is in `target.identificationDCs.skills`, it sets `difficultyClass = { value: identification.standard.dc, visible: false }`. The result of `use()` is `Promise<CheckResultCallback[]>`, each carrying the `outcome` (degree). So the DC is the system's hidden standard identification DC for the creature, and the degree comes back. When the target is not an NPC (a player character) or the chosen skill is not in `identificationDCs.skills`, no DC is supplied: the check is rolled with no degree, and the plan records that as the flat case (GM note, recharge and immunity still happen).
- **The +1 circumstance bonus is the feat's own rule.** The item has a `FlatModifier` rule (selector `skill-check`, type `circumstance`, value 1) predicated on the roll option `maguss-analysis`, so the system applies it only when that option is present. Task 2 passes the roll option `maguss-analysis` in `rollOptions` only when the event log says the Magus hit the creature this turn, and a gate step confirms on the real item JSON that the predicate is exactly `["maguss-analysis"]`. It never also adds a manual modifier (no double counting).
- **Skill choice.** The system's action lists arcana, crafting, medicine, nature, occultism, religion and society; a Lore is not in that list, so Lore is not used (the spec's "or a Lore the Magus has" is dropped and raised as an owner-review point). Among the skills in `target.identificationDCs.skills` the Magus gets the highest `actor.skills[slug].mod`; with no DC (a non-NPC target) it uses the highest modifier of the action's seven statistics.
- **"Hit earlier this turn" comes from the creature event log** (`getCreatureLog(combat, combatantId).current`, `creature-events.mjs`): a `kind: "strike"` event whose `targetIds` includes the creature and whose `outcome` is `success` or `criticalSuccess`. A Spellstrike's Strike is recorded as a strike event too.
- **Immunity reuse.** The #1817 helpers store `{ "<encoded UUID>": { "<slug>": expiry } }` under the `npcAbilityImmunity` actor flag and prune expired entries. Reusing it on the Magus (keyed by the analysed creature) needs no helper change; the only reader of that flag on an actor keys by the ability's own slug, and `maguss-analysis` is not an NPC ability slug.
- **The audit row is `unsupported`** today ("no plain 'Make a Strike.' sentence", `tests/fixtures/magus-gunslinger-feat-audit.json`); the entry makes it an `override`, so the `reviewed` list in `tests/feat-population-audit.test.mjs:77` gains `maguss-analysis`.

---

### Task 1: The reviewed entry, the skill and the strike-hit reads, and the vocabulary offer

**Files:**
- Modify: `scripts/spellstrike.mjs` (`MAGUS_FEATS`), `scripts/creature-events.mjs` (`struckAndHitThisTurn`), `scripts/dungeon-combat.mjs` (`computeSpellstrikeVocabularyEntries` ~10918), `scripts/agent-candidates.mjs` (`SPELLSTRIKE_KINDS` ~1517 and the finisher rule at ~1480), `tests/feat-population-audit.test.mjs` (`reviewed`)
- Test: `tests/spellstrike.test.mjs`, `tests/creature-events.test.mjs`, `tests/spellstrike-vocabulary.test.mjs`, `tests/feat-population-audit.test.mjs`

**Interfaces:**
- Produces: `MAGUS_FEATS` entry `"maguss-analysis"` `{ kind: "magusAnalysis", verifiedText: [...], reviewer }`, with pins that are exact substrings of the real text: `"Attempt a check to"`, `"about a creature, then recharge your Spellstrike."`, `"+1 circumstance bonus to your check if you previously hit the creature with a Strike this turn."`, `"is temporarily immune to Magus's Analysis for 1 day."`; `struckAndHitThisTurn(log, targetId): boolean` in `creature-events.mjs` (reads `log.current`; false for a missing or malformed log); `knowledgeSkillFor(actor, target): string | null` (pure, exported from `spellstrike.mjs`; the best `actor.skills[slug].mod` among `target.actor.identificationDCs.skills` intersected with `RECALL_KNOWLEDGE_SKILLS`, else the best of `RECALL_KNOWLEDGE_SKILLS`; null when the actor has no skills object); `export const RECALL_KNOWLEDGE_SKILLS = ["arcana","crafting","medicine","nature","occultism","religion","society"]`; vocabulary entries `{ kind: "magusAnalysis", itemId, slug: "spellstrike:maguss-analysis", baseSlug: "spellstrike:maguss-analysis", name, cost: 1, targetId, summary }`, one per visible foe that is not within the immunity window and only while the Spellstrike is spent; `SPELLSTRIKE_KINDS` gains `magusAnalysis` and a finisher does not bar it (it makes no Strike).

- [x] **Step 1 (gate): confirm the item facts.** Read `~/pf2e-data/packs/pf2e/feats/class/magus/level-1/maguss-analysis.json`: record in a test comment that it is a `feat`, 1 action, and that its only rule is a `FlatModifier` (`skill-check`, circumstance, 1) predicated on `maguss-analysis`; confirm the pins above are substrings of its plain text.
- [x] **Step 2: Write the failing tests.** `spellstrike.test.mjs` with the real item text: `findMagusFeat` returns the `magusAnalysis` entry; a drifted text (`1 day` to `1 hour`) disables it. `knowledgeSkillFor`: the highest modifier among the skills the target's `identificationDCs.skills` allows (not a higher skill outside that list); a target with no `identificationDCs` uses the seven; an actor with no trained knowledge skill still returns a slug; null with no skills object. `creature-events.test.mjs`: `struckAndHitThisTurn` true after a hit on that id, false after a miss, a hit on another id, a hit only in `previous`, and an empty or malformed log. `spellstrike-vocabulary.test.mjs`: with the Spellstrike spent and two visible foes both are offered (1 action each); none with it charged, none with 0 actions left, none for a foe recorded immune (`withImmunityEntry` flag on the actor with a future expiry) while the other foe is still offered, offered again once the expiry has passed, none for a foe without line of sight; the other Spellstrike entries are unchanged; a finisher this turn does not remove it. `feat-population-audit.test.mjs`: `maguss-analysis` is an `override` with `shape: "spellstrike:magusAnalysis"`.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/spellstrike.test.mjs tests/creature-events.test.mjs tests/spellstrike-vocabulary.test.mjs tests/feat-population-audit.test.mjs` FAIL.
- [x] **Step 4: Implement** the entry, the two pure helpers and the vocabulary branch (inside the `!charged` block next to the Recharge entries, reading the immunity with `readActorImmunity(actor, immunitySourceKey(o.actor, o.token), "maguss-analysis") > worldTime`), and the `agent-candidates.mjs` kind and finisher handling. Add `maguss-analysis` to the audit test's `reviewed` list.
- [x] **Step 5: Run to verify they pass, then the neighbours.** The four files above plus `tests/marked-target-requirements.test.mjs tests/dungeon-combat-spellstrike.test.mjs` PASS.
- [x] **Step 6: Commit** `feat(#1874): Magus's Analysis entry, skill choice and vocabulary offer`.

---

### Task 2: Execute the check, recharge and immunity; version bump

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeSpellstrikeSupport` ~28486 and its routing at ~28752), `module.json` (`version`, `download`)
- Test: `tests/magus-analysis-exec.test.mjs` (new), `tests/dungeon-combat-spellstrike.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 1's `knowledgeSkillFor`, `struckAndHitThisTurn`, the entry and the candidate kind.
- Produces: `executeSpellstrikeSupport` handles `candidate.kind === "magusAnalysis"`: no-op (`performed: false`, nothing spent) when the Spellstrike is already charged, the item is gone or drifted, the target is gone, defeated or not visible, or the immunity window is open; otherwise it calls `game.pf2e.actions.get("recall-knowledge").use({ actors: [actor], statistic, target: { actor, token }, rollOptions: hit ? ["maguss-analysis"] : [], event: null })` guarded by a timeout like `MANEUVER_CHECK_TIMEOUT_MS`, reads the outcome from the returned callbacks, then `recordSpellstrikeCharge(combat, combatant.id, true)`, then records the immunity through `setFlag("npcAbilityImmunity", withImmunityEntry(existing, targetKey, "maguss-analysis", now + 86400, now))`, and returns `{ performed: true, attacks: 0, text, tone: "success", gmNote }` where the GM note carries the degree (the roll card is secret) or says no DC or check was available.

- [x] **Step 1 (gate): confirm the invocation.** In `dungeon-combat.mjs`'s own helpers find how `game.pf2e.actions` is reached (`runManeuverCheck`, `:22313`, uses the legacy macro functions, which do not include Recall Knowledge); read `src/module/system/action-macros/index.ts` and `src/module/actor/actions/collection.ts` in the pf2e system for the `get("recall-knowledge")` accessor and the return of `use()`. Record the accessor and the callback shape in a comment on the new helper `runRecallKnowledge(actor, target, { statistic, rollOptions })`. If `get` is not the accessor, use the one the source shows; the unit tests mock it.
- [x] **Step 2: Write the failing tests** (`tests/magus-analysis-exec.test.mjs`, the shared `feat-execution-fixture.mjs` helpers, a stubbed `game.pf2e.actions.get`): with the Spellstrike spent, the action is used once with the best skill and `rollOptions` `["maguss-analysis"]` when the event log has a Strike hit on that creature this turn, and `[]` otherwise; the Spellstrike recharges for every degree (`criticalSuccess` to `criticalFailure`); a target with no `identificationDCs` still recharges and the GM note says no DC; the action throwing or never returning (timeout) still recharges with a GM note; the immunity is written on the Magus keyed by the target's token UUID with an expiry 86400 s ahead, a second use on that creature is refused with nothing spent and a use on another creature succeeds; it holds in a new combat and is refused at `now + 86399` and allowed at `now + 86401`; already charged returns `performed: false` and writes nothing; a drifted item text returns `performed: false`; Recharge Spellstrike and Rapid Recharge still behave as before.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/magus-analysis-exec.test.mjs tests/dungeon-combat-spellstrike.test.mjs` FAIL.
- [x] **Step 4: Implement** the branch and `runRecallKnowledge`, and route the kind in the dispatcher beside `spellstrikeRecharge` and `cascadingRay` (`dungeon-combat.mjs:28752`).
- [x] **Step 5: Bump the version.** (NOT done in the #1874 worker pass by instruction: the dispatcher bumps at merge.) `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [x] **Step 6: Run the neighbours.** `npx vitest run tests/magus-analysis-exec.test.mjs tests/spellstrike.test.mjs tests/spellstrike-vocabulary.test.mjs tests/dungeon-combat-spellstrike.test.mjs tests/feat-population-audit.test.mjs tests/creature-events.test.mjs tests/npc-ability-immunity-record.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [x] **Step 7: Commit (no push, no PR in the worker pass)** `feat(#1874): Magus's Analysis rolls Recall Knowledge, recharges Spellstrike and records the day's immunity (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1874, stays open"), then comment and move the ticket to `verification`.

---

## Gate

- **Architecture impact:** none (edits to existing files; one new pure export in `creature-events.mjs`, imported by `dungeon-combat.mjs` which already imports it).
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a live AI magus with a spent Spellstrike uses Magus's Analysis on a creature it struck this turn: a secret Recall Knowledge card for the GM with the +1 shown, the Spellstrike recharged, and the same creature not offered again that day.
- **Owner review points:** (1) a Lore skill is not used (the system's Recall Knowledge action lists only seven skills); (2) with no system DC (a player-character target) the check is rolled without a DC and the GM is told; (3) the +1 comes from the feat's own `maguss-analysis` roll option, not a module-added modifier.

## Worker notes (#1874)

- The system's variant `use` resolves the hidden DC only when `target` is an ActorPF2e or a TokenPF2e placeable (pf2e.mjs 116781-116795), so `runRecallKnowledge` passes `token.object ?? actor`, not the plan's `{ actor, token }`.
- A Spellstrike is recorded as an `ability` event (candidate type `feat`), so `kindOf` in `creature-events.mjs` now classifies a `spellstrike` feat candidate as a `strike` event; otherwise a Spellstrike hit would never give the +1.
- `FEAT_KIND_CLASS` in `form-state.mjs` gains `magusAnalysis: "other"`; `tests/fixtures/magus-spellstrike-slice.json` gains the real item.
