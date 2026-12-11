# NPC Own-State Requirements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI NPCs use Dueling Dance, Aldori Parry, Twin Parry (4 texts), Chug, No Retreat and Overtake Soul with their real requirements, effects and lifecycles.

**Architecture:** A reviewed table `data/npc-own-state-abilities.json` (pinned per item by `descriptionHash`) whose entries carry their requirement predicates explicitly (so no new requirement-grammar text parsing is needed), plus a pure module `scripts/npc-own-state.mjs` for the new predicates and the parry bookkeeping. New predicates join `npcSelfRequirementHolds`. The parry effects end through an equip/unequip re-check hook; Overtake Soul goes through the override table on the save-outcome path.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-npc-own-state-requirements-design.md` (#1686; tracker #1586)

## Global Constraints

- Predicates (closed set, read the actor's own sheet or turn state):
  - `wieldingTwoMelee`: two held melee weapons, one in each hand (each `handsHeld` 1, neither ranged, i.e. no `system.range`).
  - `oneHandedWeaponHandFree`: exactly one held melee weapon with `handsHeld` 1 and the other hand free (total hands held below 2).
  - `onlyWielding { name }` plus `handFree`: the Aldori variant, "wields only an Aldori dueling sword and her other hand is free" (the only held weapon's name includes the entry's name).
  - `hpBelow { value, enemyAdjacent? }`: current HP below `value` (No Retreat: 12) and, when set, an opponent within one square.
  - `noAttackActionThisTurn`: no action with the attack trait yet this turn.
- Entries (each pinned by `descriptionHash`; the four Twin Parry texts and the two Aldori texts each their own, wording as written):
  - Dueling Dance (Vorens): requirement `oneHandedWeaponHandFree`; +2 circumstance AC until the start of the creature's next turn (no linked effect in the item, so the entry carries the FlatModifier itself); no "as long as" clause, so no lifecycle.
  - Aldori Parry (Jamandi Aldori): requirement `onlyWielding("aldori dueling sword")` + `handFree`; compendium `Effect: Aldori Parry` (`1nCwQErK6hpkNvfw`, +2 AC until next turn); ends when the requirement stops holding. Thisnabel's Aldori Parry texts have no requirement line and are unaffected (still the regex path).
  - Twin Parry (Dmiri Yoltosha, Ilora Nuski, The Prince of Wolves; 4 texts): requirement `wieldingTwoMelee`; `Effect: Twin Parry` (`eu2HidLHaGKe4MPn`, +1 circumstance AC) or, when either wielded weapon has the `parry` trait, `Effect: Twin Parry (Parry Trait)` (`EDpjey6SCdvIYqEc`, +2), chosen at use; both until the start of the creature's next turn and lost when the requirement stops holding.
  - Chug (Crooked Coffin Brewer): requirement "holding a flagon of ale" (existing `wielding` predicate, name `flagon of ale`); `Effect: Chug` (`zBbmuudbWY8FaOwZ`, 1 minute: +2 item bonus to Athletics, damage rolls and saves against fear, and Clumsy 1); the flagon is not consumed (the text does not consume it).
  - No Retreat (Dark Talon Kobold): `hpBelow { value: 12, enemyAdjacent: true }`; regains 2d6; frequency once per day (the item's own `frequency`).
  - Overtake Soul (Agent of the Gray Queen): requirements `noAttackActionThisTurn`; target a living creature the user has Grabbed (`currentGrabTarget`); Fortitude DC 39 (incapacitation, `damaging-effect`): on a failure or critical failure the target dies and the user gains 10 temporary HP; the item also links `Effect: Overtake Soul` (`xiOi7btey4AS6jhe`), applied to the user on a kill.
- Left out and listed (each with a pointer): One for All (pointer on #1590), Restore My Masterpiece (pointer on #1759), Commanding Draw, Black Cat Curse, Devour Soul (9 texts, needs a trapped soul; recorded as never offered), Consume Stone (never offered).
- Temp HP never lowers an existing larger value.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/npc-own-state.mjs`, so the last task runs `update-architecture-docs`. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **`noAttackActionThisTurn` needs a new turn-state field.** The agent turn state records `mapIncrement`, `flourishUsed`, `stanceUsed`, `finisherUsed` and a `lastAction` with a `strike` (`agent-candidates.mjs:33`, `:2035`) but not action traits or "an attack-trait action happened" (the spec's check: it does not). `mapIncrement` is a near proxy but counts only Strikes and maneuvers and resets semantics differ, so the plan adds `attackActionUsed: boolean` to `initAgentTurnState`, sets it in `applyCandidateToTurnState` when the candidate is an attack (`isAttackCandidate`), when `candidate.attacks > 0`, or when `candidate.traits` includes `attack`, and reads it back in `getAgentTurnState` (`dungeon-combat.mjs:10829`; absent in older stored state reads `false`).
- **The evaluator has no turn-state context.** `npcSelfRequirementHolds(predicate, actor, opponents)` (`dungeon-combat.mjs:8171`) is called from `computeNpcSelfEntries` (`:9086`), which has `combat` and `combatant`; the plan passes a fourth `ctx = { turnState, combat, combatant }` argument that the existing cases ignore.
- **Explicit requirements in the table.** The texts' requirement wording varies (the Prince's "each in a different hand", Dmiri's "two weapons ... one in each hand") and the grammar rejects them today. The table's entries state their predicate lists directly, so the requirement grammar is untouched (the spec's design 1 is met by the closed predicate set, not by parsing). Chug's "holding a flagon of ale" already fits the existing `wielding` clause; its row fails today only at the effect (the worker confirms why in Task 2 and fixes it by routing it through the table).
- **Parry lifecycle.** The module registers `updateItem`/`deleteItem` hooks in `module.mjs` (`:1414`, `:1549`), so a new `Hooks.on("updateItem", ...)` for `system.equipped` changes and `deleteItem` joins them. Parry effects carry a flag `flags.pf2e-dungeon-crawl.parry = { entryKey, itemId }` (set when applied); the hook finds the owning actor's parry-flagged effects, re-evaluates the entry's requirement, and removes the effect (a one-line chat note) when it no longer holds; Twin Parry swaps `(Parry Trait)` for the plain effect or the reverse when the parry-weapon condition changes. Dueling Dance is never flagged.
- **Overtake Soul on the save-outcome path.** It is a self-targeted ability with a target (the grabbed creature) and a save; it is handled as a reviewed override (`NPC_ABILITY_OVERRIDES`, `npc-ability-overrides.mjs:52`, matched by name and save type) with two effect kinds on failure and critical failure: `killTarget` and `selfTempHp { amount: 10 }`. If #1666 (`deps.killTarget`) and #1685 (the `increaseCondition`/`selfHeal` kinds) have merged, share their `applyOne` additions; otherwise add `killTarget` and `selfTempHp` here and let whichever merges second reconcile. The living check reuses the corpse code's `NON_FLESH_TRAITS` complement (`corpses.mjs:20`): a construct, undead or other non-living creature is not a target.

## Review Focus

- Two melee weapons (one each hand): `wieldingTwoMelee` true; one weapon, a two-handed weapon, a shield plus a weapon, a ranged weapon plus a melee weapon: false. One-handed weapon with a free hand true; with a shield or a two-handed grip false.
- `hpBelow` at 11 true, at 12 false, with and without an adjacent enemy (a non-adjacent enemy fails when `enemyAdjacent` is set); No Retreat respects once per day and a creature at 11 HP with no adjacent enemy is not offered.
- `noAttackActionThisTurn`: true at turn start, false after a Strike, a maneuver, a Strike-plus ability and a spell with the attack trait; resets next turn; stored state from before the field reads true (no attack yet).
- Twin Parry picks +2 only when a wielded weapon has the `parry` trait; unequipping the parry weapon downgrades to +1, unequipping either weapon removes it with a chat note; an unrelated item change does nothing; Dueling Dance is untouched by equip changes.
- Overtake Soul: not offered without a Grabbed living target, after an attack action, or against a construct/undead; a failed Fortitude save kills the target and gives 10 temp HP (keeping a larger existing value); a success changes nothing; a critical success likewise.
- A changed description disables its entry (hash pin); the six left-out abilities are never offered and are listed.

---

### Task 1: Predicates, turn-state field and context

**Files:**
- Create: `scripts/npc-own-state.mjs`
- Modify: `scripts/agent-candidates.mjs` (`initAgentTurnState`, `applyCandidateToTurnState`), `scripts/dungeon-combat.mjs` (`getAgentTurnState`, `npcSelfRequirementHolds` signature and cases, the call at `:9086`)
- Test: `tests/npc-own-state.test.mjs` (new), `tests/agent-candidates*.test.mjs`

**Interfaces:**
- Produces (pure, in `npc-own-state.mjs`): `wieldingTwoMelee(heldItems): boolean`, `oneHandedWeaponHandFree(heldItems): boolean`, `onlyWielding(heldItems, name): boolean`, `hpBelow(actor, value): boolean`, `anyWeaponHasTrait(heldItems, trait): boolean`. `npcSelfRequirementHolds(predicate, actor, opponents, ctx = {})` adds the cases `wieldingTwoMelee`, `oneHandedWeaponHandFree`, `onlyWielding`, `hpBelow` (with `enemyAdjacent` via `opponents` distance 5 ft footprint-aware, as `enemyWithin` measures) and `noAttackActionThisTurn` (`!ctx.turnState?.attackActionUsed`). The turn state gains `attackActionUsed`.

- [x] **Step 1: Write failing tests:** the Review Focus predicate cases with stub held items and turn states; `applyCandidateToTurnState` sets `attackActionUsed` for a strike, a multiStrike, a maneuver with the attack trait, an `npcSelf` candidate with `attacks > 0` or an `attack` trait, and not for a Stride or a Demoralize; `getAgentTurnState` of old stored state returns false.
- [x] **Step 2: Run** `npx vitest run tests/npc-own-state.test.mjs tests/agent-candidates*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** the same command plus `npx vitest run tests/npc-self-parse-coverage.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1686: own-state predicates and attack-this-turn tracking`.

### Task 2: Table, slice and loader

**Files:**
- Create: `data/npc-own-state-abilities.json`, `data/schema/npc-own-state-abilities.schema.json` (shape of `data/schema/npc-swallow-whole.schema.json`), `tests/fixtures/npc-own-state-slice.json` (the real items: Vorens, Jamandi Aldori, the four Twin Parry texts, Crooked Coffin Brewer, Dark Talon Kobold, Agent of the Gray Queen, and the left-out items)
- Modify: `scripts/npc-own-state.mjs` (loader), `scripts/npc-self-parse.mjs` (`parseUnsafe` consults `ownStateEntryFor` before the regex path)
- Test: `tests/npc-own-state-table.test.mjs` (new)

**Interfaces:**
- Entry: `{ key, name, descriptionHash, cost, requirements: Predicate[], effect: { kind: "acEffect", bonus, until: "nextTurn" } | { kind: "linkedEffect", uuid } | { kind: "twinParry", plainUuid, parryUuid } | { kind: "heal", formula } | { kind: "killSave" }, parryTracked: boolean, frequency?: {...}, reviewer }`.
- Produces: `validateOwnStateTable(raw)`, `loadOwnStateTable()`, `getOwnStateTable()`, `setOwnStateTable(entries)`, `ownStateEntryFor(item, table): entry | null`, `descriptorFromOwnStateEntry(entry)`.

- [x] **Step 1: Write failing tests:** each real item matches exactly one entry (the four Twin Parry texts distinct) and a one-word change does not; every linked-effect UUID in the item text appears in its entry; the six left-out items have no entry and appear in the listed-out test with reasons; No Retreat's amount equals its `@Damage[2d6[healing]]`; the validator rejects an unknown effect kind and a missing hash.
- [x] **Step 2: Run** `npx vitest run tests/npc-own-state-table.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** and enter the entries by reading each real text; find out why Chug is not parsed today and make its entry cover it.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1686: reviewed own-state table`.

### Task 3: Offer and execution

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`computeNpcSelfEntries`: pass `ctx`; `executeNpcSelfCandidate`: the `acEffect`, `linkedEffect`, `twinParry` and `heal` effect kinds via `createTimedEffectFromRules` / the existing linked-effect path; set the `parry` flag for tracked entries)
- Test: `tests/npc-own-state-offer.test.mjs`, `tests/npc-own-state-execute.test.mjs` (new)

**Interfaces:**
- Twin Parry picks `parryUuid` when `anyWeaponHasTrait(held, "parry")`, else `plainUuid`; effects expire at the start of the creature's next turn as #1759's single-effect lifecycle does; a repeat use replaces the previous parry effect.

- [x] **Step 1: Write failing tests:** offer and execute cases for Dueling Dance, Aldori Parry, Twin Parry (+1 and +2), Chug (duration 1 minute, Clumsy present, flagon kept), No Retreat (once per day); a requirement that stops holding between offer and execution refuses with nothing spent.
- [x] **Step 2: Run** `npx vitest run tests/npc-own-state-offer.test.mjs tests/npc-own-state-execute.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** the same command plus `npx vitest run tests/npc-self-parse-coverage.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1686: parries, Chug, Dueling Dance and No Retreat`.

### Task 4: Parry lifecycle hook

**Files:**
- Modify: `scripts/npc-own-state.mjs` (`recheckParry(actor, deps)`), `scripts/module.mjs` (`updateItem` on `system.equipped` changes and `deleteItem` registrations)
- Test: `tests/npc-own-state-parry.test.mjs` (new)

**Interfaces:**
- `recheckParry(actor, deps): Promise<"removed" | "downgraded" | "upgraded" | "kept">`: reads the actor's `parry`-flagged effect, re-evaluates the entry's requirements against the current held items, removes the effect with one chat line when they fail, swaps Twin Parry's effect when the parry-trait condition changed; never throws; ignores an actor with no parry effect.

- [ ] **Step 1: Write failing tests:** the Review Focus lifecycle cases including an unrelated item change and a deleted weapon.
- [ ] **Step 2: Run** `npx vitest run tests/npc-own-state-parry.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** and register the hooks (GM client only, to avoid double application).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1686: parry effects end when the weapons change`.

### Task 5: Overtake Soul

**Files:**
- Modify: `scripts/npc-ability-overrides.mjs` (an `Overtake Soul` entry, save `fortitude`), `scripts/save-outcome-effects.mjs` and `scripts/npc-save-outcome-parse.mjs` (the `killTarget` and `selfTempHp` kinds unless #1666/#1685 added them), the candidate builder for the grabbed-living target and `noAttackActionThisTurn`
- Test: `tests/overtake-soul.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** the Review Focus Overtake Soul cases (grabbed living target only, before any attack, kill and 10 temp HP on failure/critical failure, the linked effect applied to the user, nothing on success).
- [ ] **Step 2: Run** `npx vitest run tests/overtake-soul.test.mjs tests/save-outcome*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1686: Overtake Soul`.

### Task 6: Audit, architecture, release

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` (regenerate with `node tools/npc-self-audit.mjs`), `tests/npc-self-parse-coverage.test.mjs`, `docs/architecture.md`, `module.json`

- [ ] **Step 1: Write failing test:** the coverage ratchet expects the modeled rows (Dueling Dance, Aldori Parry, Twin Parry, Chug, No Retreat, Overtake Soul) and the six left-out abilities listed with reasons; Devour Soul and Consume Stone recorded as never offered.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Regenerate the audit; comment on #1586 that these rows are modeled and the pointers on #1590 (One for All) and #1759 (Restore My Masterpiece).
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Run `update-architecture-docs` (new `npc-own-state.mjs`); fetch `origin/main`; bump `module.json` (patch); commit `#1686: NPC own-state requirements (vX.Y.Z)`.

### Gate

- `npx vitest run` green.
- Merge with `Refs #1686` and `Refs #1586`, no closing keyword. No reload or restart needed (a new `updateItem` listener loads with the module's normal update). Live check by the verifier: Dmiri with two weapons uses Twin Parry (+2 with a parry weapon), unequipping one weapon removes it; Vorens uses Dueling Dance; an astradaemon with a grabbed creature uses Overtake Soul as its first action and the target must save.
