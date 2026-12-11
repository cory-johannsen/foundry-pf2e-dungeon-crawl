# Self-Effect Vocabulary Gaps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI actors use Harden Chitin, Crimson Shroud, Beseech the Spirits, Pray to the Rotting God, Recalibrate, Defensive Slam, Hunter's Precision, Imbue Righteousness, Monologue and Hobgoblin Phalanx, by extending #1743's `timedSelfState` table and executor with six optional entry fields.

**Architecture:** New optional fields on entries of `data/npc-timed-self-states.json`: `endsOn`, `onDeath`, `reduceConditions`, `permanentCost`, `afterStrike`, `escalates`. Pure rules for them go in `scripts/npc-timed-self-state.mjs`; the executor `applyNpcTimedSelfState` and its end handlers (`scripts/dungeon-combat.mjs`) read them. No new file.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-self-effect-vocabulary-gaps-design.md` (#1747; depends on #1743's spec and plan)

## Global Constraints

- **Depends on #1743 being merged** (its `scripts/npc-timed-self-state.mjs`, table, `timedSelfState` family, `applyNpcTimedSelfState`, `endTimedSelfState`, flagged non-`agentSelfEffect` effects, `lockedOut`, and its audit fixture). If `origin/main` lacks `scripts/npc-timed-self-state.mjs`, stop and tell the dispatcher; do not rebuild it.
- Entries (spec, verbatim; each pinned by `descriptionHash`, a changed text disables only that entry):
  - **Harden Chitin:** resistance 10 to all damage except mental and spirit, `endsOn: "moveAction"` (a creature that never moves keeps it).
  - **Crimson Shroud (2 rows):** fast healing 9 for 1 minute and an Interact for +1 AC until the start of its next turn; `onDeath: "vanish"` flags a defeated token as vanished and posts a GM note. Corpse-reading code honoring the flag is #1938.
  - **Beseech the Spirits:** lifesense 60 ft and all-around vision for 10 minutes, once per day.
  - **Pray to the Rotting God:** heals 4d6+8, +1 status bonus to attacks for 1 minute, `reduceConditions` for each valued condition except Slowed; the drawback is read from the real text and pinned by the worker.
  - **Recalibrate:** heals 125 and permanently deactivates one of its five melee attacks. The AI picks the lowest-damage melee Strike (specifier's call, marked for owner review); a flagged effect disables it and `strikeUsable` respects the flag.
  - **Defensive Slam:** one Strike, then +2 circumstance bonus to AC until the start of its next turn (`afterStrike`); no longer excluded from the audit.
  - **Hunter's Precision:** a stance with +2d8 precision damage, +20 ft ranged increments, 2d6 persistent bleed on a critical hit.
  - **Imbue Righteousness:** until the start of its next turn, its Strikes with a wielded weapon gain the holy trait and deal 1d6 spirit to unholy creatures.
  - **Monologue:** once per round, +1 status bonus to Will saves and +2 to spell damage, growing by that much on each repeat (`escalates`), ending when it cannot act or speak.
  - **Hobgoblin Phalanx:** +2 circumstance bonus to AC until the start of its next turn.
- Routed elsewhere, not modeled: Commanding Shout (#1759); Chant of Dominance, Close Ranks, Asp Stance (#1762); corpse code honoring the vanish flag (#1938); abilities that cast a spell (#1748).
- Effects carry the `timedSelfState` flag and are not `agentSelfEffect` (the #1249 lesson, inherited from #1743).
- Foundry 14 only. Deployment impact: none. Architecture impact: none beyond #1743's new file (no new file or import edge here).
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **`endsOn: "moveAction"`** is evaluated at one seam: after each executed candidate in the turn loop (`dungeon-combat.mjs` near line 25931, where `recordLastAction` runs), if the candidate was a movement action, `endMoveActionStates(combat, combatant)` removes the entry's effects. A move executed by a reaction or a forced move is not a move action and does not end it.
- **`endsOn: "startOfNextTurn"`** reuses the effect's own PF2e duration (`unit: "rounds"`, `value: 1`, `expiry: "turn-start"`); only the flag cleanup needs the existing end handler.
- **`afterStrike`** runs one Strike through `rollAndApplyStrikeAtVariant` at the turn's current MAP variant against the best target, then applies the effect only if the Strike was made (the effect is not applied when no Strike is possible and the action is not spent). Reuse the candidate's `targetId`.
- **`escalates`** keeps a use counter on the flagged effect (`flags.pf2e-dungeon-crawl.timedSelfState.stack`); each repeat in a later use raises the modifier by the entry's step, and the effect ends when the creature cannot act or speak (the existing `unconscious`/`paralyzed`/`silenced`-style conditions, read as the worker finds in the item text).
- **`reduceConditions`** reduces each valued condition by the entry's amount (with an `except` list: `["slowed"]`) through `actor.decreaseCondition(slug)`.
- **`permanentCost`** (Recalibrate): a flagged item flag `flags.pf2e-dungeon-crawl.deactivated = true` on the chosen melee item, respected by `strikeUsable` (`dungeon-combat.mjs:9775`) with one more `&&` clause beside `isPickBrokenItem`; the choice rule (lowest average damage) lives in the pure module and is marked for owner review in the table's `reviewer` text.
- **`onDeath: "vanish"`** hooks the defeat seam (`applyDefeatIfReducedToZero`, `dungeon-combat.mjs:11947`): when the defeated actor carries a `timedSelfState` effect with that entry, set the token flag `vanished: true` and post a GM note; nothing reads the flag yet (#1938).
- **Effects without a compendium effect** (Crimson Shroud's fast healing, Beseech's senses, Hunter's Precision, Imbue Righteousness, Monologue, Phalanx) are module-authored effect data in the pure module (rule elements `FastHealing`, `Sense`, `FlatModifier`, `DamageDice`, `AdjustStrike`), found against real item text by the worker; where a compendium effect exists (Pray to the Rotting God and others) its uuid is used.

## Review Focus

- Harden Chitin: a move action by the creature ends it; a Strike or a reaction-driven forced move does not; a creature that never moves keeps it.
- Recalibrate with only one melee Strike or none: refused, nothing healed.
- Defensive Slam with no legal Strike: not offered; with a Strike that misses: the AC bonus still applies (the action's effect follows the Strike).
- Pray to the Rotting God with a Slowed value and a Frightened value: only Frightened is reduced.
- Monologue repeated in one round: refused (once per round); next round stacks and a silenced or paralyzed creature loses it.
- A changed description for any of the ten: that entry alone is disabled.
- A defeated Crimson Shroud creature: token flagged vanished, GM note posted once.

---

### Task 1: Table fields, entries and pure rules

**Files:**
- Modify: `scripts/npc-timed-self-state.mjs` (validator accepts the six fields; `lowestDamageMeleeStrike(actor)`, `escalatedModifier(entry, stack)`, `reduceConditionValue(current, amount)`, module-authored effect builders), `data/npc-timed-self-states.json`, `data/schema/npc-timed-self-states.schema.json`, `tests/fixtures/npc-timed-self-state-slice.json` (the ten abilities' real items)
- Test: `tests/npc-timed-self-state.test.mjs` (add), `tests/npc-timed-self-state-audit.test.mjs` (add)

**Interfaces:**
- Entry fields: `endsOn: "moveAction" | "startOfNextTurn"`, `onDeath: "vanish"`, `reduceConditions: { amount, except: string[] }`, `permanentCost: { kind: "deactivateMeleeStrike", pick: "lowestDamage" }`, `afterStrike: true`, `escalates: { step: number, endsWhenCannotAct: true }`.

- [x] **Step 1: Write failing tests:** the validator accepts each field and rejects unknown values; every one of the ten real items matches its entry and a one-word change does not; `lowestDamageMeleeStrike` over five melee items with tie-breaking by name; `escalatedModifier` stacks; `reduceConditionValue` floors at 0 and drops the condition; the audit fixture fails on an unreviewed variant.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/npc-timed-self-state.test.mjs tests/npc-timed-self-state-audit.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.** Build the slice and entries from the pf2e packs (pinned 8.7.2; see #1909); the Pray to the Rotting God drawback is taken from its real text.
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts data tests
git commit -m "feat: timed self-state fields and ten reviewed entries (Refs #1747)"
```

