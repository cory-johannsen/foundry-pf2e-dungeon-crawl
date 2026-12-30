# Swallow Damage and Resistance-Bypass Damage Reactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Depends on:** #4236's code, fully merged (`scripts/damage-reactions.mjs` and `offerEnemyDamageReactions` are on `main` since PR #4253; its Tasks 3-4 wire the other sites and remove the `pending-wire-4236` markers). This plan finishes the two sites #4236 deliberately left plain and must start from a `main` where #4236's last task has merged, because #4236 Task 3 or 4 may already have changed `rollAndApplyDamage`'s signature (Task 1 Step 1 checks). The ticket carries `blocked` until then.

**Goal:** Swallow damage (first swallow and each turn end) and a grab's damage through the resistance bypass (Crush Chitin) offer the damaged creature's damage reactions, as the other enemy ability damage does after #4236.

**Architecture:** `rollSwallowDamage` (`scripts/combat-npc-abilities.mjs`) and the shared `rollAndApplyDamage` (`scripts/combat-strike-executors.mjs`) take `{ combat, attacker }` and call `offerEnemyDamageReactions`. `offerEnemyDamageReactions` gains an optional `iwrAdjustments` argument that rides through the reaction path (Task 1 decides the exact mechanism from a read of the two damage funnels).

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-swallow-and-bypass-damage-reactions-design.md` (#4263, PR #4265).

## Global Constraints

- RAW: nothing excludes reactions for swallow damage or Crush Chitin (read in the spec): both are wired. Persistent ticks, traps, hazards and environmental damage stay excluded as in #4236.
- Swallow: both callers pass the swallower and combat: `combat-self-and-casts.mjs` ~997 (first swallow: the casting combatant) and ~924 (`swallowTurnEnd`: the combatant named by `swallowRecordOf(...).swallowerId`). A missing swallower or combat falls back to today's plain damage (the helper already does this); damage is never lost. Reactor reach is measured to the swallowed creature's token as it stands.
- Bypass: with the #963 `applyDamage` wrapper installed, the helper applies Crush Chitin's `resistanceReduction` (the one-shot `pf2edcIwr` key in the `applyDamage` args, #3329) and the reactor's ally resistance in the SAME `actor.applyDamage` call, so both count: the ally resistance is a temporary effect item with a Resistance rule element (`applyDamageWithAllyResistanceInner`, `combat-leaves.mjs` ~1406) present on the actor for the one call, and the key is read by the wrapper inside its own window. With the wrapper DOWN (an unverified PF2e version or an install throw; unreachable on 8.7.2) the bypass uses the held IWR window, and creating the reactor's effect re-prepares the actor's IWR arrays, wiping the view and corrupting the restore (#4294 decision, owner-approved 2026-12-29). So with the wrapper down the bypass grab stays bypass-only: the helper calls `applyDamageWithResistanceBypass` and offers NO reactions, and reports the skip through an optional `onReactionsSkipped(reason)` callback that #4294 uses for its once-per-session warning and AI-action-record note. No safe wrapper-down path is built. Task 1 confirms the wrapper-up merge by reading, and the ticket records the result.
- If Task 1 finds they cannot be combined in one call, the bypass branch stays plain: its marker becomes `// dmg-reaction: wired not offered: bypass cannot merge (#4263)`, the guard's accepted "wired" reasons gain the prefix `not offered: bypass cannot merge`, and the limit is written on #4263; nothing ships on a guess.
- The #4236 scan guard (`tests/damage-reaction-sites-guard.test.mjs`) stays green; it requires wired sites to call `offerEnemyDamageReactions(`. Per-site real-driver tests replace source pins at these two sites. `scripts/dungeon-combat.mjs` is not edited (#2388). Foundry 14 only; agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Swallow record | `swallowRecordOf(combat, swallowedId) -> { swallowerId, damage, rupture, size, targetSize, escapeDc, restoreElevation, effectIds, appliedConditions }` (flags on the combat) | `combat-self-and-casts.mjs` ~980 |
| Swallow callers | first swallow `rollSwallowDamage(target, params.damage, flavor)` ~997 with `combatant` the swallower; turn end ~924 with `swallower` found from `combat.combatants` by `record.swallowerId` | same file |
| Bypass adjustment | `[{ source, stackKey, kind: "resistanceReduction", amount, types: ["physical", <type>], appliesTo: "creatures" }]` | `combat-npc-abilities.mjs` ~958 |
| Wrapper state | `isDamageWrapperInstalled()`, `IWR_ARGS_KEY` (`pf2edcIwr`), `iwrKeysSeen()` | `damage-wrapper-state.mjs` |
| Protection | `{ resistance, negate, after, reduction? }` from `resolveAllyProtection` | `combat-ability-reactions.mjs` |

