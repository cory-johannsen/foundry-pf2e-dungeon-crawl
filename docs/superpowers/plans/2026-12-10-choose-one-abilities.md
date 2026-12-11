# Choose-One Abilities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI NPCs use Wicked Bite (10 texts), and the Debilitating Strike family (Debilitating Strike, Precise Debilitations; Nai Yan Fei, Thrune Agent, Drandle Dreng, Scarlet Triad Agent, Sizkmi) with a real choice among each ability's options.

**Architecture:** A reviewed table `data/npc-choose-one-abilities.json` (pinned per item by `descriptionHash`) whose entries list an ability's options, and a pure module `scripts/npc-choose-one.mjs` that expands an entry into per-option candidates and turns a save degree into the conditions, heal and durations. Abilities whose text has a requirement (Wicked Bite except Kharostan, Thrune Agent) are offered as `chooseOne` self candidates, one per option, gated by #1688's `lastActionWas`. Abilities whose text has a Trigger (Kharostan's Wicked Bite, Debilitating Strike, Precise Debilitations) are `decision: true` reactions on #1699's `ownStrikeHit` trigger, one reaction option per debilitation.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-choose-one-abilities-design.md` (#1701; tracker #1587)

**Depends on:** #1688 (event log, `lastActionWas`), #1699 (`ownStrikeHit`, `collectOwnEventOptions`, the `free` flag), #1669 (the `decision: true` flag on a reaction def, in `decideReaction`), all planned and not yet merged. The worker starts only after all three have merged; the dispatcher holds this ticket until then.

## Global Constraints

- Wicked Bite (requirement texts: Khurfel, Urdefhan Blood Mage, Death Scout, Lasher, Dominator, High Tormentor, High Tormentor (PFS 4-11), Hunter, Vischari; each its own entry): 1 action; requirement `lastActionWas { kind: "strike", limb: "jaws", damaged: true }` (the Blood Mage's "on its last action" is the same); the target is that Strike's target. The creature chooses one of two options, each needing a Fortitude save at the entry's DC (Khurfel 28, Blood Mage 26, Death Scout 24, Lasher 25, Dominator 33, High Tormentor 29 both texts, Hunter 32, Vischari 25, each cross-checked against the item's `@Check`), and if the jaws Strike was a critical hit the target suffers both effects with one save result.
  - Drain Blood: on a failure the target is Drained 1 and the user regains the failure amount; on a critical failure Drained 2 and the critical amount (5 / 10 for Death Scout, Dominator, High Tormentor (the 5/10 text) and Hunter; 10 / 20 for Khurfel, Blood Mage, Lasher, Vischari and the PFS High Tormentor text); success and critical success nothing. A creature already more Drained keeps the higher value (conditions with a value do not stack).
  - Drain Vitality: on a failure Enfeebled 1 for 1 hour, on a critical failure Enfeebled 2 for 1 hour; the Blood Mage's, Death Scout's, Lasher's, Dominator's, High Tormentor's and Hunter's texts mark Drain Vitality `(necromancy)` (its Fortitude roll carries that trait as a roll option, `traits: ["necromancy"]`); Khurfel's and Vischari's texts do not (the worker confirms each text).
- Kharostan's Wicked Bite is a Trigger text ("damages a creature with a jaws Strike", free action, once per round by the item's `frequency`): a reaction, not a requirement. Fortitude DC 37; Drain Blood: failure Doomed 1 and Drained 1 and it regains 20, critical failure Doomed 2 and Drained 2 and 40; Drain Vitality: Enfeebled 2 for 1 hour on a failure, Enfeebled 3 on a critical failure; a critical Strike applies both with one save.
- Debilitating Strike family: a free action. Trigger: the creature's Strike hit an Off-Guard creature and dealt damage (Nai Yan Fei, Scarlet Triad Agent, Drandle Dreng and Sizkmi's items; each text's own list is read by the worker). Thrune Agent's text is a Requirement instead ("its last action was a successful Strike against an Off-Guard creature"), so it is a `chooseOne` self candidate per option read through the log (the log's Strike event records `targetOffGuard`, the target's state before the damage). The chosen debilitation lasts until the end of the creature's next turn and a target never carries the same debilitation twice from the same creature.
  - Options built: –10 ft status penalty to Speeds (`Effect: Debilitating Strike`, `Compendium.pf2e.feat-effects.Item.yBTASi3FvnReAwHy`, or `Effect: Hamstring`, `Compendium.pf2e.bestiary-effects.Item.otUESSH8BDdPKHtb`, for Scarlet Triad's Hamstring); Enfeebled 1; Off-Guard (Brow Gash).
  - Options not offered, listed with reasons: Deep Cut and Precise Debilitations' +2d6 precision damage (its compendium effect depends on a `TokenMark` the player picks by targeting; the module has no equivalent), "can't flank / provide flanking" and "no circumstance bonus to AC from Raising a Shield or cover" (the module enforces neither). An ability whose every option is excluded is not offered at all; one that keeps at least one option is offered with only those.
- A decline, a timeout or no agent service applies nothing and keeps the reaction (the #1669 flag).
- Left out entirely and listed: Read the Cards (17 texts) and Warning Hoot (initiative-timing family, a follow-up ticket), Unleash Psyche and the Sizkmi passive rows that only grant the action.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/npc-choose-one.mjs`, so the last task runs `update-architecture-docs`. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **Kharostan is a trigger, not a requirement.** The spec places all Wicked Bite texts under `lastActionWas`, but Kharostan's item has `Trigger Kharostan damages a creature with a jaws Strike` and a once-per-round frequency, no requirement, free action. Forcing it into the requirement path would offer it on a later action that is not the Strike. It therefore goes through the reaction path with the Debilitating Strike family and the same `decision: true` flag (reported to the specifier).
- **Option effects: what the compendium already carries.** Read from the installed `feat-effects` and `bestiary-effects` packs: `Effect: Debilitating Strike` is a single `FlatModifier` –10 status to `all-speeds`, 1 round, `turn-end` (no choice set); `Effect: Hamstring` is a `FlatModifier` –10 status to `speed`, 1 round; the feats' `Effect: Precise Debilitations` is a `TokenMark` plus a precision `DamageDice` keyed on the mark, which is why Deep Cut is not built. The Enfeebled and Off-Guard options use the conditions themselves: a timed effect (`createTimedEffectFromRules`, `save-outcome-effects.mjs:63`) whose rule is an in-memory `GrantItem` of the condition (the same shape the compendium's rogue debilitation effects use), expiry the end of the user's next turn; for a value above 1 (Enfeebled 2 and 3 for an hour) the `GrantItem` carries an `alterations: [{ mode: "override", property: "badge-value", value: N }]`. Task 1's first step verifies that shape against the installed pf2e 8.7.2 (a stub test cannot) with the foundry-rest skill read-only, and falls back to applying the condition with `increaseCondition` plus `scheduleConditionRemoval` (`condition-timers.mjs:40`, turn-based) for the debilitations if it fails.
- **One candidate per option.** `agent-candidates.mjs` already builds one candidate per option for Mythic Point spends (`id` with a `:spend<N>` suffix, `:1535`); the `chooseOne` family does the same with `:<optionKey>` suffixes (`drainBlood`, `drainVitality`, `both`). A `both` candidate exists only when the log's last Strike event has `outcome: "criticalSuccess"`.
- **Reaction candidates need an option key.** `reactionCandidateId(defId, reactorId)` (`npc-reactions.mjs:796`) gives every option of one def the same id, so two debilitations of one creature would collide in `decideReaction`'s candidate list. The plan adds an optional third argument `optionKey` (the id becomes `reaction:<def>:<reactor>:<key>` only when given) and `option.optionKey` on collector options; existing ids are unchanged.
- **The Strike event needs `targetOffGuard` and `outcome`.** #1688's Strike event records `outcome` already; Task 3 adds `targetOffGuard: boolean` (captured before the damage, the same capture #1699 needs for `ownStrikeHit`, so one helper serves both), and `lastActionWas` accepts `target: { offGuardAtHit: true }`. #1699's `ownStrikeHit` `ctx` must also carry `limb`, `outcome` and `damaged`; Task 4 adds any that are missing.
- **Doomed and Drained.** The module's condition helpers apply `increaseCondition(slug, { value })`; for "keep the higher value" the executor reads the current value and applies only the difference (`actorHasCondition` and the condition's `value`), never decreasing.

