# Creature Event Log and History Abilities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI NPCs use Paracountess's Parry, Rime Shield (4 texts), Soulfire Inhalation (2), Feed on Blood, Feast on Illness, Keep Up With Me!, Rampant Growth, Consume Thoughts and Drain Dreams only when the history their requirement names really happened.

**Architecture:** A per-creature event log (`scripts/creature-events.mjs`, a combat flag) written from the one place every executed candidate already passes through (`dungeon-combat.mjs`, the `recordLastAction` call), plus three requirement predicates read from it. A reviewed table `data/npc-event-history-abilities.json` (pinned per item by `descriptionHash`) carries each entry's predicates, effect and rider explicitly, so the requirement grammar is untouched. `computeNpcSelfEntries` / `executeNpcSelfCandidate` carry a new `eventHistory` family beside `swallowWhole`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-creature-event-log-design.md` (#1688; tracker #1586, #1587)

**Depends on:** #1672 (planned, not yet merged): `scripts/ability-memory.mjs` and the `ctx` argument threaded into `npcSelfRequirementHolds`. The worker starts Task 1 only after #1672 has merged; if it has not, the dispatcher holds this ticket.

## Global Constraints

- Log entry: `{ round, index, kind: "strike" | "move" | "ability" | "cast" | "other", name, outcome?: "criticalSuccess" | "success" | "failure" | "criticalFailure", targetIds: string[], damagedIds: string[], limb?: string, move?: { mode: string, feet: number } }`. Kept per combatant for the current and the previous turn only (`current`, `previous`), `index` counts that turn's actions from 0; cleared at combat end. `heldHpAtTurnEnd: { [creatureId]: number }` is the snapshot taken when the creature's turn ends.
- Predicates (closed set):
  - `lastActionWas { kind?, name?, minFeet?, mode?, limb?, success?: true, damaged?: true, target?: { condition?: slug, trait?: slug } }`: the previous action of this turn (`current` last entry) satisfies every given field; `success` means success or critical success; `damaged` means the Strike or ability damaged at least one creature; `minFeet` needs `move.feet >= minFeet` and `move.mode` equals `mode`; `target` is read against the entry's first target.
  - `usedAbilityRecently { name, window: "turn" | "lastTurn" | "minute" }`: an `ability` entry of that name in the window (`minute` = within 60 seconds of `game.time.worldTime`, stored on the entry as `worldTime`).
  - `heldCreatureTookDamage { source: "swallowed" | "grabbed", noOtherAction: true }`: a creature the user holds has fewer HP than `heldHpAtTurnEnd[id]`, and the current turn has no entry yet.
