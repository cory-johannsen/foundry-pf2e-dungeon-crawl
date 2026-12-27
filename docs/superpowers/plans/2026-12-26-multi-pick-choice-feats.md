# Multi-Pick Choice Feats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reviewed allow-list entries and ratchet rows for Mineral Deposits, Mutate Weapon, Shielding Wave (computed divisor) and Exploding Bullet (a reload feat), so the AI is offered them with legal, narrowed choices.

**Architecture:** Entries in `CHOICE_EFFECT_ALLOWLIST` (`scripts/feat-effect-choices.mjs`; `allowedChoices` keyed by the rule's flag, #3359 merged). Mineral Deposits' end-of-turn removal follows the Inventive Offensive ending leaf (`scripts/inventive-offensive.mjs`, hooks registered in `module.mjs:314`). Shielding Wave's divisor uses `restrictChoices`' `choicesFrom` mechanism that #3320 adds. Exploding Bullet is built on #3164's reload-feat machinery (`GUNSLINGER_FEATS`, `firearm-state.mjs:285`).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-multi-pick-choice-feats-design.md` (Refs #3334, #3214, #3359, #3360, #3320, #3164).

**Depends on (task-gated, not the whole ticket):** Task 4 (Shielding Wave) needs #3320's `choicesFrom` code (plan PR #3966; the spec calls it `choiceFrom`, the code key is `choicesFrom`); Task 5 (Exploding Bullet) needs #3164's reload-feat code (plan PR #3916). Tasks 2-3 depend on nothing unmerged. The worker does Tasks 1-3 first and 4-5 once those merge.

## Global Constraints

- **Correction to the ticket:** its five feats are four; Inventive Offensive shipped under #3360 (the review record only notes it as done). All four texts read from pf2e 8.7.2.
- **Mineral Deposits** (dragonblood, 1 action, once per hour): "Choose cold iron or silver and a claw, jaws, or tail unarmed attack that you have. Until the end of your turn, your Strikes with the chosen unarmed attack count as being made of the chosen metal. At 17th level, you can choose adamantine." Two ChoiceSets (material, attack); unlimited-duration effect. Material `cold-iron`, `silver` (adamantine at 17+ is the pack's own `self:level` predicate); attack `claw`, `jaws`, `tail`, filtered to the unarmed attacks the actor owns (a choice with no matching Strike does nothing). Removed at the end of the turn through the Inventive Offensive ending path.
- **Mutate Weapon** (fleshwarp 5, 1 action): "Select one unarmed attack you gained with Living Weapon. The damage die increases by one step until the end of your turn. In addition, choose either reach 10 feet or a +1 status bonus to attack rolls." Target: all five, narrowed by the system's `living-weapon:*` roll options; bonus `reach` and `accuracy`; expires at turn end.
- **Shielding Wave** (merfolk, 1 action, water): "The first time you take acid or fire damage, you gain resistance equal to half your level (minimum 1), or your level if you are submerged in water, already Cast a Spell with the water trait, or used another water-trait ability this turn." ChoiceSets type (`acid`, `fire`) and divisor (`2` dry, `1` wet): divisor `1` when the actor is in a `submerged` terrain region or has used a water-trait action this turn, else `2`. Named limits (the specifier's calls, flagged for the owner): at level 1 the pack's `floor(level / divisor)` gives 0 although the text says minimum 1 (the system is followed); the pack's `Resistance` applies to every hit, not only the first (system behaviour, not patched).
- **Exploding Bullet** (magus 4, 1 action): "Requirements: You're wielding an unloaded firearm. Interact to reload your firearm, creating an arcane round of fire or sonic energy. The Strike gains the arcane trait and the energy trait; scatter 5 feet (or +1 splash). The bullet disappears if not fired by the end of your next turn. If the firearm takes more than 1 action to reload, you need to use Exploding Bullet for all the actions." ChoiceSets energy (fire, sonic), firearm (the wielded unloaded one, picked automatically). Built as a reload feat: requires a wielded unloaded firearm, performs the reload, then applies the effect. Only firearms that reload in one action are offered (multi-action reloads are a named limit). Left out: the volatile spark special.
- **Ratchet:** a row per feat in `tests/fixtures/stance-choice-review.json` (and the `choice-effects-audit.json` entries ~4518, ~7039, ~7157 and the Shielding Wave one) with the constants of `tests/stance-choice-review.test.mjs`; the review record notes Inventive Offensive as done under #3360.
- `dungeon-combat.mjs` is frozen (#2388): not edited unless the reload feat needs a one-line dispatch there (then run the source-pin tests). New `module.mjs` hook lines obey the module-load test (no `game` or socket reads at load; `safeRegister`). Agents never bump `module.json`. Architecture impact: none expected (the plan's last task checks). Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| unarmed Strikes | `actor.system.actions` / strike items by slug (claw, jaws, tail) | Task 1 |
| living-weapon options | `living-weapon:<attack>` entries in `actor.rollOptions.all` (object of booleans) | Task 1 |
| terrain region | a scene region the actor's token is inside, with the `submerged` terrain behaviour | Task 1 |
| water-trait action this turn | the turn-state field recording it (Task 1 finds) | Task 1 |
| firearm | weapon item, `group: "firearm"`, reload time in `system.reload.value`, loaded state in the module's firearm-state | firearm-state.mjs |

## Review Focus

- Mineral Deposits offers only the owned attacks and the metals, and the effect is gone at turn end (and at combat end); a second use replaces the first.
- Mutate Weapon offers only the Living Weapon targets the actor has, and both bonuses.
- Shielding Wave picks divisor 1 while submerged or after a water action, else 2; level 1 yields 0 as the system does.
- Exploding Bullet is offered only with an unloaded one-action firearm, reloads it and applies the effect; a loaded firearm or a 2-action reload is not offered.

## File Structure

- Modify `scripts/feat-effect-choices.mjs` (four entries), a small ending leaf for Mineral Deposits (new `scripts/turn-end-effects.mjs` or an extension of the Inventive Offensive leaf, Task 1 decides), the reload-feat table in `scripts/firearm-state.mjs`, the ratchet fixtures and constants.
- Create `tests/multi-pick-choice-feats.test.mjs`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Confirm the system's `living-weapon:*` roll options are readable on a live actor for the predicate; how Mineral Deposits' unlimited effect is removed at turn end (Inventive Offensive's ending is the model: `endOnDamage`, `replacePrevious`, hooks); which turn-state field records a water-trait action this turn; how a `submerged` region is read; the live shape of the four effects' ChoiceSets (`legalChoices`).

### Task 2: Mineral Deposits and Mutate Weapon

**Files:** modify the files above.

**Interfaces:**
- Produces: allow-list entries `mineral-deposits` (`allowedChoices` keyed by flag; attack filtered to owned Strikes) and `mutate-weapon` (target narrowed by `living-weapon:*`; bonus `reach`, `accuracy`); `endOnTurnEnd(effect, ...)` removal for Mineral Deposits.

- [ ] **Step 1: Write the failing tests** (live characters with real unarmed Strike items: claw only; claw and jaws): Mineral Deposits offers only the owned attacks and metals and removes the effect at turn end; Mutate Weapon offers only the Living Weapon targets and both bonuses; ratchet rows exist.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/multi-pick-choice-feats.test.mjs tests/stance-choice-review.test.mjs` (plus `grep -ln "CHOICE_EFFECT_ALLOWLIST\|inventive-offensive" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the entries, the turn-end removal and the fixture and constants.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.

### Task 3: Review record

- [ ] **Step 1:** Note Inventive Offensive as done under #3360 in the record and update `choice-effects-audit.json` routes for the feats built so far; run the ratchet tests. Expected: PASS.

### Task 4: Shielding Wave (after #3320's code merges)

**Interfaces:**
- Consumes: `restrictChoices`' `choicesFrom` branch from #3320. Produces: `choicesFrom: "waterDivisor"` resolving to `1` or `2` from live facts.

- [ ] **Step 1: Write the failing tests** (a live character in a `submerged` region; one that used a water-trait action this turn; a dry one): divisor `1`, `1`, `2`; type offers acid and fire; level 1 gives resistance 0 as the system does.
- [ ] **Step 2: Run to verify failure** (the same file). Expected: FAIL.
- [ ] **Step 3: Implement** the entry and the `waterDivisor` resolver.
- [ ] **Step 4: Run to verify pass** (same files plus the scan guards). Expected: PASS.

### Task 5: Exploding Bullet (after #3164's code merges)

**Interfaces:**
- Consumes: the reload-feat machinery of #3164. Produces: a `GUNSLINGER_FEATS`-style kind `explodingBullet` with energy choices (fire, sonic).

- [ ] **Step 1: Write the failing tests** (real firearm items): offered only with an unloaded one-action firearm; performs the reload and applies the effect with the firearm picked automatically; a loaded or 2-action firearm is not offered.
- [ ] **Step 2: Run to verify failure** (the same file plus `grep -ln "GUNSLINGER_FEATS" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the entry and the reload step.
- [ ] **Step 4: Run to verify pass:** the same files, the source-pin tests if `dungeon-combat.mjs` was touched, and the scan guards. Expected: PASS.
- [ ] **Step 5: Architecture check** (`update-architecture-docs`): run only if imports changed.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** scratch characters use Mineral Deposits (effect gone at turn end), Mutate Weapon, Shielding Wave (submerged vs dry) and Exploding Bullet.
- [ ] **Step 7: Commit** per task: `git commit -m "feat(#3334): <feat> allow-list entry"`.

## Gate

- Targeted tests, the module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: checked in Task 5.
- Live check (Task 5 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: four feats (Tasks 2, 4, 5), Inventive Offensive noted (Task 3), named limits, the ratchet rows (Tasks 2-5), Task 1's reads, the spec's five tests.
- Found beyond the spec: #3320's key is `choicesFrom`, not `choiceFrom`; Tasks 4 and 5 are gated on #3320 and #3164 code, so the ticket is not `blocked` as a whole; the turn-end removal may share one leaf with Inventive Offensive (Task 1 decides).
- Left to code reads at implementation: Task 1's roll options, region and water-action state.
- Types: `mineral-deposits`, `mutate-weapon`, `waterDivisor`, `explodingBullet` named the same in every task.

## Corrections found in Task 1

Read against the pf2e 8.7.2 pack, `/srv/foundry/data/Data/systems/pf2e/pf2e.mjs` and the merged code (#3320 `013373cb6`, #3164 `1e15d955e`). None changes the accepted design; each is a mechanism fix.

- The #3320 key is `choicesFrom`, not `choiceFrom`. Every existing `choicesFrom` branch of `restrictChoices` returns for all sets of an effect, so the three new branches (`ownedUnarmed`, `waterDivisor`, `unloadedFirearm`) act on one flag (`ctx.flag`) and fall through to `allowedChoices` for the others; `choiceCombinations` takes a `ctx` option so its option walk sees the same live facts.
- Mineral Deposits' ending needs no new hook and Inventive Offensive's ending is not the model (it ends on damage and unwield). `agentSelfEffectSource(..., { until: "endOfTurn" })` (#2833) already gives a pack effect with no end pf2e's own turn-end duration; an allow-list `until` key passes it from `executeSelfEffectFeat`.
- The `living-weapon:*` roll options come from the Living Weapon feat's own ChoiceSet (`rollOption: "living-weapon"`), not from the system. The module reads them through `actor.getRollOptions()` (a live Array) in `legalChoices`, so Mutate Weapon needs no restriction code.
- No turn-state field recorded a water-trait action. `waterActionThisTurn` is new: set from a resolved water-trait cast, feat or action by `divineSlotCastRecorded` (`agent-feature-state.mjs`), stored by `getAgentTurnState` / `setAgentTurnState`, and read when the offer is built. It costs one line in `dungeon-combat.mjs` (beside `divineSlotCastThisTurn`). `submergedAt` (`submerged-regions.mjs`) and `walksOnWater` answer "submerged in water".
- Exploding Bullet is not a `GUNSLINGER_FEATS` kind: #3164's machinery is Gunslinger vocabulary code with verified-text pins, and the feat already routes through the self-effect path (it has a `selfEffect` and two ChoiceSets), so a kind would offer it twice. It is an allow-list entry with `choicesFrom: "unloadedFirearm"` and `reloadsFirearm`, built on `reloadsWithOneInteract` and `reloadOneInteract`; the behaviour is the one the plan states, with no `dungeon-combat.mjs` dispatch.
- Named limits added: over the combination cap of eight (Mineral Deposits at 17th level with all three attacks, a character with five Living Weapon attacks) the feat is not offered; Exploding Bullet's effect is not ended by the shot (the pack effect lasts until the end of the next turn).