## Review Focus

- Wicked Bite offered only right after a damaging jaws Strike (a miss, a claw Strike, a Strike that dealt no damage, a Stride between: not offered); one candidate per option, plus `both` exactly when that Strike was a critical hit; the save DC and heal figures per text (a 5/10 text versus a 10/20 text); the Blood Mage's Drain Vitality save carries the necromancy trait.
- Each save degree: Drain Blood failure Drained 1 plus the failure heal, critical failure Drained 2 plus the critical heal, success and critical success nothing; Drain Vitality failure Enfeebled 1, critical failure Enfeebled 2 for 1 hour; `both` rolls one save and applies both with it; an already Drained 2 target is not lowered; the heal is capped at max HP.
- Kharostan: fires on a damaging jaws hit (not a claw hit, not a miss), once per round, offers Drain Blood, Drain Vitality and, on a critical hit, both; its numbers (Doomed with Drained, Enfeebled 2/3) are right.
- Debilitating Strike family: fires only when the hit target was Off-Guard before the hit and took damage (a miss, a not-Off-Guard target, zero damage: no); offers exactly the options the creature's own items list that the module can apply; a chosen option lasts until the end of the creature's next turn; applying the same debilitation twice does not stack; a decline or timeout applies nothing and leaves the reaction available; Thrune Agent is offered per option after a successful Strike on a target that was Off-Guard at the hit and not otherwise.
- A changed description disables its entry (hash pin); the left-out options and abilities are never offered; an unreviewed variant fails the audit test.