- Entries (each pinned by `descriptionHash`, wording as written; the item's own text is the source of every number):
  - Paracountess's Parry (Vorrea Talminari): 1 action; `lastActionWas { name: "Arcane Strike" }`; compendium `Effect: Paracountess's Parry` (`Compendium.pf2e.bestiary-effects.Item.Ahn0Nqsus9vyPiN9`).
  - Rime Shield (Rime Dragon Young/Adult/Ancient, Rime Archdragon; 4 texts): free action; `lastActionWas { kind: "move", mode: "fly", minFeet: 40 }`; `Effect: Rime Shield` (`gvCHmUQ2WxTdBKLq`, +2 AC) and temporary HP 5 / 10 / 15 / 20 respectively, until the end of its next turn (each text its own entry).
  - Soulfire Inhalation (Vavakia, Mogaran; 2 texts): 1 action; `lastActionWas { name: "Soulfire Breath" }`; heals 10 per creature in that entry's `damagedIds`, the excess over max HP as temporary HP for 1 minute.
  - Feed on Blood (Void Zombie): 1 action; `lastActionWas { kind: "strike", limb: "feeding tendril", success: true }`; regains 4; the target gets Drained 1 until it receives healing of any kind (a flag `endsOnHealing` on the condition, removed by an `updateActor` hook when HP rises).
  - Feast on Illness (Furnerico): 1 action; `lastActionWas { kind: "strike", limb: "pseudopod", success: true, target: { condition: "sickened" } }`; gains 30 temporary HP and `Effect: Feast on Illness` (`jjSMbM3FCI3gLXCz`), 1 minute.
  - Keep Up With Me! (Drill Sergeant): 1 action; `lastActionWas { kind: "strike", success: true }`; one ally within 30 ft (not a troop) gets `Effect: Keep Up With Me!` (`TMxGd734w9od0C8O`) until the start of the sergeant's next turn; the troop clause is never applied (troops are never chosen).
  - Rampant Growth (Tendriculos): 1 action; `heldCreatureTookDamage { source: "swallowed", noOtherAction: true }`; regains 3d8, removes Fatigued and Slowed, lowers Enfeebled by 2.
  - Consume Thoughts (Caulborn): 1 action; `lastActionWas { kind: "strike", limb: "hand", success: true }`; the Strike's target makes a Will DC 25 save: success nothing; failure Stupefied 2 for 1 minute and the user regains 1d12; critical failure Stupefied 3 for 1 minute, regains 2d12 and, if the target was already Stupefied, it is also Confused for 1 round; whatever the outcome the target is immune to Consume Thoughts for 1 minute (the existing `abilityImmunity` flag).
  - Drain Dreams (Natbakh): 1 action; once per round (the item's frequency); `lastActionWas { kind: "strike", limb: "jaws", success: true, damaged: true }`; the target makes a Will DC 34 save: success nothing; failure Stupefied 1 and critical failure Stupefied 2 (no expiry set: "1 week" outlasts a dungeon session), and the user regains 32 only when the target becomes Stupefied this way; a target already Stupefied gives no healing and its value rises by 1, to a maximum of 5.
- Rider and effect targets come from the log (the last action's first target; Soulfire's `damagedIds`) and are re-checked live at execution.
- Temp HP never lowers an existing larger value.
- Left out and listed with reasons, each never offered: My Turn! (similarity to an earlier activity cannot be evaluated), Heart Break (needs Hold the Heart with its bloodstone and recharge), Painted Replica (an engulf model), Revealing Hypothesis (a precision rider on a marked creature), Parasitic Rejuvenation (see findings), Eye Pluck and Tooth Tug (see findings). Barghest Feed and Suck Blood are not history abilities and stay with their own families. Wicked Bite (13 texts) stays with #1701 and its audit row names #1701.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/creature-events.mjs`, so the last task runs `update-architecture-docs`. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **One write funnel exists.** Every executed candidate passes `dungeon-combat.mjs` at the `recordLastAction(applyCandidateToTurnState(...))` call (around `:26618`), with the `candidate` and its `executionResult` in hand. The event is built there by a pure `buildEvent(candidate, executionResult, { round, index, worldTime })`, so no per-executor write is added. What the executors must report is the only per-path work: `outcome`, `targetIds`, `damagedIds` and `move: { mode, feet }`. `strikeRecordsOf(candidate, executionResult)` already gives Strike outcomes and targets (the funnel's own source for `lastAction.strike`); the worker checks which of the npcSave/area (Soulfire Breath), `npcMove` and `stride` executors lack `damagedIds` or `move` and adds them to their result objects (Task 2 names this).
- **`lastActionSatisfies` is not replaced.** Its existing callers (`dungeon-combat.mjs:17829`, `:17878`, the feats) keep reading `turnState.lastAction`; `lastActionWas` is a new predicate over the log, tested against the same Strike cases to prove agreement (the spec's "generalizes" is met without touching live callers).
- **The held-creature snapshot needs a turn-end hook.** Nothing stores a creature's HP at the end of its turn. `Hooks.on("updateCombat")` (`module.mjs:1232`) sees the turn change; the previous combatant's held creatures (the `swallows` flag, `dungeon-combat.mjs:15150`; `currentGrabTarget` for grabbed) have their HP written to `heldHpAtTurnEnd`. A creature swallowed or grabbed after that snapshot has no entry and so reads as "no damage".
- **Parasitic Rejuvenation is left out (decided).** Its requirement is damage "from wraithvine venom (either from itself, or from a wraithvine child's venom)". The log records that a held creature's HP dropped, not the source of the damage; reading "any damage" would be a house simplification of the rule. It is listed (never offered) with that reason. Rampant Growth says only "has taken damage since the end of its last turn" and is built.
- **Eye Pluck and Tooth Tug are left out (decided, whole-text rule).** Eye Pluck: a critical failure's –4 sight penalty lasts until full HP or a healing spell and a blinding clause follows when every eye is damaged; the module has no per-eye state. Tooth Tug: its loss of a tooth carries a flat check to Cast a Spell the module cannot enforce on the creature's casts, plus a Thievery-versus-Fortitude check. Consume Thoughts and Drain Dreams are covered end to end by existing pieces (a Will save through `rollNpcAbilitySave`, `increaseCondition`, timed condition removal through `scheduleConditionRemoval`, the `abilityImmunity` flag, `applyNpcSelfHeal`) and are built.
- **Feed on Blood's "until healing" needs one small hook.** The module has no "ends on healing" lifetime. Task 5 adds an `updateActor` hook that removes a condition flagged `flags.pf2e-dungeon-crawl.endsOnHealing` when `system.attributes.hp.value` rises. The hook is registered next to the other `Hooks.on("updateItem"...)` registrations in `module.mjs`; no new hook family, deployment impact still none.
- **Keep Up With Me!** is an ally-effect with an eligibility rule on the last action: it reuses the ally-buff machinery (`resolveAllyBuffTargets`, `applyNpcAllyEffect`, `dungeon-combat.mjs:9040`, `:21500s`) with a `lastActionWas` gate and `excludeTraits: ["troop"]` on the ally filter.
- **Arcane Strike and Soulfire Breath are recorded by name.** Neither is modelled specially; `buildEvent` records an `ability` entry named from the executed item, so `name` comparison (slug-normalized, as `actionItemSlug`) works for both whatever executor ran them.
- **Evaluator context.** `npcSelfRequirementHolds(predicate, actor, opponents, ctx = {})` gains `ctx.events` (the combatant's log); #1672 and #1686's plans thread the same fourth argument, so the worker merges the fields into one `ctx` object rather than adding another parameter.

## Review Focus

- `lastActionWas`: a Fly of 35 ft versus 40 ft; a Fly in `land` mode; a Strike that missed; the wrong limb; success versus damaged (a hit fully resisted is a success, not damaged); a target without Sickened for Feast on Illness; an action two back is not "last".
- Log lifetime: written for Strikes, Flies, abilities and casts; the previous turn's entries readable next turn and gone the turn after; cleared at combat end; `usedAbilityRecently` windows (this turn, last turn, 60 seconds of game time just inside and just outside).
- Held creature: damage after the turn-end snapshot counts, damage before it does not, a second action this turn blocks it, a creature grabbed after the snapshot gives none, the swallowed creature leaving ends it.
- Soulfire Inhalation heals 10 per damaged creature (zero damaged: not offered), the excess as temp HP never lowering a larger value; Rime Shield's four temp HP values match their own texts.
- Consume Thoughts: success nothing but the immunity still set; failure Stupefied 2 and 1d12; critical failure Stupefied 3, 2d12 and Confused only if already Stupefied; offered again within the minute: no. Drain Dreams: failure on an unstupefied target heals 32; on an already Stupefied target no heal and +1; capped at 5.
- Feed on Blood: Drained 1 ends on the target's next healing of any amount, and not before; unrelated HP loss does not end it.
- A changed description disables its entry (hash pin); the left-out rows are never offered and an unreviewed variant fails the audit test.

---

### Task 1: Event log module, predicates and context

**Files:**
- Create: `scripts/creature-events.mjs`
- Test: `tests/creature-events.test.mjs` (new)

**Interfaces:**
- Consumes: #1672's `scripts/ability-memory.mjs` (same flag style).
- Produces (pure unless stated):
  - `buildEvent(candidate, executionResult, { round, index, worldTime }): Event`
  - `appendEvent(log, event): CreatureLog`, `rollTurn(log): CreatureLog` (current becomes previous, previous dropped), `snapshotHeld(log, hpById): CreatureLog`, `emptyLog(): { current: [], previous: [], heldHpAtTurnEnd: {} }`
  - `lastActionWas(log, predicate, { conditionsOf, traitsOf }): boolean`, `usedAbilityRecently(log, predicate, { round, worldTime }): boolean`, `heldCreatureTookDamage(log, predicate, { heldIds, hpOf }): boolean`
  - (impure, in the same file) `getCreatureLog(combat, combatantId)`, `setCreatureLog(combat, combatantId, log)`, `clearCreatureEvents(combat)`; the flag is `creatureEvents` `{ [combatantId]: CreatureLog }`.

- [x] **Step 1: Write failing tests:** every Review Focus predicate case (including the Strike cases cross-checked against `lastActionSatisfies` from `npc-strike-shapes.mjs` for agreement), the lifetime and window cases, `buildEvent` for a Strike (outcome and targets from `strikeRecordsOf`-shaped records), a Fly (`move`), an ability named from `candidate.name`, a cast.
- [x] **Step 2: Run** `npx vitest run tests/creature-events.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the exports above; the flag helpers mirror `ability-memory.mjs`.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1688: creature event log and history predicates`.

### Task 2: Wire the log into combat

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (the funnel at `recordLastAction`, `npcSelfRequirementHolds` gains the three cases reading `ctx.events` and `ctx.held`, the npcSave/area, `npcMove` and `stride` executors report `damagedIds` / `move`), `scripts/module.mjs` (the turn-end snapshot in the existing `updateCombat` hook, and the combat-end clear beside `endForms`)
- Test: `tests/dungeon-combat-creature-events.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1 exports.
- Produces: after each executed candidate the actor's log holds its event; at a turn change the previous combatant's `heldHpAtTurnEnd` holds each held creature's HP (swallowed via the `swallows` flag, grabbed via `currentGrabTarget`) and the log rolls over when that creature's next turn starts; `npcSelfRequirementHolds(predicate, actor, opponents, ctx)` with cases `lastActionWas`, `usedAbilityRecently`, `heldCreatureTookDamage`.

- [x] **Step 1: Write failing tests** (stub combat as `dungeon-combat-npc-self-execution.test.mjs` does): a Strike, a Stride-with-fly of 45 ft and a Soulfire-Breath-like save ability each leave the right event (with `damagedIds`); a turn change snapshots held HP; the rollover keeps one previous turn; combat end clears; the evaluator cases answer from the log.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-creature-events.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the wiring; add `damagedIds` / `move` to only those executor results that lack them (read each executor's return before editing).
- [x] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-npc-self-execution.test.mjs tests/npc-strike-shapes*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1688: write the creature event log from the action funnel`.

### Task 3: Reviewed table

**Files:**
- Create: `data/npc-event-history-abilities.json`, `data/schema/npc-event-history-abilities.schema.json` (shape of `data/schema/npc-swallow-whole.schema.json`), `tests/fixtures/npc-event-history-slice.json`, `scripts/npc-event-history.mjs` (validation, `matchEventEntry(entries, item)`, `loadEventTable`, `getEventTable`, `setEventTable`, the shape of `scripts/npc-swallow.mjs`)
- Test: `tests/npc-event-history-table.test.mjs` (new)

**Interfaces:**
- Entry: `{ key, name, descriptionHash, cost, requirements: Predicate[], effect?: { uuid }, tempHp?: number, heal?: { formula } | { perDamaged: 10, excessAsTempHp: true, tempHpMinutes: 1 }, rider?: { kind: "condition", slug, value, endsOnHealing?: true } | { kind: "saveOutcomes", save, dc, immunityMinutes?, outcomes: {...} } | { kind: "allyEffect", rangeFeet: 30, excludeTraits: ["troop"] } | { kind: "healConditions", remove: string[], reduce: { slug: "enfeebled", by: 2 } }, frequency?: { max, per }, reviewer, fixture: { name, cost, descriptionHash } }`.

- [x] **Step 1: Write failing tests:** each of the real texts in the fixture (copied from `tests/fixtures/npc-self-ability-slice.json`: the nine abilities' 14 texts plus Parasitic Rejuvenation, Eye Pluck, Tooth Tug, My Turn!, Heart Break, Painted Replica, Revealing Hypothesis) matches exactly its own entry and a one-word change matches none; every heal formula, DC, damage figure and effect UUID equals the item's own `@Damage` / `@Check` / `@UUID`; Rime Shield's four entries differ by temp HP and each matches only its own text; the left-out items have no entry and appear in a `LEFT_OUT` list with their reasons; the validator rejects an unknown predicate or rider kind and a missing hash.
- [x] **Step 2: Run** `npx vitest run tests/npc-event-history-table.test.mjs`. Expected: FAIL.
- [x] **Step 3: Write the table and module** by reading each fixture text; confirm the Drill Sergeant's effect `TMxGd734w9od0C8O` and Furnerico's `jjSMbM3FCI3gLXCz` exist in the installed pf2e packs and record that in each `reviewer`.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1688: reviewed event-history ability table`.

### Task 4: Offer the entries

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`computeNpcSelfEntries` gains an `eventHistoryCandidate(combat, combatant, item)` step before `parseSelfAbility`, beside `swallowCandidate`), `tools/npc-self-audit.mjs` (`PARSERS` gains `eventHistory`)
- Test: `tests/dungeon-combat-npc-event-history-vocabulary.test.mjs` (new)

**Interfaces:**
- Produces: `async function eventHistoryCandidate(combat, combatant, item): { entry, targetId, damagedIds } | null` (re-resolved live by the executor) and vocabulary entries with `family: "eventHistory"`, `targetId` (the last action's target, or the chosen ally for Keep Up With Me!), `affectedIds`, `summary`.

- [x] **Step 1: Write failing tests:** each entry offered exactly when its history holds and its cost fits, not offered when the log is empty or stale or the frequency is spent, not offered at full HP for the heal entries (Rampant Growth, Soulfire when nothing to gain still offers temp HP: offered when at least one creature was damaged), Keep Up With Me! picks the nearest eligible ally within 30 ft and never a troop, Drain Dreams respects once per round.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-event-history-vocabulary.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** it, reading the log through `getCreatureLog` and passing `ctx` to `npcSelfRequirementHolds`.
- [x] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-npc-self-vocabulary.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1688: offer event-history abilities`.

### Task 5: Execute the entries

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeNpcSelfCandidate` branch and `applyNpcEventHistory(combat, combatant, item, entry, candidate)`), `scripts/module.mjs` (the `endsOnHealing` hook)
- Test: `tests/dungeon-combat-npc-event-history-execution.test.mjs` (new)

**Interfaces:**
- Consumes: Task 4 `eventHistoryCandidate`; `applyNpcSelfHeal`, `rollNpcAbilitySave`, `agentSelfEffectSource`, `applyNpcAllyEffect`, `scheduleConditionRemoval`, the `abilityImmunity` flag write (as `applyNpcAllyHeal`, `dungeon-combat.mjs:21700s`).
- Produces: `applyNpcEventHistory(...) : { performed, healed?, text, tone, target?, gmNote? }`.

- [x] **Step 1: Write failing tests:** the Review Focus execution cases for each entry (effect-only: Parry, Rime Shield with its four temp HP values keeping a larger one, Feast on Illness; Soulfire 10 per damaged creature and excess to temp HP for 1 minute; Feed on Blood's Drained 1 flagged and removed on the target's next healing but not by damage; Keep Up With Me! effect on the ally; Rampant Growth heal plus removal of Fatigued and Slowed and Enfeebled −2; Consume Thoughts at all four degrees with the immunity; Drain Dreams at all four degrees, +1 on an already Stupefied target, cap 5); a stale history or target at execution aborts with nothing spent; frequency decremented once; the usage card posted.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-event-history-execution.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** `applyNpcEventHistory` and the hook; the shared tail of `executeNpcSelfCandidate` (card, frequency, recharge) is reused, not copied.
- [x] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-npc-self-execution.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1688: execute event-history abilities`.

### Task 6: Audit, architecture and release

**Files:**
- Modify: `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS`: the built abilities leave #1688; My Turn!, Heart Break, Painted Replica, Revealing Hypothesis, Parasitic Rejuvenation, Eye Pluck, Tooth Tug become `neverOffered` with their reasons; Wicked Bite's row names #1701), `tests/fixtures/npc-self-ability-audit.json` (regenerated), `docs/architecture.md`, `module.json`
- Test: `tests/npc-self-audit.test.mjs`, `tests/npc-self-parse-coverage.test.mjs`

- [ ] **Step 1: Write failing tests:** the built abilities classify `handledElsewhere`; the left-out ones keep their `neverOffered` reasons; Wicked Bite's owner is #1701.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-audit.test.mjs tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the audit edits; regenerate the golden (`UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`) and review the diff (only these rows move). Run the `update-architecture-docs` skill (new `scripts/creature-events.mjs` and `scripts/npc-event-history.mjs`). Fetch `origin/main` and bump `module.json` past the highest version there. Comment on #1688 listing every left-out ability with its reason.
- [ ] **Step 4: Run** the full suite once: `npx vitest run`. Expected: PASS (later rebases run only the targeted tests above).
- [ ] **Step 5: Commit** `#1688: audit rows, architecture doc and version bump`. Open the PR with "Refs #1688, stays open"; after merge the ticket moves to `verification` for a live playtest of Rime Shield after a long Fly and Rampant Growth.
