# Enemy Damage Reactions on NPC Area Damage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Depends on:** #4189 (Iron Command for NPC reactors; plan `docs/superpowers/plans/2026-12-29-iron-command-npc.md`) for the Iron Command NPC row the live check needs. Tasks 1-4 are independent of it (Archon's Protection and the champion rows already work through `resolveAllyProtection`); only the Gate's live check needs #4189's code, so the dispatcher may release the ticket without `blocked`.

**Goal:** An NPC (or AI-controlled character) reactor with a damage reaction is offered it when an enemy damages it through a burst, area, cone or emanation ability, the way it already is for a Strike.

**Architecture:** A new leaf `scripts/damage-reactions.mjs` exports `offerEnemyDamageReactions(combat, attacker, target, args, deps)`, which runs the existing pair (`resolveAllyProtection` with `allowNpc: true`, then `applyDamageWithProtection`, whose `after` step runs the post-damage reaction) and falls back to a plain `target.actor.applyDamage(args)` on any failure so damage is never lost. `module.mjs` hands the two collaborators over once (the `setForcedActionsCore` pattern), so the leaf imports no combat module (#2388). Each wired path calls the helper instead of `.applyDamage(`. A scan test classifies every `.applyDamage(` site.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-enemy-damage-reactions-everywhere-design.md` (#4236, PR #4239).

## Global Constraints

- Helper contract: `offerEnemyDamageReactions(combat, attacker, target, args, deps = core): Promise<unknown>` resolves what `actor.applyDamage` resolves. `args` is the exact `applyDamage` argument object (`{ damage, token, outcome?, ... }`); `incomingDamage` is `Number(args.damage?.total ?? args.damage) || 0`. `resolveAllyProtection(combat, attacker, target, { allowNpc: true, allowPlayers: true, incomingDamage })` then `applyDamageWithProtection(target.actor, args, protection)`. A missing core, a missing `attacker`/`target.actor` or any throw logs once and calls `target.actor.applyDamage(args)` instead.
- Offered to: NPC rows with `npcReactor` and AI-controlled characters; player characters keep their awaitable prompt (`allowPlayers`). A protector's resistance lands before the damage; Iron Command and other `after` steps run after. A troop reactor or attacker reads the whole troop (#3480; no change here).
- **Wired families** (an enemy creature's ability damage): the NPC save/area/burst/cone/emanation executors, the grab, drain, blood-drain and gnaw appliers, `giant-ant-army`, `spellshape-extra-targets`, and `combat-three-ranged-strikes` (which also gets `allowNpc`).
- **Not offered** (kept as plain `.applyDamage(`, classified in the guard): persistent damage ticks (`persistent-now`), traps and hazards (`trap-combat`, `hazard-reaction-runtime`, `hazard-reset`), environmental damage (critical deck, falls, carry-landing), reaction counter-damage and the reactions' own riders (no re-entry, #1030), self-inflicted damage, healing paths (`healApplyArgs`, negative damage). The persistent and hazard exclusions are the spec's flagged judgement calls.
- `scripts/dungeon-combat.mjs` is not edited (#2388). Many wired files are source-pinned; run their pin tests after each edit and keep pinned lines verbatim. New `module.mjs` lines obey the module-load test (no `game` read at load; registration through `safeRegister` or a direct call that reads nothing). Foundry 14 only; agents never bump `module.json`. Fixtures use made-up names.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| `resolveAllyProtection` | `(combat, attacker, target, { allowPlayers, incomingDamage, allowNpc }) -> { resistance, negate, after, reduction? }`; `none` when not a module combat | `combat-ability-reactions.mjs` ~684 |
| `applyDamageWithProtection` | `(actor, args, protection)`: negate returns undefined; applies with resistance (and `reduction`, #4159); runs `protection.after()` inside try/catch | `combat-leaves-3.mjs` ~992 |
| Strike seam precedent | `resolveAllyProtection(combat, attacker, target, { incomingDamage: Number(roll.total) || 0, allowNpc: true })` then `applyDamageWithProtection(target.actor, { damage, token, outcome }, protection)` | `combat-strike-executors.mjs` ~90 |
| Reactor eligibility | `reactor.actor.type === "npc"` with `def.npcReactor`, or a character; AI-controlled via `getFlag(MODULE_ID, "agentControlled")` | `collectChampionOptions` |
| Damage arg | `args.damage` is a `DamageRoll` (has `.total`) or a number; `outcome` optional | the call sites below |

Fixtures: an unlinked NPC reactor with an `npcReactor` row, a `DamageRoll`-shaped object, and a plain number.

## Review Focus

- A reactor out of range (16 ft for the 15 ft rows) is not offered anything and the damage applies exactly as before (Task 3).
- Persistent, hazard, counter-damage and heal paths are never offered a reaction (Task 1 guard, Task 3).
- The helper never swallows the damage: a throw anywhere falls back to a plain `applyDamage` once (Task 2).
- Several targets in one burst: each target's own reactor is offered separately and each `after` runs once (Task 3).
- A negated hit (Glimpse's Repent) applies no damage and does not offer Iron Command (existing `resolveAllyProtection` behaviour, pinned in Task 2).

## File Structure

- Create `scripts/damage-reactions.mjs`: `offerEnemyDamageReactions`, `setDamageReactionsCore`.
- Modify `scripts/module.mjs`: one `setDamageReactionsCore({ resolveAllyProtection, applyDamageWithProtection })` call (the other `set*Core` calls are the model).
- Modify the wired files in Tasks 3-4; modify every other file with a `.applyDamage(` site to add its classification marker.
- Create `tests/damage-reactions.test.mjs`, `tests/damage-reaction-sites-guard.test.mjs`, `tests/damage-reactions-wired.test.mjs`.
- Modify `docs/architecture.md` and `GROUPS` (skill `update-architecture-docs`).

### Task 1: Verified inventory and the scan guard

**Files:**
- Modify: every `scripts/*.mjs` that contains a real `.applyDamage(` call (one-line marker comment per site).
- Test: `tests/damage-reaction-sites-guard.test.mjs`

**Interfaces:**
- Produces: the marker `// dmg-reaction: <family> <reason>` on (or at the end of) every real `.applyDamage(` call, `family` one of `wired`, `persistent`, `hazard`, `environment`, `counter`, `self`, `heal`, `helper` (the one call inside `damage-reactions.mjs`'s fallback and `applyDamageWithAllyResistanceInner`), `dep` (a `deps.applyDamage(` injection whose implementation is classified where it is supplied); the guard fails on an unmarked call, on an unknown family, and on a `wired` marker whose call is not `offerEnemyDamageReactions(`.

- [ ] **Step 1: Verify the inventory.** Run `grep -n "\.applyDamage(" scripts/*.mjs` (about 87 hits, comments included) and confirm each real call's family against the starting table below; the worker corrects any row it finds wrong and records the final table in the PR description. Starting table (file: lines; family):
  - **wired** (become helper calls in Tasks 3-4): `combat-npc-abilities.mjs` 533, 601, 921, 964, 1131, 1273; `npc-area-degree-execute.mjs` 93; `smoke-cone-execute.mjs` 87; `npc-strike-save-execute.mjs` 96; `combat-strike-executors.mjs` 398 and the `applyDamage:` dep at 433 (supplies `npc-move-save-execute.mjs` 121, `dep`), plus the NPC-ability sites among 313, 672, 729, 753, 794, 862, 956, 1025, 1077, 1101, 1179, 1281, 1483 that the worker confirms are an enemy creature's ability damage; `npc-move-trailing.mjs` 134; `giant-ant-army.mjs` 316 via `afflictions.applyDamage` (`afflictions.mjs` 292); `spellshape-extra-targets.mjs` 171; `npc-grab-save-apply.mjs` 78, `npc-drain-apply.mjs` 54, `npc-drain-variants-apply.mjs` 102 and 149, `npc-blood-drain-apply.mjs` 83, `npc-gnaw-apply.mjs` 30 (each `deps.applyDamage`, `dep`; the real call is where the dep is supplied); `combat-three-ranged-strikes.mjs` 95 (already calls `resolveAllyProtection`; gets `allowNpc`).
  - **already protected** (a Strike or spell attack seam that already calls `resolveAllyProtection`/`applyDamageWithProtection`; mark `wired` with reason "existing seam", no change): `combat-spell-executors.mjs` 806, the Strike sites at `combat-strike-executors.mjs` ~90, 272, 1343, `paired-shots.mjs`, `reaction-intercept.mjs` 788.
  - **persistent**: `persistent-now.mjs` 64, 113. **hazard**: `trap-combat.mjs` 257, 352; `hazard-reaction-runtime.mjs` 493; `hazard-reset.mjs` 50 (heal). **environment**: `dungeon-critical-deck.mjs` 568, 577, 593; `carry-landing.mjs` 82. **counter**: `combat-base-reactions.mjs` 620, 669, 843, 1453, 1543; `combat-strike-reactions.mjs` 1019; `combat-ability-reactions.mjs` 1354; `attach-rider.mjs` 107; `chant-rider.mjs` 42; `strike-equipment-riders.mjs` 218; `triangle-shot-logic.mjs` 113; `gunslinger-shot-feats.mjs` 111; `fresh-produce-feat.mjs` 216; `last-strike-followups.mjs` 223; `siphon-mind.mjs` 154; `meteoric-spellstrike.mjs` 125; `spellstrike-recharge-feats.mjs` 307; `penetrating-fire.mjs` 142; `chaotic-spell.mjs` 235; `elemental-blast.mjs`/`two-element-blast.mjs` (`d.applyDamage`, `dep`). The worker decides any of these that is an enemy creature's own ability damage rather than a reaction rider, and moves it to wired with a line in the PR description.
  - **self / heal**: `save-outcome-hooks.mjs` 336 (suffocation, self), `combat-leaves.mjs` 3161 and the heal calls (`battle-medicine`, `combat-leaves-4` 4704, `combat-primitives` 3060, `combat-spell-executors` 902/985/1044/1106, `combat-ability-reactions` 1177, `combat-leaves` 2522, `npc-regeneration`, `cursed-healing`): `heal`/`self`.
- [ ] **Step 2: Write the failing guard test** `tests/damage-reaction-sites-guard.test.mjs` modelled on `tests/area-damage-guard.test.mjs` (a `callsIn(text)` that skips comments and definitions, a whole-`scripts/` scan): every real `.applyDamage(` call carries the marker with a known family and a non-empty reason; a `wired` marker's call text contains `offerEnemyDamageReactions(` unless its reason starts `existing seam`; an unmarked synthetic call fails (negative fixtures).
- [ ] **Step 3: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/damage-reaction-sites-guard.test.mjs`. Expected: FAIL (no markers yet).
- [ ] **Step 4: Annotate.** Add the one-line marker to every site (no behaviour change); for the `wired` rows that Tasks 3-4 will change, use the temporary reason `pending wire (#4236)` and let the guard accept that reason only until Task 4 removes the last one (the Task 4 test asserts none remain).
- [ ] **Step 5: Run** the guard, `tests/strike-damage-guard.test.mjs`, `tests/area-damage-guard.test.mjs`, `tests/apply-damage-roll-options-guard.test.mjs`, every test that `readFileSync`s an annotated file (`grep -ln "readFileSync" tests/*.test.mjs` filtered to those naming the files) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through the same `flock` command. Expected: PASS (comments only; if a source-pin line match breaks, move the marker to the line end).
- [ ] **Step 6: Commit** `test(#4236): classify every applyDamage call site`.

### Task 2: The helper leaf

**Files:**
- Create: `scripts/damage-reactions.mjs`
- Modify: `scripts/module.mjs`
- Test: `tests/damage-reactions.test.mjs`

**Interfaces:**
- Produces: `offerEnemyDamageReactions(combat, attacker, target, args, deps?)`, `setDamageReactionsCore({ resolveAllyProtection, applyDamageWithProtection })`.

- [ ] **Step 1: Write the failing tests** (injected collaborators): protection is resolved with `allowNpc: true`, `allowPlayers: true` and `incomingDamage` from a `DamageRoll`-shaped object and from a plain number; `applyDamageWithProtection` receives `(target.actor, args, protection)` and its result is returned; a negate protection means no `actor.applyDamage`; `after` runs once through `applyDamageWithProtection`; a throw in `resolveAllyProtection` or in `applyDamageWithProtection` falls back to exactly one plain `target.actor.applyDamage(args)` (and a throw in the fallback propagates, as a plain call would); no core set or no attacker falls back; `allowNpc` is passed for an NPC attacker and an AI character attacker.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/damage-reactions.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (imports nothing) and add the one `setDamageReactionsCore(...)` call in `module.mjs` next to `setForcedActionsCore`, importing `resolveAllyProtection` and `applyDamageWithProtection` from where `module.mjs` already imports their siblings; mark the leaf's fallback call `// dmg-reaction: helper fallback`.
- [ ] **Step 4: Run** the test, the Task 1 guard, `tests/module-load-safety.test.mjs`, `tests/combat-module-cycles.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4236): offerEnemyDamageReactions helper`.

### Task 3: Wire the NPC save and area executors

**Files:**
- Modify: `scripts/combat-npc-abilities.mjs`, `npc-area-degree-execute.mjs`, `smoke-cone-execute.mjs`, `npc-strike-save-execute.mjs`, `npc-move-save-execute.mjs` (through its dep in `combat-strike-executors.mjs`), `npc-move-trailing.mjs`, `spellshape-extra-targets.mjs`, `combat-three-ranged-strikes.mjs`
- Test: `tests/damage-reactions-wired.test.mjs`

- [ ] **Step 1: Write the failing tests** driving each executor with its existing harness: each wired path calls `offerEnemyDamageReactions` with the attacker, the target and the same `args` it used to pass to `applyDamage` (assert on a spy installed through `setDamageReactionsCore` or the helper's `deps`); an NPC Archon's-Protection-style reactor in range gets resistance applied before the damage and `after` once; an out-of-range reactor is not offered anything and the plain damage applies; several targets each get their own protection; a troop attacker (segment views) works; `combat-three-ranged-strikes` passes `allowNpc: true`; persistent, hazard and counter paths still call plain `applyDamage` (spy).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/damage-reactions-wired.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** At each Task 1 `wired` site replace `target.actor.applyDamage(args)` with `offerEnemyDamageReactions(combat, combatant, target, args)` (the executor's `combat`, acting `combatant`, damaged `target`/`victim`), keep the surrounding `applyDefeatIfReducedToZero` calls in place, and update the marker to `wired` with its real reason. Where an executor takes its damage function by injection (`deps.applyDamage`), the supplier in `combat-strike-executors.mjs` is changed, not the executor.
- [ ] **Step 4: Run** the new test, the Task 1 guard, the executors' own tests (`grep -ln "npc-area-degree-execute\|smoke-cone-execute\|npc-strike-save-execute\|npc-move-save-execute\|npc-move-trailing\|spellshape-extra-targets\|combat-three-ranged-strikes\|combat-npc-abilities" tests/*.test.mjs`), the strike and area damage guards and the whole-`scripts/` scan guards, same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4236): area, burst, cone and emanation damage offers enemy damage reactions`.

### Task 4: Appliers, giant ant army, docs

**Files:**
- Modify: `npc-grab-save-apply.mjs`, `npc-drain-apply.mjs`, `npc-drain-variants-apply.mjs`, `npc-blood-drain-apply.mjs`, `npc-gnaw-apply.mjs`, `giant-ant-army.mjs` / `afflictions.mjs` (the `applyDamage` dep suppliers), `docs/architecture.md`
- Test: extend `tests/damage-reactions-wired.test.mjs`

- [ ] **Step 1: Write the failing tests:** each applier's supplier routes through the helper (grab, drain, blood drain, gnaw, giant ant sting) with the same arguments and multiplier handling as before; a reactor in range is offered; a self-targeted or ally-targeted application (no enemy attacker) is not; `afflictions.applyDamage` used by an ongoing affliction tick stays plain (classified `persistent`).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/damage-reactions-wired.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the supplier changes (find each `deps.applyDamage` supplier with `grep -n "applyDamage:" scripts/*.mjs`), set each marker to its final family, and make the guard reject the temporary `pending wire (#4236)` reason (a test asserts none remain).
- [ ] **Step 4: Docs.** Run the `update-architecture-docs` skill: one sentence in `docs/architecture.md` for `damage-reactions.mjs` (imported by the wired modules and `module.mjs`; imports nothing) and its `GROUPS` entry. Do not edit the generated graph or `docs/dungeon-combat-clusters.md`.
- [ ] **Step 5: Run** the two new test files, the guard, `tests/combat-module-cycles.test.mjs`, `tests/module-load-safety.test.mjs`, the source-pin tests of every edited file (`grep -ln "readFileSync" tests/*.test.mjs` naming them) and the whole-`scripts/` scan guards, same `flock` command. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4236): drain, grab, gnaw and ant army damage offer enemy damage reactions`.

## Gate

- All the test files above pass; the guard, the source-pin tests of every edited file, the cycle test, the module-load test and the scan guards pass.
- **Architecture impact:** one new leaf (`damage-reactions.mjs`) imported by the wired modules and `module.mjs`; Task 4 Step 4 updates the prose and `GROUPS`, and `update-architecture-docs` keeps them in step.
- **Deployment impact:** `scripts/` change, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4236, stays open").
- **Live check (the ops-verifier's, owner confirmation; needs #4189's code):** in a scratch combat (the #4177 route with `noRewards` and `holdAi`) a Skeleton Infantry troop uses Hurl Javelins! and Lower Spears! against the Tyrannical Interrogator within 15 ft; Iron Command is offered, the foe's kneel-or-refuse is forced with #4188's hook, and the `after` step runs once; a target 20 ft away is not offered it.

## Self-review

- **Spec coverage:** shared helper in a leaf (Task 2); wired and excluded paths with per-site classification and scan guard (Task 1); helper serves characters and NPCs with `allowPlayers` (Task 2 constraints and tests); order of resistance and `after` (Task 3 tests); `combat-three-ranged-strikes` `allowNpc` (Task 3); live check (Gate).
- **Decisions beyond the spec:** the marker comment is the guard's mechanism (as `area-damage-guard` uses); the helper falls back to a plain `applyDamage` on any error so a reaction bug can never lose damage; collaborators come in through a `set*Core` call like `forced-actions.mjs` so the leaf has no imports; the inventory table is a starting point the worker verifies line by line because ~50 of the sites are reaction riders whose family (wired vs counter) needs a read of the code.
- **Type consistency:** `offerEnemyDamageReactions`, `setDamageReactionsCore`, the marker `// dmg-reaction: <family> <reason>` and its family names are used the same in every task.
- **Proportion:** four tasks (inventory and guard, helper, executors, appliers and docs); the Task 1 table is the one place the plan lists many lines, as the spec requires.