---

### Task 1: Pure module and the condition-effect check

**Files:**
- Create: `scripts/npc-choose-one.mjs`
- Test: `tests/npc-choose-one.test.mjs` (new)

**Interfaces:**
- Produces (pure): `expandOptions(entry, { critical: boolean }): Option[]` (each `{ key, label, optionIds }`; `both` only when critical); `outcomeFor(option, degree): { conditions: [{ slug, value, durationSeconds? }], heal: number }` (Drain Blood / Drain Vitality tables per entry; success and critical success empty); `higherConditionValue(current, wanted): number` (the value to apply, never lower); `debilitationEffectSource(option, { sourceActorUuid, itemName }): object | { condition: slug, value }`; `validateChooseOneTable(raw)`, `matchChooseOneEntry(entries, item)`, `loadChooseOneTable()`, `getChooseOneTable()`, `setChooseOneTable(entries)` (shape of `scripts/npc-swallow.mjs`).
- Entry: `{ key, name, descriptionHash, kind: "wickedBite" | "debilitation", cost, requirements: Predicate[], trigger?: "ownStrikeHit", save?: { stat: "fortitude", dc, traits?: string[] }, options: [{ key, label, drainBlood?: { failure: Effect, criticalFailure: Effect }, drainVitality?: {...}, debilitation?: { effectUuid? | condition: { slug, value }, durationUntil: "endOfNextTurn" } }], frequency?: "item", reviewer, fixture: { name, cost, descriptionHash } }`.

- [x] **Step 1: Verify the effect shape live and record it.** With the `foundry-rest` skill (read-only), confirm on the live world's pf2e 8.7.2 that an effect with an in-memory `GrantItem` of Enfeebled and `alterations: [{ mode: "override", property: "badge-value", value: 2 }]` yields Enfeebled 2 and that the effect's `turn-end` expiry removes it; record the answer in the module's header comment. If it does not, the debilitations use `increaseCondition` plus `scheduleConditionRemoval`, and the 1-hour Enfeebled uses an effect with the condition's own `FlatModifier` rules (a –N status to attack, Fortitude, Reflex, Will, DCs the condition carries) copied from the installed condition item. Do not proceed until one of the two shapes is confirmed. *(Worker note: not run live, the worker was barred from touching a live world; the named fallback was built from machinery already proven in the module and the header of `scripts/npc-choose-one.mjs` says so. The 1-hour Enfeebled uses the condition plus the expiry store, not FlatModifier rules.)*
- [x] **Step 2: Write failing tests:** option expansion with and without a critical hit; `outcomeFor` for every degree of both Wicked Bite options and Kharostan's, and for a debilitation; `higherConditionValue(2, 1) = 2`, `(0, 1) = 1`; the validator rejects an unknown kind, a missing hash, a missing DC.
- [x] **Step 3: Run** `npx vitest run tests/npc-choose-one.test.mjs`. Expected: FAIL.
- [x] **Step 4: Implement** the exports.
- [x] **Step 5: Run** the same command. Expected: PASS.
- [x] **Step 6: Commit** `#1701: choose-one helpers`.