Fixtures use these shapes: an unlinked NPC target actor with `createEmbeddedDocuments`, a `DamageRoll`-like roll, the adjustment array above.

## Review Focus

- No combat or attacker: plain damage exactly as today, and the damage is never lost (Task 2).
- The bypass reduction and an ally's resistance both apply in one `applyDamage` call with the wrapper up; with the wrapper down the grab is bypass-only, offers no reaction and reports the skip (Task 3).
- A failing reaction step still applies the damage, once (Task 2, 3).
- The `keyReceived` warning (#3546) still fires when the wrapper did not receive the key (Task 3).
- A negated hit (Glimpse's Repent) applies no damage on either site (Task 2, 3).

## File Structure

- Modify `scripts/combat-npc-abilities.mjs` (`rollSwallowDamage`, the bypass branch ~962), `scripts/combat-strike-executors.mjs` (`rollAndApplyDamage`), `scripts/combat-self-and-casts.mjs` (two callers), `scripts/damage-reactions.mjs` and `scripts/iwr-bypass-damage.mjs` (bypass merge), `tests/damage-reaction-sites-guard.test.mjs` only if the limit fallback applies.
- Tests: `tests/swallow-damage-reactions.test.mjs`, `tests/bypass-damage-reactions.test.mjs`.

### Task 1: Read the funnels and decide the bypass mechanism

- [ ] **Step 1: Read, then record on #4263.** (a) `rollAndApplyDamage` and its callers on current `main`: has #4236 already given it `{ combat, attacker }`? (the foe-area-damage site at `combat-npc-abilities.mjs` ~260 is a wired family there). Reuse that signature; do not add a second. (b) `applyDamageWithAllyResistanceInner` (`combat-leaves.mjs` ~1406) calls `actor.applyDamage(args)` with the effect present; confirm args pass through untouched, so a `pf2edcIwr` key in `args` reaches the #963 wrapper in that same call; and confirm `applyDamageWithProtection` (`combat-leaves-3.mjs` ~992) does not rebuild `args`. (c) Confirm from `reaction-intercept.mjs` (`installApplyDamageWrapper`, `isDamageWrapperInstalled`) that the wrapper is down only on an unverified PF2e version or an install throw, so the wrapper-down branch is bypass-only by decision (#4294), not a merge to build. Write the verdict (merge works, with these two paths, or cannot) as a comment on #4263.
- [ ] **Step 2:** If the verdict is "cannot", skip Task 3's merge, keep the bypass branch plain with the limit note, and say so in the PR.

### Task 2: Swallow damage

**Files:**
- Modify: `scripts/combat-strike-executors.mjs`, `scripts/combat-npc-abilities.mjs`, `scripts/combat-self-and-casts.mjs`
- Test: `tests/swallow-damage-reactions.test.mjs`

**Interfaces:**
- Produces: `rollSwallowDamage(target, damage, flavor, { combat, attacker } = {}): Promise<number>`; `rollAndApplyDamage(target, formula, flavor, { combat, attacker } = {})` calls `offerEnemyDamageReactions(combat, attacker, target, { damage: roll, token: target.token })` (the helper itself falls back to plain damage when `combat` or `attacker` is missing); the defeat check and returned total are unchanged.

- [ ] **Step 1: Write the failing tests** driving the REAL executors with a fake combat (`swallowTurnEnd` and the first-swallow path, `combat-self-and-casts` harness as the existing swallow tests use): the reactor is offered on first swallow and on the turn-end damage; the damage args reaching `applyDamage` are exactly `{ damage: <roll>, token }` when no reaction applies; no combat or no swallower gives plain damage; a negated hit applies none; a failing reaction step still applies the damage once; the foe-area-damage caller of `rollAndApplyDamage` is unchanged.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/swallow-damage-reactions.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the signature changes and pass `{ combat, attacker: <swallower combatant> }` from both callers; set the marker on the `rollAndApplyDamage` call to `wired` with a real reason (keep it consistent with what #4236 did if it already wired this function).
- [ ] **Step 4: Run** the new test, the existing swallow tests (`grep -ln "swallow" tests/*.test.mjs`), `tests/damage-reaction-sites-guard.test.mjs`, `tests/damage-reactions*.test.mjs`, `tests/combat-strike-executors-moved.test.mjs`, the source-pin tests of the three edited files (`grep -ln "readFileSync" tests/*.test.mjs` naming them) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4263): swallow damage offers enemy damage reactions`.

### Task 3: The resistance-bypass grab

**Files:**
- Modify: `scripts/damage-reactions.mjs`, `scripts/iwr-bypass-damage.mjs`, `scripts/combat-npc-abilities.mjs`, `scripts/module.mjs` only if the injected core needs a new collaborator
- Test: `tests/bypass-damage-reactions.test.mjs`

**Interfaces:**
- Produces: `offerEnemyDamageReactions(combat, attacker, target, args, deps = core, { iwrAdjustments, onReactionsSkipped } = {})`. With `iwrAdjustments`: wrapper up (`isDamageWrapperInstalled()`): `args` becomes `{ ...args, [IWR_ARGS_KEY]: iwrAdjustments }` before `applyDamageWithProtection`, and the #3546 `keysSeen` before/after warning is kept; wrapper down: NO reaction is offered, the call is exactly `applyDamageWithResistanceBypass(target.actor, args, iwrAdjustments)` (today's behaviour) and `onReactionsSkipped("the applyDamage wrapper is not installed")` is called once per call (the callback is optional and never lets a throw escape). The wrapper-state collaborator comes in through the core (the leaf still imports nothing). The plain fallback on any other failure re-applies the bypass the way `applyDamageWithResistanceBypass` does (one plain damage call, with the bypass).

- [ ] **Step 1: Write the failing tests:** with the wrapper up, the one `applyDamage` call carries `pf2edcIwr` equal to the adjustments AND an ally resistance effect was created on the actor before it and removed after; with the wrapper down no ally resistance effect is created, no reaction is offered, the call is today's `applyDamageWithResistanceBypass` call (same args) and `onReactionsSkipped` is called once with the reason; a reactor's `after` step runs once; the `keysSeen` warning fires when the key was not received; a throwing reaction step falls back to one plain call that still carries the bypass; with no combat or attacker the grab damage is exactly today's `applyDamageWithResistanceBypass` call (same args, same key); Crush Chitin's branch in `applyNpcGrabSave` calls the helper and the other branch is unchanged.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/bypass-damage-reactions.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per the Interfaces, and replace the bypass branch's `applyDamageWithResistanceBypass(victim.actor, args, adjustments)` with `offerEnemyDamageReactions(combat, combatant, victim, args, undefined, { iwrAdjustments: adjustments })`; keep `applyDamageWithResistanceBypass` exported and unchanged for its other callers (`grep -n "applyDamageWithResistanceBypass" scripts/*.mjs`). Update the guard markers. If Task 1 said "cannot", do only the limit note and its marker and skip the rest.
- [ ] **Step 4: Docs.** If an import edge changed, run `update-architecture-docs`; the leaf must still import nothing. Otherwise record "no import change" in the PR.
- [ ] **Step 5: Run** the new test, `tests/bypass-damage*.test.mjs` / `tests/iwr-bypass*.test.mjs` (`grep -ln "iwr-bypass-damage" tests/*.test.mjs`), `tests/damage-reactions*.test.mjs`, the guard, `tests/module-load-safety.test.mjs`, `tests/combat-module-cycles.test.mjs`, the source-pin tests of the edited files and the scan guards, same `flock` command. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4263): the resistance-bypass grab offers enemy damage reactions`.

## Gate

- All the test files above pass; the #4236 guard, source-pin tests, cycle test, module-load test and scan guards pass.
- **Architecture impact:** none expected (`damage-reactions.mjs` stays an import-free leaf); Task 3 Step 4 confirms or runs `update-architecture-docs`.
- **Deployment impact:** `scripts/` changes, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4263, stays open").
- **Live check (ops-verifier, scratch scope, owner confirmation):** swallow damage with an NPC champion reactor in a scratch combat (first swallow and a turn-end tick), and a Crush Chitin grab against a reactor-protected ally; Iron Command or the protector is offered, damage is reduced by both the bypass-adjusted resistance and the ally's, and the `after` step runs once.

## Self-review

- **Spec coverage:** swallow wired from both callers with fallback (Task 2); bypass merged into the helper or kept plain with the limit recorded (Tasks 1, 3); per-site real-driver tests replace source pins (Tasks 2, 3); persistent, hazard and environmental stay excluded (Constraints); live check (Gate).
- **Decisions beyond the spec:** the wrapper-up merge is the key in the args (chosen from the facts read); the wrapper-down case is bypass-only per #4294 (the held-window merge corrupts the restore); the helper takes an options object so existing calls are unchanged; the `onReactionsSkipped` callback is the seam #4294 fills.
- **Type consistency:** `rollSwallowDamage`, `rollAndApplyDamage`, `offerEnemyDamageReactions(..., { iwrAdjustments })`, `IWR_ARGS_KEY` named the same throughout.
- **Proportion:** three tasks (a read, swallow, bypass).
