# actionInReach Trigger and reactorGrabs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the "uses an action to Strike or attempt a skill check" reactions (Tail Lash, Wrappings Lash; about 30 creatures) by adding a skill-check half, add a `reactorGrabs` trigger, and run the giant mantis's Deadly Mandibles.

**Architecture:** The grammar maps the Strike-or-skill-check trigger to a new `actionInReach` kind (Strike half emitted from the existing attack-reaction path, skill-check half from a new intercept composed into the `Check.roll` wrapper in `scripts/check-roll-install.mjs`). Both run `counterStrike` with the riders #1402 adds. `reactorGrabs` is emitted from an `onGrabRecorded` observer. Deadly Mandibles is a reviewed override with a `pullFirst` rider. No new `scripts/` file.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-action-in-reach-and-grab-reactions-design.md` (#1403; builds on #1344, #1402)

## Global Constraints

- **Depends on #1402 being merged first** (its `riders` on counterStrike params, `disruptOnCrit`, the Tail Lash and Wrappings Lash overrides, `def.riders` copied by `buildDerivedReactionDefs`). If #1402 is not on `origin/main`, stop and tell the dispatcher; do not re-implement its riders.
- Only a check made as an action counts: an unreadable roll context, a secret roll, a passive or non-action check never fires.
- The skill-check reaction fires before the roll resolves (Tail Lash's -2 circumstance applies to the triggering roll; a critical hit by the reaction's Strike cancels the roll and the action stays spent).
- One check seen by two paths fires once; once per round and the usual gates apply (agent-controlled reactor, reaction unused, the roller observed, in reach of the reactor's Strike limb, line of sight).
- `reactorGrabs` fires only for the reactor being the grabber, once per recorded grab.
- Deadly Mandibles: pull the grabbed creature adjacent with `pullTokenToward`, then a mandibles Strike; already adjacent means Strike only; no legal adjacent space means the reaction is not spent and does not run.
- Out of scope: Fast Swallow and Swallow Whole (#1421), other skill-check reactions (#1893), #1887, #1888.
- Foundry 14 only. Deployment impact: none. Architecture impact: none (no new file; confirm no new import edge).
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **Grammar split.** The parse at `scripts/npc-reaction-triggers.mjs:73` (`takes|uses an action to Strike( or attempt a skill check)?`) becomes: with the skill-check clause, `{ kind: "actionInReach", params: { limb, strike: true, skillCheck: true } }`; without it, unchanged `attackedInReach`. `WIRED_TRIGGERS` gains `actionInReach` and `reactorGrabs`. Golden audit rows for the nine Tail Lash and one Wrappings Lash rows change trigger name; #1402's overrides for the river drake and morrigna move to `actionInReach` in this plan (the worker edits those two entries).
- **Strike half** reuses `collectOtherTriggeredOptions` (`dungeon-combat.mjs` near 4750): `OTHER_TRIGGERED_KINDS` gains `actionInReach`, treated like the `attackedInReach` limb-reach branch.
- **Skill-check half** is a new `skillCheckReactionIntercept({ getCombat, collectOptions, commit })` exported from `scripts/check-roll-intercept.mjs`, composed after `acBonusIntercept` in `installCheckRollInterception` (GM clients only, as the AC-bonus path). The wrapper gains one result key `[CHECK_ROLL_CANCELLED]: true`, on which `wrapped` returns `null` without calling the original (the same value Check.roll returns when a dialog is cancelled). The -2 is added to the roll as a circumstance `Modifier` pushed onto `check` before the original runs (the reaction Strike resolves first, so the intercept knows the outcome).
- **The "made as an action" marker** is a roll option beginning `action:` or a truthy `context.action`; the worker confirms it against a real skill-check chat message (play history or the live world with the `foundry-rest` skill) before relying on it, and fails closed when absent. A plain sheet skill roll is not an action.
- **Player-client skill checks** are not intercepted (the wrapper's reaction path is GM-only, as for #931); a player's own roll is handled after the fact by a `createChatMessage` handler that lets the Strike-back happen without the -2 or the cancel, and says so in the chat note. State this limitation in the PR.

## Review Focus

- A skill check by a creature in reach vs one outside reach: fires once vs not at all.
- A passive Perception check, a secret check, a flat check and a plain sheet skill roll: no fire.
- The same check hitting the wrapper and the chat handler: fires once.
- A critical hit by the Tail Lash or Wrappings Lash Strike on a skill check: the roll is cancelled, the roller's action is not refunded.
- A miss or plain hit: the check still rolls, with -2 circumstance only on a hit (Tail Lash) and no change for Wrappings Lash.
- Deadly Mandibles with the target already adjacent, with a free adjacent square, and with no space; and a grab by a different creature than the reactor.
- `onGrabRecorded` firing twice for one grab (re-recorded): one reaction.

---

### Task 1: Grammar, trigger lists and the Strike half

**Files:**
- Modify: `scripts/npc-reaction-triggers.mjs`, `scripts/npc-reaction-overrides.mjs` (river drake and morrigna entries from #1402 to `actionInReach`), `scripts/dungeon-combat.mjs` (`OTHER_TRIGGERED_KINDS`, `collectOtherTriggeredOptions`)
- Test: `tests/npc-reaction-triggers.test.mjs`, `tests/npc-reaction-other-coverage.test.mjs` and its audit fixture, `tests/dungeon-combat-npc-other-reactions.test.mjs`

**Interfaces:**
- Produces: trigger `{ kind: "actionInReach", params: { limb, strike: true, skillCheck: boolean } }`; `reactorGrabs` in `WIRED_TRIGGERS`.

- [ ] **Step 1: Write failing tests:** every Tail Lash and Wrappings Lash phrasing in the audit parses to `actionInReach` with the right limb; the Strike-only phrasing still parses to `attackedInReach`; the Strike by a creature in reach of the tail fires the reaction as before; the golden rows are `offered: true` with the new trigger name and counts.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-reaction-triggers.test.mjs tests/npc-reaction-other-coverage.test.mjs tests/dungeon-combat-npc-other-reactions.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the grammar change, list changes and collector branch; regenerate the audit fixture rows as its test header describes.
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: actionInReach trigger and its Strike half (Refs #1403)"
```

### Task 2: The skill-check half

**Files:**
- Modify: `scripts/check-roll-intercept.mjs` (`CHECK_ROLL_CANCELLED`, cancel handling in `installCheckRollWrapper`, new `skillCheckReactionIntercept`), `scripts/check-roll-install.mjs` (compose it after `acBonusIntercept`), `scripts/dungeon-combat.mjs` (new exported `collectActionInReachSkillOptions(combat, roller, rollContext)` and `commitSkillCheckReaction(combat, chosen, roller, check, context)` that runs `executeCounterStrikeReaction` and returns `{ penalty, cancel }`; a `createChatMessage` fallback handler for player-client checks), `scripts/module.mjs` (hook line)
- Test: `tests/check-roll-intercept-skill.test.mjs` (new), `tests/dungeon-combat-action-in-reach-skill.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1; #1402's `disruptOnCrit` rider result `{ disrupted }` from `executeCounterStrikeReaction`.
- Produces: `skillCheckReactionIntercept({ getCombat, collectOptions, commit })` returning `null` or `{ [CHECK_ROLL_CANCELLED]: true }` or a partial context carrying the -2 `Modifier` (the worker confirms how a pushed modifier reaches `Check.roll`, `check.push` before the original call, and adds the injection point to the wrapper if needed).

- [ ] **Step 1: Write failing tests:** the wrapper returns `null` without calling the original when the intercept returns the cancel key; an action skill check by an in-reach creature runs the reaction before the original, a non-action, secret, passive or out-of-reach check does not; a critical-hit Strike cancels, a hit adds the -2 for Tail Lash only; one check through wrapper and chat handler fires once; an intercept that throws leaves the roll normal.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/check-roll-intercept-skill.test.mjs tests/dungeon-combat-action-in-reach-skill.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** The marker is confirmed per the planner decision above.
- [ ] **Step 4: Run to verify pass:** same command plus `tests/check-roll-intercept*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: skill-check half of actionInReach through the Check.roll wrapper (Refs #1403)"
```

### Task 3: reactorGrabs and Deadly Mandibles

**Files:**
- Modify: `scripts/npc-reaction-overrides.mjs` (Deadly Mandibles entry pinned to "pulls the creature adjacent to it, then makes a mandibles Strike against the creature", trigger `{ kind: "reactorGrabs", params: { limb: "leg" } }`, counterStrike with `riders: { pullFirst: true }`), `scripts/dungeon-combat.mjs` (`registerNpcGrabReactions()` observer beside `registerChampionGrabReactions`, `collectGrabReactorOptions`, the `pullFirst` rider in `executeCounterStrikeReaction` using `pullTokenToward(combat, reactor, target, squares)`), `scripts/module.mjs` (call at `ready` next to `registerChampionGrabReactions`)
- Test: `tests/dungeon-combat-npc-grab-reactions.test.mjs` (new), audit fixture

**Interfaces:**
- Produces: `registerNpcGrabReactions(): () => void`; `riders.pullFirst`.

- [ ] **Step 1: Write failing tests:** a grab recorded by the mantis offers and runs Deadly Mandibles (pull then Strike, reaction spent); already adjacent runs only the Strike; no space leaves the reaction unspent and runs nothing; a grab by another creature, a second `onGrabRecorded` for the same grab, a spent reaction, and changed item text do nothing; Fast Swallow stays unoffered.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-npc-grab-reactions.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** Mark the reaction spent only after the pull moved the target or the target was already adjacent.
- [ ] **Step 4: Run to verify pass:** same command plus the Task 1 tests. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: reactorGrabs trigger and Deadly Mandibles (Refs #1403)"
```

### Task 4: Full suite, docs check, version bump, PR

- [ ] **Step 1:** `npx vitest run` Expected: PASS.
- [ ] **Step 2:** Confirm no new `scripts/` file or import edge (else run `update-architecture-docs`).
- [ ] **Step 3:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 4: PR.** Body says "Refs #1403" (no closing keyword) and states the player-client limitation. Needs a live check (a river drake and a skill check by a party member in reach; a giant mantis grabbing), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open.
```bash
git add module.json
git commit -m "chore: bump module version for #1403"
```
