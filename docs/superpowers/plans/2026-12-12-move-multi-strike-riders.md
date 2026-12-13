# Move-Plus-Multi-Strike Riders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Heads Will Roll!, the Wereant Disciple's Flying Leap, Rocketing Strafe's melee option, Darting Flurry and Opportune Dodge are offered by extending #1408's `plan.strideStrikes`, each pinned by `descriptionHash`, with every rider the module cannot apply turned off or noted rather than guessed.

**Architecture:** `plan.strideStrikes` (`scripts/npc-move-parse.mjs`, run by `runMoveStrikes` in `scripts/npc-move-trailing.mjs`, driven by `executeStrideStrikes` in `scripts/dungeon-combat.mjs`) gains three optional fields: `bonusDamage`, `strikes` (named Strikes) and a `flyTwice` repeat. The new grammar steps accept a text only when its `descriptionHash` is in a reviewed list, so a drifted text is not parsed. Opportune Dodge is a reaction on #1888's critical-failure-against trigger that runs the same stride-and-Strike loop, with the next-turn MAP carried in an actor flag.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-move-multi-strike-riders-design.md`; builds on `docs/superpowers/plans/2026-12-09-move-multi-strike-map.md` (#1408, merged) and `docs/superpowers/plans/2026-12-12-trip-up.md` (#1888).

## Global Constraints