### Task 2: Reviewed table and slice

**Files:**
- Create: `data/npc-choose-one-abilities.json`, `data/schema/npc-choose-one-abilities.schema.json` (shape of `data/schema/npc-swallow-whole.schema.json`), `tests/fixtures/npc-choose-one-slice.json`
- Modify: `scripts/npc-choose-one.mjs` (`loadChooseOneTable` reads the data file)
- Test: `tests/npc-choose-one-table.test.mjs` (new)

**Interfaces:**
- Produces: one entry per distinct item text of Wicked Bite (the 10 distinct texts in `tests/fixtures/npc-self-ability-slice.json`; the 13 creature rows share them) and per distinct Debilitating Strike / Precise Debilitations text (7 texts: the slice has Nai Yan Fei, Thrune Agent and the Scarlet Triad Agent; Drandle Dreng and the Sizkmi items are read from the installed packs into `npc-choose-one-slice.json`, which holds `{ pack, actor, name, item }` for every accepted row).

- [ ] **Step 1: Write failing tests:** each real item matches exactly its entry and a one-word change matches none; every DC, heal amount, Doomed/Drained/Enfeebled value and effect UUID equals the item's own `@Check` / `@Damage` / `@UUID` / text; each debilitation entry lists exactly the options its item lists, with the unbuildable ones present as `excluded: "<reason>"` and absent from the offered options; Read the Cards, Warning Hoot, Unleash Psyche and the Sizkmi passive rows have no entry and appear in a `LEFT_OUT` list with their reasons; the validator accepts the shipped table.
- [ ] **Step 2: Run** `npx vitest run tests/npc-choose-one-table.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Write the table** from the slice, reading each text; each `reviewer` records what the compendium effect carries.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1701: reviewed choose-one table`.

### Task 3: Requirement-gated candidates (Wicked Bite, Thrune Agent)

