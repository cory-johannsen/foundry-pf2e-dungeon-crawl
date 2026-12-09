# Magus Spellstrike State, Candidate and Feats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give AI magi Spellstrike: the charge state, Spellstrike and Recharge Spellstrike as candidates, the Spellstrike predicates, and a first reviewed slice of Magus feats (Spell Swipe, Cascading Ray, Lunging Spellstrike, Distracting Spellstrike, Rapid Recharge).

**Architecture:** The charge lives in `agentFeatureState` (`scripts/agent-feature-state.mjs`) as a per-combatant `spellstrike` record. A new `scripts/spellstrike.mjs` holds the pure rules (legal spells, weapons, recharge triggers, the reviewed feat table pinned to item text). Two predicates join `scripts/feat-requirement-predicates.mjs` and `scripts/marked-target-requirements.mjs`. `scripts/dungeon-combat.mjs` gets the candidate builder, the executor (the existing Strike path plus the spell's own effect) and the recharge hooks. This supersedes the 2026-10-09 plan (PR #1132), which patched plan documents that have since been built and used a stored-spell model that is not the rules (see below).

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-actor-magus-gunslinger-feat-actions-design.md` (the Magus half; #1389, split from #997). Firearms are #1390.

## Global Constraints

- Closed world (#992): unknown state is false; a feat whose requirement is not checkable and true is not offered.
- Rules as written (Spellstrike class feature, remaster): the spell is cast during the Spellstrike, not stored. Frequency "until recharged": after a Spellstrike it cannot be used again until recharged. Recharge by the 1-action Recharge Spellstrike (concentrate), by casting a conflux spell that takes at least 1 action, or by a feat that says so. A Spellstrike counts as two attacks for MAP but the penalty applies only after it completes. A spell attack roll uses the Strike's result for both; a save spell lets the target save normally unless the Strike critically failed, which disrupts the spell (the slot is still spent). Legal spells: 1 or 2 actions to cast, needing a spell attack roll or a saving throw, single target.
- The Spellstrike starts charged at the start of a combat.
- Spell slots follow the system: casting goes through `entry.cast`.
- Spellstrike with an area spell, non-magus Spellstrike users (#998) and player characters are out of scope.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/spellstrike.mjs`, so Task 6 runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and corrections to the spec

- **Charge model.** The spec says a charge stores a spell (`spellId`, `spellRank`) and is cleared when "the stored Strike is made" or expires at end of turn. That is not RAW (see Global Constraints). The record is `{ charged: boolean }`; what a feat needs about the last Spellstrike (hit, spell rank, slot or not, damage types) rides on the turn state's `lastAction`, which already records Strikes (`recordLastAction`, `scripts/agent-candidates.mjs`). `spellstrikeChargedWith` is dropped.
- **Where Magus feats live.** #1118's `FEAT_ACTION_OVERRIDES` takes only `sequence` entries whose step kinds are `stride | skillCheck | strike | save | applyEffect`; there is no spell step. So the reviewed Magus table is its own, in `scripts/spellstrike.mjs`, pinned to item text with the same drift rule as `findFeatActionOverride` (every `verifiedText` string must occur in the item's plain text, else the entry is disabled). `FEAT_ALLOWLIST.magusGunslinger` stays empty (it gates the parser's shapes, which none of these feats pass).
- **First slice.** Spellstrike, Recharge Spellstrike, conflux recharge, Rapid Recharge, Spell Swipe, Cascading Ray, Lunging Spellstrike, Distracting Spellstrike. The rest of the spec's list is not in this plan because each needs machinery that does not exist yet: Devastating Spellstrike (emanation), Shattering Spellstrike (breaking an improvised weapon), Meteoric, Overwhelming and Dispelling Spellstrike, Whirlwind Spell, Arcane Shroud, Sustaining Steel, Maelstrom Flow, Double and Split Spellstrike, Magus's Analysis (Recall Knowledge). The specifier is told; they stay in the audit as unsupported rows.
- **Executor path.** Extract the post-roll half of `castAttackSpellAndApplyRoll` and `castSpellAndApplySave` (`scripts/dungeon-combat.mjs`) into `applyAttackSpellOutcome(combatant, target, spell, outcome, castOptions)` and `applySaveSpellOutcome(combatant, target, spell, save, castOptions)`; the existing functions call them, so their tests are the safety net. Spellstrike then: `entry.cast(spell, ...)`, the Strike via `rollAndApplyStrikeAtVariant` at the current MAP variant, then the matching helper with the Strike's outcome (attack spell) or the target's own save (save spell, skipped on a critical failure), then `mapIncrement += 2`.
- **Eligible spell test:** `system.time.value` is "1" or "2" (or "1 to 2"), the spell has the `attack` trait or a `system.defense.save`, and no `system.area`; focus spells are allowed, cantrips are allowed, excluded spells come from a short reviewed list in the module (empty to start).

## Review Focus

- Spellstrike offered with the charge spent: never. Offered with no melee Strike, no eligible spell or no target in reach: never.
- A critical-failure Strike with a save spell: the slot is spent, no spell effect, the charge is spent.
- MAP: the Strike rolls at the current penalty and the next attack this turn is penalised as two attacks.
- Spell Swipe: two Strikes against two adjacent foes in reach, both at the same MAP, increase only after both.
- Cascading Ray after a missed Spellstrike, after a non-energy spell, or after a different action: not offered.
- A conflux spell cast recharges; a non-conflux focus spell and a cantrip that is not a conflux spell do not.
- Charged state at the start of a combat, and in a second combat: charged again; nothing leaks across combats.
- A feat whose pinned text drifted: not offered, warned once.

---

### Task 1: Charge state, predicates, requirement parsing

**Files:**
- Modify: `scripts/agent-feature-state.mjs`
- Modify: `scripts/feat-requirement-predicates.mjs`
- Modify: `scripts/marked-target-requirements.mjs`
- Test: `tests/agent-feature-state.test.mjs`, `tests/feat-requirement-predicates.test.mjs`, `tests/marked-target-requirements.test.mjs`

**Interfaces:**
- Produces: `emptyFeatureState()` and `normalized()` gain `spellstrike: {}` (keyed by combatant id); `withSpellstrike(state, combatantId, { charged })`, `getSpellstrikeCharged(state, combatantId): boolean` (never recorded means charged only when the combat has started, see Step 3); `recordSpellstrikeCharge(combat, combatantId, charged)` (async, never throws, same pattern as `recordOathInvoked`). Predicates `spellstrikeCharged` and `lastActionWasSpellstrike` added to `STATEFUL_PREDICATE_TYPES` and `statefulPredicateHolds`; `buildFeatureContext` gains `spellstrikeCharged: boolean` and `lastSpellstrike: { hit, spellRank, fromSlot, damageTypes } | null` read from `lastAction.spellstrike`.
- Requirement text parsed (in `marked-target-requirements.mjs`): "Your Spellstrike is charged" (also with the link label form "Your Spellstrike is charged", and joined with "You have a hand free," by "and") gives `{ type: "spellstrikeCharged" }`; "Your last action was a successful Spellstrike" gives `{ type: "lastActionWasSpellstrike", success: true, energyDamage?: true }` when followed by "and the spell you cast dealt energy damage (...)".

- [ ] **Step 1: Write the failing tests:** state round trip (set, read, unset combatants default); default charged for a combatant with no record in a combat with `started === true` and not charged outside combat or with no combat; predicate truth table (charged/uncharged/no ctx, last-action cases: not a Spellstrike, a missed Spellstrike, a hit with a fire spell, a hit with a non-energy spell for the energy variant); the parser maps the real Requirements strings of Spell Swipe, Distracting Spellstrike ("You have a hand free, and your Spellstrike is charged."), Cascading Ray, and leaves the other 88 audited requirement strings unchanged (compare against the audit fixture).
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/agent-feature-state.test.mjs tests/feat-requirement-predicates.test.mjs tests/marked-target-requirements.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** Absent record means "charged" while `combat.started` (RAW starts charged), so no start-of-combat hook is needed; the first Spellstrike writes `charged: false` and a recharge writes `true`. The flag lives on the Combat document, so it is gone with the combat.
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: Spellstrike charge state and predicates (Refs #1389)"
```

### Task 2: Spellstrike rules and the reviewed Magus table

**Files:**
- Create: `scripts/spellstrike.mjs`
- Create: `tests/fixtures/magus-spellstrike-slice.json` (the real items: Spellstrike, Spell Swipe, Cascading Ray, Lunging Spellstrike, Distracting Spellstrike, Rapid Recharge, plus a conflux focus spell and a non-conflux focus spell, from the pf2e packs; the Magus items are already in `tests/fixtures/magus-gunslinger-feat-audit.json`)
- Test: `tests/spellstrike.test.mjs`

**Interfaces:**
- Produces:
  - `spellstrikeEligibleSpell(spell): boolean` (rules above).
  - `isConfluxSpell(spell): boolean` (focus spell with the `conflux` trait) and `rechargesSpellstrike({ spell, cost }): boolean` (conflux and `cost >= 1`).
  - `MAGUS_FEATS`: `Map<slug, { kind: "spellSwipe" | "cascadingRay" | "lunging" | "distracting" | "rapidRecharge", verifiedText: string[], reviewer }>` and `findMagusFeat(item, table = MAGUS_FEATS)` with the same pin/drift rule as `findFeatActionOverride` (warn once).
  - `spellstrikeReach(weapon, spell, feat)`: base reach, +5 ft x rank for Lunging with a staff and a non-cantrip, non-focus spell.
  - `magusAuditRows(table)` for the golden.

- [ ] **Step 1: Write the failing tests:** eligible and ineligible spells (3-action spell, area spell, no-attack no-save spell, 1-or-2-action spell, cantrip); conflux detection and the recharge rule (a 1-action conflux recharges, a reaction-cost conflux and a non-conflux focus spell do not); each table entry matches its real item, a one-word text change disables it and warns once, a missing pin rejects it; Lunging reach for ranks 1 to 5 and not for a cantrip or a non-staff.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/spellstrike.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/spellstrike.mjs tests
git commit -m "feat: Spellstrike rules and reviewed Magus feat table (Refs #1389)"
```

### Task 3: Spellstrike and Recharge candidates

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (new `computeSpellstrikeVocabularyEntries(actor, opponents, actionsRemaining, ctx)` beside `computeTargetedSelfEffectVocabularyEntries`; feed `buildFeatVocabulary`)
- Modify: `scripts/agent-candidates.mjs` (`buildFeatVocabulary` accepts `spellstrikeEntries`; `lastActionTypeOf` returns `"spellstrike"` for them)
- Test: `tests/spellstrike-vocabulary.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: feat entries `{ itemId, slug: "spellstrike" | "spellstrike:<feat>" | "recharge-spellstrike", kind, name, cost, targetId?, weaponSlug?, spellId?, entryId?, summary }`, one Spellstrike entry per (melee weapon, eligible spell with a slot or cantrip available, target in reach with line of sight), one Recharge Spellstrike entry (cost 1, only when uncharged and the actor has the Spellstrike class feature). Feats from Task 2's table appear only when their requirements hold (`featRequirementsHold`).

- [ ] **Step 1: Write the failing tests:** entries per weapon/spell/target; none when uncharged; none for an area or 3-action spell or when no slot of that rank remains (`hasSpellSlotRemaining`); none with no melee Strike; Recharge only when uncharged; the model-facing summary names the weapon, spell and target; Spell Swipe only with two foes adjacent to each other and both in reach; Lunging only with a staff; Distracting only with a free hand; Rapid Recharge only with its daily use left and uncharged; a character with no Spellstrike gets nothing.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/spellstrike-vocabulary.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** Reach and line of sight reuse the helpers the Strike candidate builder uses (`inStrikeReach`); slot checks use `hasSpellSlotRemaining`.
- [ ] **Step 4: Run to verify pass:** `npx vitest run tests/spellstrike-vocabulary.test.mjs tests/agent-candidates.test.mjs` Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: Spellstrike and Recharge as AI candidates (Refs #1389)"
```

### Task 4: The Spellstrike executor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (extract `applyAttackSpellOutcome` and `applySaveSpellOutcome`; new `executeSpellstrike`; dispatch from the feat-execution switch; `recordLastAction` carries `spellstrike`)
- Test: `tests/dungeon-combat-spellstrike.test.mjs`; the existing `castAttackSpellAndApplyRoll` and `castSpellAndApplySave` tests must pass unchanged.

**Interfaces:**
- Produces: `executeSpellstrike(combat, combatant, candidate)` returning the usual `{ performed, attacks: 2, strikeRecords, results, gmNote }`; sets the charge false before the first roll's effects can be observed by a reaction; `lastAction.spellstrike = { hit, spellRank, fromSlot, damageTypes }`.

- [ ] **Step 1: Write the failing tests** (mocked Foundry): attack spell hit applies the spell damage with the Strike's own outcome and a critical doubles it; a miss applies none; a save spell lets the target save and applies the basic or condition effect; a critical-failure Strike disrupts a save spell (slot spent, no effect); the charge is false afterwards; `mapIncrement` advances by 2; the slot is spent exactly once (`entry.cast` once); a stale pick (spell no longer eligible, target gone, charge already spent) returns `performed: false` with nothing spent; `lastAction.spellstrike` is recorded; Spellstrike's Strike carries the arcane trait only for the roll's damage-type handling already done by the Strike path (assert no double damage).
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-spellstrike.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the extraction first (run the two existing suites green), then the executor per "Executor path".
- [ ] **Step 4: Run to verify pass:** `npx vitest run tests/dungeon-combat-spellstrike.test.mjs` plus `npx vitest run -t "castAttackSpellAndApplyRoll|castSpellAndApplySave"` Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs tests
git commit -m "feat: execute Spellstrike through the Strike and spell paths (Refs #1389)"
```

### Task 5: Recharge hooks and the feat executors

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (Recharge Spellstrike executor; conflux recharge at the spell-cast seam; Rapid Recharge; Spell Swipe, Cascading Ray, Lunging and Distracting executors)
- Test: `tests/magus-feats-exec.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 to 4.

- [ ] **Step 1: Write the failing tests:**
  - Recharge Spellstrike spends one action (concentrate) and sets charged; casting a 1-action conflux spell through any AI cast path sets charged; a non-conflux focus spell does not.
  - Rapid Recharge sets charged, spends its daily use, and is free of the action count its text states.
  - Spell Swipe: two Strikes at the same MAP variant against the two chosen foes, the spell's effect applied to whichever hit (a single-target spell chooses the first hit), MAP up by 2 only after both, charge spent.
  - Cascading Ray: needs `lastSpellstrike.hit` with energy damage; a ray at the same MAP against a creature not damaged by the Spellstrike within 120 ft; damage 1d4 per rank, 1d8 per rank when `fromSlot`, doubled on a critical.
  - Lunging: the Strike's reach is extended for reach checks and the Spellstrike executor, restored afterwards.
  - Distracting: a Feint (existing `feint` skill-check executor) on the target immediately before the Strike; Spellstrike proceeds whatever the Feint's result.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/magus-feats-exec.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** Each executor re-checks charge, requirements and target legality at execution time (a reaction may have changed them) and leaves the action unspent on `performed: false`.
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: recharge, Spell Swipe, Cascading Ray, Lunging and Distracting Spellstrike (Refs #1389)"
```

### Task 6: Audit golden, architecture docs, full suite, version bump

**Files:**
- Modify: `tests/fixtures/magus-gunslinger-feat-audit.json` (the audit tool's own output; regenerate with `node tools/audit-archetype-feats.mjs magus-gunslinger`, which marks the modeled Magus feats; the Gunslinger rows are untouched) and the feat-audit report if #1229's report has merged (`docs/audits/magus-gunslinger-feat-audit.md`, regenerated by the same tool); `docs/architecture.md`; `module.json`

- [ ] **Step 1:** Teach `tools/audit-archetype-feats.mjs` to classify a slug found in `MAGUS_FEATS` as modeled (a new outcome or the existing "parses" bucket, whichever the tool's `OUTCOME_RANK` supports) and regenerate the fixture; the golden test shows only the Magus rows changing.
- [ ] **Step 2:** Run the `update-architecture-docs` skill (new `spellstrike.mjs`, imported by `dungeon-combat.mjs`) and commit the doc.
- [ ] **Step 3: Full suite:** `npx vitest run` Expected: PASS.
- [ ] **Step 4:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 5: PR.** Body says "Refs #1389" (no closing keyword). The spec's live check applies (an AI magus Spellstrikes a foe, then Spell Swipes), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, and keeps the issue open.
```bash
git add tests docs module.json tools
git commit -m "chore: Magus audit rows, architecture docs and version bump for #1389"
```