- Hashes verified against the pf2e 8.7.2 packs (`descriptionHash`, `scripts/npc-prose-table.mjs`; texts in `tests/fixtures/npc-move-multi-strike-8.7.2.json`). Heads Will Roll! `10e79d57d978f8` (every Vorpal Dragon and Archdragon stat block, 2 actions, frequency `{ max: 1, per: "PT1M" }`); Flying Leap (Wereant Disciple) `1af2132d3efdf2` (1 action, once per round); Rocketing Strafe (Rocketeer) `0087e3f9ef1c19` (2 actions); Darting Flurry (The Rabbit Prince) `05ff4cff184d9a` (2 actions); Opportune Dodge (Daemonic Rumormonger) `14d3fa01f676c6` (reaction).
- The Desmohund's Flying Leap (`0e3d82b123f24a`, "Leaps 10 feet into the air and then Glides") is a different ability with the same name and must never match; Rocketing Strafe's slide-pistol option stays out (#2317, #2316).
- Foundry 14 only. Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- "Refs #1898, stays open"; no closing keyword even negated.

## Review Focus

- Heads Will Roll! makes at most two chin blade Strikes at two different creatures, MAP rises only after both, and once used it is not offered again for a minute (Task 1).
- Flying Leap's 2d6 precision applies only when the module can tell the disciple is above the target; otherwise it is not applied and the GM note says so; a creature that began Hidden stays Hidden until after the Strikes (Task 2).
- Rocketing Strafe adds 2d6 to each of its Strikes, not to a Strike made outside it, and the pistol option is never chosen (Task 2).
- Darting Flurry makes exactly the two named Strikes (blade of the Rabbit Prince, harrow card) at different creatures, MAP only after both; a missing named Strike turns the entry off (Task 3).
- Opportune Dodge is offered only after a critical failure against the reactor, Strides at most 20 feet and makes at most one Strike; the extra MAP lands on the reactor's next turn, or the Strike takes the normal MAP with a note (Task 4).
- A changed text or a Desmohund-style same-name item turns its entry off (every task).

## Planner findings

- **Heads Will Roll! does not parse today.** `parseMovementAbility` returns null for the real item (checked against the fixture), so the spec's "if it already parses" branch is not taken. Task 1 adds the "Flies twice; at any point during this movement, the dragon makes up to two chin blade Strikes, each against a different creature within reach" phrasing and the "multiple attack penalty doesn't increase until all Strikes are made" sentence. "Flies twice" means the movement budget is twice the Fly Speed in one continuous movement (the plan's existing `repeat`).
- **No parse of the other four either** (all null today). The frequency `{ max: 1, per: "PT1M" }` is the item's own; the use is spent by the existing frequency handling for movement abilities, and a minute is ten rounds, so within one encounter it behaves as once.
- **The movement grammar is not hash-pinned.** It is regex-based, with a reviewed hash table only for timed teleports (#1743). The new riders are the first that read an item's hash; the parser gets the item already, so each new step checks `descriptionHash(item.system.description.value)` against a reviewed list (`REVIEWED_RIDER_HASHES`) and refuses the rider otherwise.
- **No elevation is tracked.** Nothing in `dungeon-combat.mjs` writes a token's elevation when a creature Flies, so "above the target" is read from the two tokens' `document.elevation` only; when they are equal (the usual case) the bonus is not applied and the GM note says "elevation is not tracked; add 2d6 precision by hand if the disciple is above the target". This is an owner-review point.
- **The existing `plan.strikeDamageBonus` (#1345) is a flat per-plan amount applied once; `bonusDamage` is a different field** (a dice formula applied on each Strike, precision optional, conditional `whenAbove`); the plan reuses `applyChargeExtraDamage` (`npc-move-trailing.mjs:113`) for the roll so crits double it the way it does today.
- **`pounceHidden` does not match the Flying Leap sentence.** The existing step wants "...until after the attack / the Strike / this ability's Strike" and the real text says "this ability's Strikes"; Task 2 widens the regex for the plural.
- **Serialize with #1888** (Opportune Dodge reuses its `critFail` trigger on `attackedInReach`, and Task 4 needs its override-hash pin) and with #1893 if both touch `npc-reaction-overrides.mjs`.

---

### Task 1: Heads Will Roll!

**Files:**
- Modify: `scripts/npc-move-parse.mjs` (new grammar steps; `REVIEWED_RIDER_HASHES`), `data/` only if a table row is needed
- Test: `tests/npc-move-parse.test.mjs`, `tests/dungeon-combat-move-multi-strike.test.mjs`

**Interfaces:**
- Produces: a movement plan for hash `10e79d57d978f8`: `{ kind: "move", modes: ["fly"], repeat: 2, strideStrikes: { limb: "chin blade", maxStrikes: 2, mapRule: "deferredIncrease", perStride: false, endsOnCritFailure: false } }` with `ctx.distinct` true (each Strike at a different creature); steps for "The dragon Flies twice;" and "...makes up to two chin blade Strikes, each against a different creature within reach." and "The dragon's multiple attack penalty doesn't increase until all Strikes are made."

- [x] **Step 1: Write the failing tests.** The real item (every stat block hash `10e79d57d978f8`) parses to the plan above with cost 2 and the item's own frequency; a one-word-changed text and an item with another hash do not; in the executor test two reachable creatures give two Strikes at different creatures at the turn's MAP variant, one creature gives one Strike, none gives the move alone, and a spent frequency is not offered.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-move-parse.test.mjs tests/dungeon-combat-move-multi-strike.test.mjs` FAIL.
- [x] **Step 3: Implement** the three grammar steps and the hash gate.
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#1898): Heads Will Roll! as a multi-Strike movement`.

---

### Task 2: bonusDamage (Flying Leap, Rocketing Strafe)

**Files:**
- Modify: `scripts/npc-move-parse.mjs` (`bonusDamage` steps; `pounceHidden` regex), `scripts/dungeon-combat.mjs` (`executeStrideStrikes` ~19208), `scripts/npc-move-trailing.mjs` (a pure `bonusDamageApplies`)
- Test: `tests/npc-move-parse.test.mjs`, `tests/dungeon-combat-move-multi-strike.test.mjs`, `tests/npc-move-trailing.test.mjs` (`ls tests | grep move-trailing`)

**Interfaces:**
- Produces: `plan.strideStrikes.bonusDamage?: { dice: "2d6", precision: boolean, whenAbove: boolean }`; Flying Leap `{ dice: "2d6", precision: true, whenAbove: true }` (plan: fly, `maxStrikes: 2`, deferred MAP, `distinct`, `pounceHidden: true`); Rocketing Strafe's melee option `{ dice: "2d6", precision: false, whenAbove: false }` (plan: fly, `maxStrikes: 2`, `mapRule: "normal"` because the text says the Strikes take the normal penalty, `distinct`, melee limbs); `bonusDamageApplies(bonus, { moverElevation, targetElevation }): { apply: boolean, note: string | null }` (pure: `whenAbove` needs both elevations finite and mover > target, else `{ apply: false, note: "elevation is not tracked; add <dice> precision damage by hand if <mover> is above <target>" }`); the executor rolls `bonusDamage` after each hitting Strike through `applyChargeExtraDamage` with type `precision` when `precision` (the Strike's own damage type otherwise) and adds the note to `result.gmNote`.

- [x] **Step 1 (gate): precision type.** Read `applyChargeExtraDamage` (`npc-move-trailing.mjs`) and confirm it can roll a `2d6[precision]` damage and double it on a critical hit; if it cannot take a `precision` type, extend it with the smallest change and record that in the test header.
- [x] **Step 2: Write the failing tests.** Parse: the Wereant Disciple's item gives `bonusDamage` precision/`whenAbove`, `pounceHidden`, two distinct Strikes and deferred MAP; the Rocketeer's item gives the melee option with `bonusDamage` (no `whenAbove`) and normal MAP; the Desmohund item parses to nothing; a changed text does not parse. `bonusDamageApplies`: above (3 vs 0) applies, equal and unknown do not and give the note. Executor: Flying Leap hits add 2d6 precision only when above; Rocketing Strafe adds 2d6 to each hit and not to a miss; a creature that began Hidden stays Hidden until after both Strikes.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-move-parse.test.mjs tests/dungeon-combat-move-multi-strike.test.mjs tests/npc-move-trailing.test.mjs` FAIL.
- [x] **Step 4: Implement** the grammar, the pure function, the executor use and the `pounceHidden` plural.
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#1898): bonus damage riders for Flying Leap and Rocketing Strafe`.

---

### Task 3: Darting Flurry (named Strikes)

**Files:**
- Modify: `scripts/npc-move-parse.mjs` (`strikes` step), `scripts/dungeon-combat.mjs` (`strideStrikeLimbs` ~18113, `npcMoveStrikeActions` use in `executeStrideStrikes`), `scripts/npc-move-trailing.mjs` (`runMoveStrikes` unchanged if it can already take a list of actions per opponent)
- Test: `tests/npc-move-parse.test.mjs`, `tests/dungeon-combat-move-multi-strike.test.mjs`

**Interfaces:**
- Produces: `plan.strideStrikes.strikes?: string[]` (the item names the text lists, here `["blade of the Rabbit Prince", "harrow card"]`, each matched against the actor's Strike items by name, case-insensitively), replacing `limb`; `maxStrikes` is the list's length; MAP deferred (the text: "increases only after both attacks"); the entry is off when either named Strike is missing from the actor.

- [x] **Step 1: Write the failing tests.** The real item parses to the two names with deferred MAP and cost 2; the executor makes exactly those two Strikes, each at a different creature when two are in reach, one creature giving one Strike (the first named), no creature giving the move alone; a actor lacking "harrow card" is not offered; a changed text does not parse.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-move-parse.test.mjs tests/dungeon-combat-move-multi-strike.test.mjs` FAIL.
- [x] **Step 3: Implement** the grammar step and `strideStrikeLimbs` handling of `strikes`.
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#1898): Darting Flurry's two named Strikes`.

---

### Task 4: Opportune Dodge

**Files:**
- Modify: `scripts/npc-reaction-overrides.mjs` (one hash-pinned element), `scripts/npc-reaction-triggers.mjs` (`EXECUTABLE_SHAPES`, def fields), `scripts/dungeon-combat.mjs` (`executeStrideStrikeReaction`; `collectOtherTriggeredOptions` for the new shape; the turn-state seed), `scripts/agent-candidates.mjs` (`initAgentTurnState` unchanged; the seed reads the flag where `getAgentTurnState` creates a fresh state, `dungeon-combat.mjs:11575`)
- Test: `tests/npc-reaction-triggers.test.mjs`, `tests/dungeon-combat-opportune-dodge.test.mjs` (new)

**Interfaces:**
- Consumes: #1888's `descriptionHash` pin on override elements and its `critFail` param on `attackedInReach`.
- Produces: the override element `{ descriptionHash: "14d3fa01f676c6", trigger: { kind: "attackedInReach", params: { limb: null, melee: false, targetsReactor: true, rangeFeet: null, critFail: true } }, effect: { shape: "strideStrike", params: { maxFeet: 20, maxStrikes: 1, carryMap: true } } }`; `"strideStrike"` in `EXECUTABLE_SHAPES` and a derived def carrying `strideStrike`; `executeStrideStrikeReaction(combat, chosen, attacker, decision): Promise<{ performed: boolean }>` which spends the reaction, Strides up to `min(maxFeet, Speed)` with reactions suppressed through the movement plan the AI's Stride-and-Strike uses (`runMoveStrikes` with `maxStrikes: 1`, the attacker preferred as the first opponent), and writes the actor flag `moduleFlag.mapCarry = { combatId, round, increments: <Strikes made> }`; the turn-state seed adds `increments` to `mapIncrement` when the actor's next turn starts in the same combat, then clears the flag; with a failed seed the Strike has already used the normal MAP and the chat note says "the extra multiple attack penalty on its next turn could not be carried; apply it by hand".

- [ ] **Step 1 (gate): the reaction can reuse the move loop.** Read `executeStrideStrikes` and its callers and confirm the loop can run from a reaction (no dependence on `planned` being built from a candidate); if it cannot, build a small `planned` from `planPostureWalk` with the reactor's 20-foot budget and record that in the test header. If the Stride cannot be walked from a reaction at all, the entry stays off with that reason in the audit.
- [ ] **Step 2: Write the failing tests.** Triggers: the real item classifies as executable `strideStrike`; a changed text does not. Collector: a critically failed Strike (melee or ranged) against the reactor offers it; a failure, a success, a critical failure against another creature and a spent reaction do not. Executor: the Stride is at most 20 feet (and at most the reactor's Speed), one Strike at most, the reaction is spent once; the flag is written with the number of Strikes made; the reactor's next turn starts with that `mapIncrement` and the flag is cleared; with the seed unavailable the note is posted.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-reaction-triggers.test.mjs tests/dungeon-combat-opportune-dodge.test.mjs` FAIL.
- [ ] **Step 4: Implement** the override, the shape, the executor, the flag write and the seed.
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#1898): Opportune Dodge's Stride and Strike with a carried MAP`.

---

### Task 5: The audit and the version bump

**Files:**
- Modify: the audit fixtures for the movement family (`tests/fixtures/npc-move-audit.json` or the one `tests/npc-move-parse.test.mjs` names; `ls tests/fixtures | grep move`) and `tests/fixtures/npc-other-reaction-audit.json`, with their count constants; `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs` and the audit tests named above

- [ ] **Step 1: Regenerate the audit fixtures** with the commands named in their tests' headers. Confirm the diffs move every Heads Will Roll! row, the Wereant Disciple's Flying Leap, the Rocketeer's Rocketing Strafe, Darting Flurry and Opportune Dodge to offered, leave the Desmohund's Flying Leap not offered, and change nothing else; record each rider the module cannot apply in the row's note (the elevation comparison, the pistol option).
- [ ] **Step 2: Update the count constants** to the regenerated values.
- [ ] **Step 3: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 4: Run the neighbours.** `npx vitest run tests/npc-move-parse.test.mjs tests/dungeon-combat-move-multi-strike.test.mjs tests/dungeon-combat-opportune-dodge.test.mjs tests/npc-reaction-triggers.test.mjs tests/npc-reaction-other-coverage.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [ ] **Step 5: Commit** `feat(#1898): move-plus-multi-Strike riders, audit and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1898, stays open"); the ticket moves to `verification` for the live check.

---

## Gate

- **Architecture impact:** none expected (edits to existing files; no new file or import). If a new file appears, run `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` and `data/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Vorpal Dragon's Heads Will Roll! makes two Strikes at two creatures; a Wereant Disciple's Flying Leap Strikes twice (the above-target bonus is noted rather than applied unless elevations differ).
- **Owner review points:** (1) "above the target" is read from token elevation, which the module never sets when a creature Flies, so the Flying Leap bonus is normally not applied and the GM note says so; (2) Opportune Dodge's extra MAP is carried by an actor flag consumed at the reactor's next AI turn, with a note when it cannot be; (3) Rocketing Strafe takes the normal MAP per the text, not the deferred increase; (4) the plan depends on #1888 (the hash pin and the `critFail` trigger).
