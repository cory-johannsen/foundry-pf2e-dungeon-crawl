# No Cause for Alarm Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No Cause for Alarm rolls one Diplomacy check and compares it with the Will DC of every Frightened creature in a 10 ft emanation (critical success lowers frightened by 2, success by 1), then gives each creature compared a 1-hour immunity; players use the feat card, the AI gets a candidate.

**Architecture:** A new `scripts/no-cause-for-alarm.mjs` holds the pure rules (`degreeAgainstDc`, `frightenedAfter`, the AI offer rule) and the Foundry half (emanation targets, the single roll, condition changes, immunity effect). The player card is hooked on the acting client as Defensive Advance is (`scripts/defensive-advance.mjs`); the roll uses `rollSkillAgainstDc` (`dungeon-combat.mjs` ~26304) per DC from one rolled total, and the AI candidate follows the one-roll-many-DCs shape of #933 (`executeSingleRollMultiAC`).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-no-cause-for-alarm-design.md` (#2589, from the #2569 audit).

## Global Constraints

- Pin: feat `No Cause for Alarm` (`feats/skill/level-1/no-cause-for-alarm.json`, general and skill feat, `system.actions.value` 3, prerequisite "trained in Diplomacy", traits auditory, concentrate, emotion, linguistic, mental), `descriptionHash` `0d82cf4254354f` (planner, `descriptionHash` on the 8.7.2 pack; the worker re-prints it in Task 1 Step 1). A changed text disables the entry and whispers the GM once. Cost read with `featActionCost(item)`; lookup by the per-feat-item flag (not class).
- Targets: every token in a 10 ft emanation of the actor (not the actor), ally or enemy, that has Frightened and no No Cause for Alarm immunity. One Diplomacy roll (the actor's own statistic, posted as one check card); each target's Will DC is `actor.saves.will.dc.value` (the live prepared value, never recomputed). Degrees by PF2e rules against that DC (10 or more above is a critical success, 10 or more below a critical failure, a natural 20/1 shifting one step) via `degreeOfSuccess` (`scripts/npc-reactions.mjs` ~1018); a critical success lowers frightened by 2, a success by 1, a failure or critical failure nothing; a value reaching 0 is removed (`decreaseCondition("frightened")`, once per step, `forceRemove` when the reduction covers the value).
- Immunity: no pack effect exists, so a hand-built effect `Effect: No Cause for Alarm Immunity` (`system.slug` `effect-no-cause-for-alarm-immunity`, `duration { unit: "hours", value: 1, expiry: "turn-start", sustained: false }`, no rule elements, flag `flags.pf2e-dungeon-crawl.noCauseForAlarmImmunity = true`) goes on **every creature compared, whatever its result**, from anyone (an unqualified text); a creature already carrying it is skipped (not compared, not rolled against).
- The actor's own Frightened is not a target. The emanation includes enemies; the module never skips one on purpose.
- Foundry 14 only. Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2589, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| feat item | `type: "feat"`, `system.actions.value: 3`, prerequisite text | prepared item on `actor.itemTypes.feat`; printed live in Task 1 Step 1 |
| Frightened | condition item, `system.slug: "frightened"`, `system.value.value` (number) | `actor.itemTypes.condition` / `actor.conditions.bySlug("frightened")`; read the value with the module's `conditionValueOf` (`dungeon-strike-riders.mjs`); printed live in Step 1 |
| Will DC | n/a | `actor.saves.will.dc.value` (derived, prepared statistic) |
| Diplomacy | n/a | `actor.skills.diplomacy.rank` (derived), `.roll({ createMessage })` returning a roll with `.total` and `.degreeOfSuccess` (the call `rollSkillAgainstDc` uses) |
| immunity | not in a pack | effect item built by the module; the flag is the only identity read |
| token positions | n/a | `tokenDoc.x/y/width/height`, `combat.scene.grid.size`; squares via `chebyshevSquares(a, b, gridSize)` (`dungeon-combat.mjs` ~2966) |

Type branches: Frightened 1 vs 2 vs 3 against each degree; a creature already immune; an ally and an enemy; a token on the 10 ft edge vs outside it; an actor with no Diplomacy training. Each is in the tests, with live-shaped actors beside the pack shape.

## Review Focus

- Only Frightened creatures inside 10 ft are compared; nothing is offered without one (Tasks 1, 2).
- One roll, each creature judged by its own Will DC; frightened falls by 2/1/0 and a value of 0 is removed (Task 1).
- Every creature compared, including a failure, gets the 1-hour immunity; an immune creature is skipped (Task 1).
- The AI uses it only when more allies than enemies are frightened in range and at least one such ally is not immune (Task 2).
- A drifted text disables the feat (Task 1).

## Planner findings

- The feat card's Diplomacy button gives one roll with no per-creature comparison, so the module rolls and compares itself (the spec's choice); the card's own roll is not used, so the module must not also let the player roll it twice: Task 2 posts its card in place of the system's.
- `rollSkillAgainstDc` takes one DC; the plan rolls once with the lowest-DC target and compares the same **total** against every other DC through `degreeOfSuccess`, rather than rolling per target. Task 1 Step 1 confirms the roll's natural-die value is readable for the 20/1 step; if not, the natural step is skipped and noted.