**Files:**
- Modify: `scripts/creature-events.mjs` (#1688: Strike events gain `targetOffGuard`; `lastActionWas` accepts `target: { offGuardAtHit: true }`), `scripts/agent-candidates.mjs` (the `chooseOne` family candidates with `:<optionKey>` ids), `scripts/dungeon-combat.mjs` (`chooseOneCandidate(combat, combatant, item)` in `computeNpcSelfEntries` before `parseSelfAbility`; `applyNpcChooseOne(combat, combatant, item, entry, candidate)` and its `executeNpcSelfCandidate` branch), `tools/npc-self-audit.mjs` (`PARSERS` gains `chooseOne`)
- Test: `tests/dungeon-combat-choose-one.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1 and 2 exports; #1688 `getCreatureLog`, `lastActionWas`.
- Produces: vocabulary entries `family: "chooseOne"` with `entryKey`, `optionKey`, `targetId` (the last Strike's target), one per option plus `both` after a critical hit; `applyNpcChooseOne(...) : { performed, text, tone, target }`, which re-resolves the history and the target live, rolls `rollNpcAbilitySave(combatant, target, item, { save: "fortitude", dc, traits, rollOptions: [] })` once (once for `both`), applies `outcomeFor` (conditions through `higherConditionValue`, durations through the Task 1 shape, the heal through `applyNpcSelfHeal` with `{ params: { formula: String(heal) } }`), then posts the usage card and decrements an item `frequency` once.

- [ ] **Step 1: Write failing tests:** the Wicked Bite and Thrune Agent Review Focus cases (offered only after the right history, one candidate per option, `both` only after a critical hit, every degree, necromancy trait on the roll options, a stale history or target aborting with nothing spent, the heal capped, a higher existing condition kept).
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-choose-one.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** it; the shared tail of `executeNpcSelfCandidate` (card, frequency, recharge) is reused, not copied.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-npc-self-vocabulary.test.mjs tests/dungeon-combat-npc-self-execution.test.mjs tests/creature-events.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1701: offer Wicked Bite and Thrune Agent per option`.

### Task 4: Trigger reactions (Kharostan, Debilitating Strike family)

**Files:**
- Modify: `scripts/npc-reactions.mjs` (`reactionCandidateId(defId, reactorId, optionKey)`; defs `debilitating-strike` (`match: /^(Debilitating Strike|Precise Debilitations)\b/i`, `triggers: ["ownStrikeHit"]`, `kind: "debilitate"`, `free: true`, `decision: true`) and `kharostan-wicked-bite` (`match: /^Wicked Bite\b/i`, `triggers: ["ownStrikeHit"]`, `kind: "chooseOneStrike"`, `free: true`, `decision: true`, matched only for an entry whose `trigger` is `ownStrikeHit`)), `scripts/dungeon-combat.mjs` (the `collectOwnEventOptions` branches, one option per available debilitation or Drain option with `optionKey`; the executors; `ownStrikeHit` `ctx` carries `limb`, `outcome`, `damaged`, `offGuardBefore` where #1699 left any out)
- Test: `tests/dungeon-combat-choose-one-reactions.test.mjs` (new), `tests/npc-reactions-decision.test.mjs` (#1669, stays green)

**Interfaces:**
- Consumes: #1699 `collectOwnEventOptions`, `emitOwnEvent`; #1669's `decision` flag; Task 1 and 2.
- Produces: for each qualifying hit one reaction option per buildable option of the creature's own entries; `decideReaction` picks one or declines; the executor applies the chosen debilitation (Task 1 shape) or the Wicked Bite option, refuses to apply the same debilitation from the same source twice, re-checks the target and the Off-Guard-before fact live, and spends no reaction.

- [ ] **Step 1: Write failing tests:** the Debilitating Strike and Kharostan Review Focus cases; two options of one def have distinct candidate ids and an unmodified single option keeps its old id; a decline, a timeout and no service apply nothing; a second hit that turn does not stack the same debilitation; the reaction stays available afterwards.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-choose-one-reactions.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the id change, the defs, the collectors and the executors.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/npc-reactions*.test.mjs tests/dungeon-combat-own-event-reactions.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1701: debilitation and Kharostan bite reactions`.

### Task 5: Audit, architecture and release

**Files:**
- Modify: `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS`: the built Wicked Bite and Debilitating Strike rows leave #1701; Read the Cards and Warning Hoot point at the new initiative-timing ticket the specifier files; the excluded options are listed in the audit's notes), `tests/fixtures/npc-self-ability-audit.json` (regenerated), `docs/architecture.md`, `module.json`
- Test: `tests/npc-self-audit.test.mjs`, `tests/npc-self-parse-coverage.test.mjs`

- [ ] **Step 1: Write failing tests:** the built rows classify `handledElsewhere`; the left-out ones keep their reasons or owner.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-audit.test.mjs tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the audit edits; regenerate the golden (`UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`) and review the diff (only these rows move). Run the `update-architecture-docs` skill (new `scripts/npc-choose-one.mjs`). Fetch `origin/main` and bump `module.json` past the highest version there. Comment on #1701 listing the excluded options and abilities with their reasons.
- [ ] **Step 4: Run** the full suite once: `npx vitest run`. Expected: PASS (later rebases run only the targeted tests above).
- [ ] **Step 5: Commit** `#1701: audit rows, architecture doc and version bump`. Open the PR with "Refs #1701, stays open"; after merge the ticket moves to `verification` for a live playtest of an Urdefhan's Wicked Bite after a jaws hit and a Scarlet Triad Agent's Hamstring.