### Task 2: End conditions, afterStrike and escalation

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`endMoveActionStates` at the post-candidate seam near line 25931; `afterStrike` branch of `applyNpcTimedSelfState`; the escalation stack and its end rule)
- Test: `tests/dungeon-combat-timed-self-state-fields.test.mjs` (new)

- [x] **Step 1: Write failing tests:** Harden Chitin ends after a move candidate but not after a Strike candidate or a forced move, and survives a creature that never moves; Defensive Slam makes one Strike then applies +2 AC to the next turn start, applies nothing and spends nothing without a legal Strike; Monologue's first use applies +1/+2, a second in the same round is refused, the next round's use raises the bonuses to +2/+4 and a paralyzed or unconscious creature loses the effect; Hobgoblin Phalanx and Imbue Righteousness expire at the next turn start.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-timed-self-state-fields.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify pass:** same command plus #1743's tests (`tests/dungeon-combat-timed-self-state.test.mjs`). Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: move-action end, after-Strike effects and escalation (Refs #1747)"
```

### Task 3: Condition reduction, permanent cost and vanish-on-death

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`reduceConditions` branch; the Recalibrate `permanentCost` branch; `strikeUsable` gains `!isDeactivatedItem(action.item)`; the defeat seam's vanish handling)
- Test: `tests/dungeon-combat-timed-self-permanent.test.mjs` (new)

- [x] **Step 1: Write failing tests:** Pray to the Rotting God reduces Frightened and Sickened and leaves Slowed untouched, heals 4d6+8 and applies the +1 status bonus to attacks; Recalibrate heals 125, flags the lowest-damage melee Strike deactivated (never the others), and `strikeUsable` is false for it afterwards and true for the rest; refused with fewer than two melee Strikes; Crimson Shroud applies fast healing 9 and the Interact +1 AC effect, and its defeat flags the token vanished and posts one GM note; Beseech the Spirits grants the senses once per day (a frequency check).
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-timed-self-permanent.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify pass:** same command plus the Strike candidate tests (`tests/dungeon-combat-strike*.test.mjs`). Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: condition reduction, permanent cost and vanish on death (Refs #1747)"
```

### Task 4: Vocabulary, audit, full suite, version bump, PR

- [x] **Step 1:** Each entry's end condition and extras are described to the model (the `describeNpcSelfAbility` path); add `tests/npc-timed-self-state-vocabulary.test.mjs` assertions for the ten entries.
- [x] **Step 2:** Regenerate the self-ability audit fixture rows (`selfEffectOutsideGrammar` to modeled for the ten; the pointer-comment abilities keep their classes) and review the diff.
- [x] **Step 3:** `npx vitest run` Expected: PASS.
- [x] **Step 4:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 5: PR.** Body says "Refs #1747" (no closing keyword) and flags Recalibrate's lowest-damage choice for owner review. It needs a live check (a creature with Harden Chitin moves and loses it; a Defensive Slam Strike), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open.
```bash
git add scripts data tests module.json
git commit -m "feat: timed self-state vocabulary and audit rows; bump version for #1747"
```