---

### Task 1: Rules, targets and immunity

**Files:**
- Create: `scripts/no-cause-for-alarm.mjs`
- Test: `tests/no-cause-for-alarm.test.mjs` (new)

**Interfaces:**
- Produces: `NO_CAUSE_FOR_ALARM = { name: "No Cause for Alarm", descriptionHash: "0d82cf4254354f" }`; `isNoCauseForAlarm(item)`; `frightenedAfter(value, degree) => number` (critical success -2, success -1, else unchanged, never below 0); `emanationTargets(combat, actorCombatant, { feet: 10 }) => [combatant]` (Frightened, not immune, not the actor, within the emanation); `resolveNoCauseForAlarm(combat, combatant, deps?) => { total, results: [{ targetId, dc, degree, from, to }] }` (one roll, per-target degree, condition change, immunity on every compared target).

- [x] **Step 1 (live gate, worker, read-only):** (skipped: live gate, left to the ops-verifier) re-print the hash; print Herman Brightshield's feat item and a Frightened actor's condition item and `saves.will.dc.value`; check the roll object exposes the natural die; record on the ticket.
- [x] **Step 2: Write the failing tests:** `isNoCauseForAlarm` true for the real text, false for a one-word change; `frightenedAfter` for each degree and values 1-4 (never below 0); `emanationTargets` includes a Frightened ally and enemy at 10 ft, excludes a creature at 15 ft, a non-frightened one, an already-immune one and the actor; `resolveNoCauseForAlarm` with one total against two different Will DCs (a critical success and a failure), frightened 2 reduced to 0 is removed, every compared creature (including the failure) gets the immunity once, and a second use skips them. Fixtures use live shapes (prepared actors, condition items) beside the pack shape.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/no-cause-for-alarm.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2589): No Cause for Alarm rules and immunity`.

---

### Task 2: Player card, AI candidate, architecture and version

**Files:**
- Modify: `scripts/no-cause-for-alarm.mjs` (`onNoCauseForAlarmCard(message, deps?)`, `noCauseForAlarmOffer(combat, combatant)`, `registerNoCauseForAlarmHooks`), `scripts/dungeon-combat.mjs` (the AI candidate beside the other reviewed feat candidates, after reading `computeCompositeVocabularyEntries` ~12096), `scripts/module.mjs` (register beside line 1564), `lang/en.json`, `docs/architecture.md` (via `update-architecture-docs` if imports changed), `module.json` (`version`, `download`)
- Test: `tests/no-cause-for-alarm-offer.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: `noCauseForAlarmOffer(...) => { ok, allies, enemies }` (needs a trained Diplomacy, the 3-action cost within the actions left, at least one eligible target); the player hook (acting client: author is the user, active turn, not agent-controlled; matcher mirrors `isDefensiveAdvanceMessage` with `origin:item:slug:no-cause-for-alarm` then the hash check) calls `resolveNoCauseForAlarm` and posts one card naming the roll, each creature with its Will DC and degree, the frightened change and the immunity; the AI candidate is offered only when `allies > enemies` and at least one frightened ally is not immune.

- [x] **Step 1: Write the failing tests:** not offered with no Frightened creature in range, only immune ones, or no Diplomacy training; offered with one; the player card on the acting client resolves once and posts one card; the AI is offered with 2 frightened allies and 1 enemy, not with 1 ally and 1 enemy, not with only enemies, not when every frightened ally is immune; an enemy in range is still compared and immunized when the feat is used. Fixtures use live shapes.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/no-cause-for-alarm-offer.test.mjs` FAIL.
- [x] **Step 3: Implement** the hooks and the candidate.
- [x] **Step 4: Run to verify they pass,** then `npx vitest run tests/no-cause-for-alarm.test.mjs tests/no-cause-for-alarm-offer.test.mjs tests/module-manifests.test.mjs` plus the neighbours of the composite-feat vocabulary (`ls tests | grep -i "composite\|feat-action\|defensive-advance"`). PASS; one full suite on the branch before the PR.
- [x] (skipped: versions are assigned at merge, #2386; architecture refreshed) **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; refresh `docs/architecture.md` if the import graph changed.
- [x] **Step 6: Commit** `feat(#2589): offer No Cause for Alarm to players and the AI (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2589, stays open").

---

## Gate

- **Architecture impact:** none expected beyond one new `scripts/` file; Task 2 runs `update-architecture-docs` and commits any change in the same PR.
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** with Frightened allies and an enemy within 10 ft of Herman Brightshield, use No Cause for Alarm: one Diplomacy roll, each creature judged by its own Will DC, frightened lowered by degree, all compared creatures immune for an hour; a second use skips them; an AI-controlled Champion uses it only when more allies than enemies are frightened.
- **Owner-review points:** (1) the AI ally-versus-enemy rule is the spec's call; (2) the immunity is read as from anyone for 1 hour, since the text is unqualified; (3) the enemy in the emanation is helped as written.
