# Iron Command for NPC Reactors Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Tyrannical Interrogator and both Seldegs use Iron Command as an NPC reactor, with the dice and extra damage read from their own item text, so #3602 checks 1 and 2 can run.

**Architecture:** A new hash-pinned reviewed row `iron-command-npc` in `npc-reactions.mjs` (the #1887 pattern of `glimpse-of-redemption-npc`). `collectChampionOptions` gets a `withinFeet` branch for self rows. A reader `readIronCommandNumbers(item)` in `npc-reactions-ally.mjs` supplies `ctx.ironCommand = { dice, extra }`. `executeIronCommand` and `applyIronCommandExtraDamage` use those numbers when present and a spirit/void type picker chooses the extra damage type. The champion row `iron-command` is unchanged.

**Tech Stack:** ESM `scripts/*.mjs`, vitest, pf2e 8.7.2 pack data in `~/pf2e-data`.

**Spec:** `docs/superpowers/specs/2026-12-29-iron-command-npc-design.md` (#4189, PR #4204).

## Global Constraints

- Row id `iron-command-npc`, `label: "Iron Command"`, `match: /^Iron Command\b/i`, `triggers: ["enemyDamagesSelf"]`, `kind: "selfChoice"`, `enemyChoice: "ironCommand"`, `npcReactor: true`, `withinFeet: 15`, `ironCommandFromText: true`, `priority: 6`, `policy: always`. `descriptionHashes` hold exactly three hashes (the Interrogator, Seldeg Bheldis, Seldeg Bhedlis item texts), computed with `descriptionHash` (`npc-prose-table.mjs`) by a throwaway script from the pack files, never typed from memory.
- Numbers come from the item text: Refuse dice `@Damage[NdM[mental]]` (one enricher, d6 only), extra damage "deal 1 extra damage" or "an additional 3 damage" (exactly one match). Anything else: not offered.
- Offered only when the reactor is the damaged creature, the damaging enemy is a hostile and within 15 feet of the reactor (`pf2eDistanceFeet` from the reactor to the attacker; 15 ft offered, 16 ft not).
- The champion row, its aura trigger, level tables and the Champion's Extra Damage effect do not change; `executeIronCommand` with a champion keeps today's behaviour (level table, pack effect).
- Spirit or void: the module picks the type the target resists less (resistance minus weakness, immunity counts as infinite), spirit on a tie, and never an immune type unless both are immune.
- Drustan is left out (different effect). The reaction does not resolve when the damage dropped the reactor to 0 HP (the existing `after` guard).
- `scripts/dungeon-combat.mjs` is not edited (#2388); `combat-leaves-3.mjs` and `combat-base-reactions.mjs` edits are small and their source-pin tests run after. Repo is public: fixtures use made-up names (`fake-interrogator`), pack-reading tests read `~/pf2e-data` at run time. Agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| NPC reaction item | `{ type: "action", name: "Iron Command", system: { actionType: { value: "reaction" }, description: { value: "<p>...@Damage[2d6[mental]]...</p>" } } }`; the three pack texts differ in wording ("deal 1 extra damage", "an additional 3 damage") and in HTML layout | the three pack files read (`tyrannical-interrogator`, `seldeg-bheldis`, `seldeg-bhedlis`); `isReactionActionItem` |
| Resist / weakness / immunity of an actor | `actor.attributes.resistances` and `.weaknesses` (arrays of `{ type, value }`), `.immunities` (array of `{ type }`); the existing `mentalDamageProfile` reads these (`combat-primitives.mjs`) and also tries `actor.isImmuneTo` | `mentalDamageProfile`; the live check below |
| Reactor and attacker | Combatants with `.actor`, `.token`, `.id`; `reactor.actor.type === "npc"` | `collectChampionOptions` |
| Troop | one actor for conditions; `troopPresent(actor, "prone", { rethrow: true })` and `troopHasCondition` read it across segments | `executeIronCommand`, #3480 |

Task 1 builds one fixture per text from the real pack files and one inline fixture in the live action-item shape. Task 3 reads one live Interrogator's resistances/weaknesses/immunities shape through the ops-verifier before the type picker is trusted.

## Review Focus

- A text changed by one word (hash miss) or a text with two damage enrichers is never offered (Task 1).
- 15 ft offered, 16 ft not; an ally of the reactor damaging it, or a non-hostile, is not offered (Task 2).
- A target immune to spirit gets void; immune to both gets spirit; a spirit weakness is preferred over a void resistance (Task 3).
- The champion's Iron Command still uses the level table and the pack effect (Task 3).
- A troop segment as the damaging enemy: Kneel applies Prone through the troop-aware path, and the mark binds to the segment's token (Task 3).

## File Structure

- Modify `scripts/npc-reactions-ally.mjs`: `readIronCommandNumbers(item)`, `pickIronCommandType(profile)`.
- Modify `scripts/npc-reactions.mjs`: the `iron-command-npc` row (after `iron-command`).
- Modify `scripts/combat-leaves-3.mjs` (`collectChampionOptions`): the `withinFeet` branch and `ironCommandFromText` read.
- Modify `scripts/combat-base-reactions.mjs` (`executeIronCommand`) and `scripts/combat-leaves.mjs` (`applyIronCommandExtraDamage`), `scripts/enemy-choice.mjs` (`ironCommandEnemyPolicy` reads `dice`).
- Tests: `tests/npc-iron-command-row.test.mjs`, `tests/npc-iron-command-collect.test.mjs`, `tests/npc-iron-command-execute.test.mjs`; update the def-id list in `tests/npc-reactions.test.mjs` if it enumerates every def.

### Task 1: The reader and the reviewed row

**Files:**
- Modify: `scripts/npc-reactions-ally.mjs`, `scripts/npc-reactions.mjs`
- Test: `tests/npc-iron-command-row.test.mjs`

**Interfaces:**
- Produces: `readIronCommandNumbers(item): { dice: number, extra: number } | null` (`dice` the d6 count of the one `@Damage[Nd6[mental]]`, `extra` the one extra-damage number); the `iron-command-npc` row in `REACTION_DEFS`.

- [ ] **Step 1: Write the failing tests.**
  - `readIronCommandNumbers` on the three real pack items (read from `~/pf2e-data/packs/pf2e` at run time) gives `{ dice: 2, extra: 1 }`, `{ dice: 5, extra: 3 }`, `{ dice: 6, extra: 3 }` (Interrogator, Bheldis, Bhedlis).
  - Null for: a text with two `@Damage` enrichers, a text with no extra-damage sentence, two extra-damage sentences, a non-d6 dice enricher, an empty or missing description.
  - `the row is pinned and opts in`: `REACTION_DEFS.find(d => d.id === "iron-command-npc")` matches the Global Constraints row (including `descriptionHashes` equal to the hashes of the three pack texts, computed in the test with `descriptionHash`), and `REACTION_DEFS.find(d => d.id === "iron-command").npcReactor` is undefined.
  - `reactionItemsFor({ type: "npc", items: [realInterrogatorItem] })` lists `iron-command-npc`; the same text with one word changed does not; a champion actor with the champion's Iron Command lists `iron-command` only.

- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-iron-command-row.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Implement.** `readIronCommandNumbers` in `npc-reactions-ally.mjs`, beside `readGlimpseNumbers` (same `stripHtml` text; the dice from the raw HTML enricher, the extra damage from `/\b(?:deal|deals) (?:an additional |\d+ extra )?.../` forms: write one regex per wording and require exactly one match overall). Add the row to `REACTION_DEFS` right after `iron-command` with a comment naming #4189. Generate the three hashes with a throwaway script (not committed) and paste the results.

- [ ] **Step 4: Run the test** (as Step 2) plus `tests/npc-reactions.test.mjs`, `tests/npc-reactions-champion-choice.test.mjs`, `tests/npc-ally-protection-riders.test.mjs`. Expected: PASS (update the def-id enumeration in `npc-reactions.test.mjs` if it fails on the new id).

- [ ] **Step 5: Commit** `feat(#4189): iron-command-npc reviewed row and number reader`.

### Task 2: Collecting the NPC option

**Files:**
- Modify: `scripts/combat-leaves-3.mjs` (`collectChampionOptions`, the `for (const { def, item } of rows)` loop)
- Test: `tests/npc-iron-command-collect.test.mjs`

**Interfaces:**
- Consumes: `readIronCommandNumbers`, the row from Task 1.
- Produces: an option `{ reactor, def, ctx }` with `ctx.ironCommand = { dice, extra }` for a self row.

- [ ] **Step 1: Write the failing tests** with the harness of `tests/npc-ally-protection-riders.test.mjs` (combat, tokens, grid 100 / 5 ft), `allowNpc: true`, `includeSelf: true`, `trigger: "enemyDamagesAlly"`:
  - `offered at 15 ft, not at 16 ft`.
  - `the reactor must be the damaged creature: an NPC Interrogator damaged as an ally (target is another creature) gets no iron-command-npc option`.
  - `a non-hostile attacker (an ally of the reactor) is not offered`.
  - `each of the three texts yields its own ctx.ironCommand`.
  - `an unreadable text (not pinned, or readIronCommandNumbers null) is never offered`.
  - `a defeated or reaction-spent reactor is not offered; allowNpc false offers nothing`.
  - `the champion Iron Command for a character reactor is collected as before` (the existing champion-choice test stays green).

- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-iron-command-collect.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Implement.** In the row loop, before the existing `else if (!allyInChampionAura(feet, championAuraFeet(...)))` chain, handle `def.withinFeet`: `if (!self || !hostile || !allyInChampionAura(enemyFeet, def.withinFeet)) continue;` (self rows measure the attacker; `enemyFeet` is already computed). After it, `if (def.ironCommandFromText && !(ctx.ironCommand = readIronCommandNumbers(item))) continue;` beside the glimpse line. Import `readIronCommandNumbers`. One-line style, nothing else in the function changes.

- [ ] **Step 4: Run** the test, the tests of Task 1, `tests/npc-reactions-champion-choice.test.mjs`, every test that `readFileSync`s `combat-leaves-3.mjs` (`grep -ln "combat-leaves-3" tests/*.test.mjs`) and the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), through the same `flock` command. Expected: PASS.

- [ ] **Step 5: Commit** `feat(#4189): collect Iron Command for NPC reactors within 15 ft`.

### Task 3: Execution with the row's numbers and the type picker

**Files:**
- Modify: `scripts/npc-reactions-ally.mjs` (`pickIronCommandType`), `scripts/combat-base-reactions.mjs` (`executeIronCommand`), `scripts/combat-leaves.mjs` (`applyIronCommandExtraDamage`), `scripts/enemy-choice.mjs`
- Test: `tests/npc-iron-command-execute.test.mjs`

**Interfaces:**
- Consumes: `ctx.ironCommand` from Task 2.
- Produces: `pickIronCommandType(profile): "spirit" | "void"` where `profile = { immune: string[], resist: { [type]: number }, weak: { [type]: number } }`; `applyIronCommandExtraDamage(reactor, enemy, item, numbers?)` where `numbers = { extra, type }` selects the hand-built effect with that value and damage type (the pack effect is used only without `numbers`); `ironCommandEnemyPolicy({ dice })` uses `dice` when given.

- [ ] **Step 1: Write the failing tests** (harness of `tests/dungeon-combat-iron-command.test.mjs`):
  - `pickIronCommandType`: spirit on a tie; void when spirit has the higher resistance; void when only spirit is immune; spirit when only void is immune; spirit when both are immune; a spirit weakness beats a void resistance; empty profile gives spirit.
  - `Kneel applies Prone, Refuse deals the row's dice (a 2d6 text rolls 2d6[mental], a 6d6 text 6d6[mental]), no level table`; the reaction is spent; a reactor at 0 HP does not resolve.
  - `the extra-damage effect carries the text's number and the chosen type`: with `extra: 3` and a void pick the created effect has a `FlatModifier` `value: 3`, `damageType: "void"` on `strike-damage` and a `TokenMark` bound to the enemy token; the pack effect (`fromUuid`) is not read for the NPC path.
  - `the champion path is unchanged`: no `ctx.ironCommand` gives the level-table dice and the pack effect (the existing test file stays green).
  - `a troop attacker`: Kneel applies Prone through the troop-aware helper (`troopPresent` is consulted first), and `troopHasCondition` on another segment reads Prone.
  - `the enemy's kneel-or-refuse policy uses the row's dice`: `ironCommandEnemyPolicy({ dice: 6 })` refuses less often than `{ dice: 1 }` per its existing threshold.

- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-iron-command-execute.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Implement.** In `executeIronCommand`: `const numbers = ctx.ironCommand ?? null`; the Refuse dice are `numbers?.dice ?? ironCommandDice(level)`; the policy input adds `dice: numbers?.dice`; when `numbers` is set, build the profile from `attacker.actor` (`attributes.resistances/weaknesses/immunities`, the shape `mentalDamageProfile` reads), call `pickIronCommandType`, and pass `{ extra: numbers.extra, type }` to `applyIronCommandExtraDamage`. In `applyIronCommandExtraDamage` with `numbers` skip the `fromUuid` read, use the hand-built source with `value: numbers.extra` and `damageType: numbers.type` (it already has the `TokenMark` rule and the `withModuleEndsWithCombat` wrapper). Chat note names the chosen type and the number. Update the doc comments naming #4189. `executeAllyProtectionBody`'s call needs no change (`ctx` rides on `chosen`).

- [ ] **Step 4: Run** the test, `tests/dungeon-combat-iron-command.test.mjs`, `tests/enemy-choice.test.mjs`, `tests/dungeon-combat-enemy-choice.test.mjs`, `tests/npc-ally-protection-riders.test.mjs`, source-pin tests for `combat-base-reactions.mjs` and `combat-leaves.mjs` (`grep -ln "combat-base-reactions\|combat-leaves.mjs" tests/*.test.mjs`) and the whole-`scripts/` scan guards, same `flock` command. Expected: PASS.

- [ ] **Step 5: Commit** `feat(#4189): Iron Command NPC execution with the row's numbers`.

## Gate

- All the test files above pass, the source-pin tests of `combat-leaves-3.mjs`, `combat-base-reactions.mjs` and `combat-leaves.mjs` pass, and the scan guards pass.
- **Architecture impact:** none expected (a row in an existing table, readers in an existing module, no import added between modules; `combat-leaves-3.mjs` already imports `npc-reactions-ally.mjs`). If an import is added, run `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` change, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4189, stays open").
- **Live checks (not the worker's):** the ops-verifier, in a scratch combat (the #4177 / #4188 hooks; #4188's forced decision picks the foe's Kneel or Refuse) runs #3602: (check 2) a Skeleton Infantry troop damages the Tyrannical Interrogator, the reaction runs, and `troopHasCondition` reads Prone from another segment; (check 1) one segment is given Quickened and the troop read sees it from another segment. It also reads the live Interrogator's resistance/weakness/immunity shape once (read-only) before the type picker is signed off.

## Self-review

- **Spec coverage:** row and pinned hashes (Task 1); `withinFeet` branch and the reactor-must-be-damaged rule (Task 2); numbers from text, Kneel/Refuse, effect with the text's number and type, reaction spent and 0 HP guard (Task 3); champion row unchanged (Tasks 1 and 3 tests); spirit/void rule (Task 3); troop checks and verification (Task 3 and Gate); Drustan left out (constraint).
- **Decisions beyond the spec:** a weakness counts against a type (resistance minus weakness) so a spirit-weak target gets spirit; the NPC path always uses the hand-built effect so the text's number and type win over the pack effect's level table; `ironCommandEnemyPolicy` gets an optional `dice` so the foe's choice reflects the text's dice.
- **Type consistency:** `ctx.ironCommand = { dice, extra }`, `numbers = { extra, type }`, `pickIronCommandType(profile)` and the row id are named the same in every task.
- **Proportion:** three tasks (reader and row, collection, execution).
