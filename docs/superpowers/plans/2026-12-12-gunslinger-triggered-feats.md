# Gunslinger Triggered Feats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI Gunslinger can react with Hit the Dirt! (a Leap, +2 AC against a ranged Strike, landing Prone) and Deflecting Shot (+2 AC to an ally after the roll), and can use Nightwave Springing Reload (Leap and reload, in either order).

**Architecture:** A shared Leap planner and walker (Task 1) built on the Scuttle Away movement plumbing. Hit the Dirt! and Deflecting Shot are `REACTION_DEFS` rows on the existing AC-bonus reaction path; Deflecting Shot adds an ally collector beside the target's own. Nightwave Springing Reload is a `GUNSLINGER_FEATS` entry following Running Reload.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-gunslinger-triggered-feats-design.md`

## Global Constraints

- Texts (pf2e 8.7.2): Hit the Dirt! (level 1, reaction, trait `gunslinger`; Trigger "A creature you can see attempts a ranged Strike against you."; the feat carries a toggleable `RollOption` `hit-the-dirt` and a `FlatModifier` +2 circumstance on `ac` predicated `["hit-the-dirt", "item:ranged"]`); Deflecting Shot (level 10, reaction; Trigger "An ally within the first range increment of your firearm or crossbow is hit by an attack, and you can see the attacker."; Requirements "You're wielding a loaded firearm or crossbow."; no rule elements; the text says nothing about firing, so no ammunition is spent); Nightwave Springing Reload (level 6, action, 1 action, no rules).
- Reaction rows are pinned by the item's `descriptionHash` like the other character reaction rows; Nightwave's entry by `verifiedText`. A changed text disables only that entry.
- Foundry 14 only. Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- Left out, with owners: #2288 Redirecting Shot, Fake Out and Instant Return; #2289 Grit and Tenacity; #2290 Instant Backup. "Refs #1880, stays open"; no closing keyword even negated.

## Review Focus

- Hit the Dirt! is offered only on a ranged Strike (not a melee Strike, not a spell attack) that the reactor can see, only when the +2 turns the hit into a miss, and only when a legal Leap destination exists (Task 2).
- The Leap ends Prone whether the attack was turned into a miss or not, and the reactor's movement does not provoke its own reaction loop (Task 2).
- Deflecting Shot is not offered for a critical hit the +2 cannot change, nor for an ally beyond the reactor's first range increment, nor without a loaded weapon, nor when the reactor cannot see the attacker (Task 3).
- Deflecting Shot spends the reactor's reaction and no ammunition, and the ally's miss is recorded exactly as an AC-bonus reaction's is (Task 3).
- Nightwave Springing Reload reloads exactly one round and Leaps, in both orders, and is not offered without ammunition or a Leap destination (Task 4).
- Reaction and Gunslinger tests unrelated to these feats pass unchanged (every task).

## Planner findings

- **No `featItem` flag is needed.** The spec asks to reuse the per-row feat-item flag from #1872 (Sustaining Steel), but that flag exists only to let a *free* feat item be found (`isFreeActionItem` accepts only `action` items). Hit the Dirt! and Deflecting Shot are `reaction` feats, and `isReactionActionItem` (`npc-reactions.mjs:804`) already accepts `feat` items with `actionType` `reaction`, as for Nimble Dodge. Nightwave is a 1-action feat, handled by the Gunslinger table. So none of the three rows uses the flag and the plan does not depend on #1872.
- **Hit the Dirt! is an AC-bonus row with a movement rider.** The existing `acBonus` rows (`npc-reactions.mjs:205-330`) trigger on `targetedByAttack`, are decided retroactively by `acBonusTurnsHitToMiss(ctx, bonus)` and executed by `executeAcBonusReaction` (`dungeon-combat.mjs:5100`), which also records `reactionAttackMisses` so the paired damage roll is skipped. Hit the Dirt! is the same row (`kind: "acBonus"`, `acBonus: 2`, `triggers: ["targetedByAttack"]`) with `requiresPhysicalRanged: true` (the collector already filters on the attack message's `ranged` roll option, `:5064` and `attackReactionContext`, `:5096`) and a new `leapProne: true` flag; the policy additionally requires a legal Leap destination. The row's native feat rule element (the toggleable `hit-the-dirt` option) is not used by the module's retroactive path and is left alone.
- **A ranged spell attack also has the `ranged` option.** The collector cannot tell a ranged Strike from a ranged spell attack by that option alone; the attack message's `context.type` (`attack-roll`) and `context.item`/`domains` carry the Strike. Task 2 Step 1 reads the real message shape and adds `isStrike` to the context only if the existing context cannot already distinguish them; if it cannot, Hit the Dirt! is offered for any ranged attack roll and the owner-review point says so.
- **The Leap is new.** `grep` finds no generic Leap helper in the module (only `planarLeap`, Material Leap, which is a different ability). PF2e Leap (actions pack `basic/leap.json`) moves up to 10 ft horizontally, 15 ft with Speed 30 ft or more, and a short vertical hop; Task 1 opens with a gate that reads the 8.7.2 text and implements exactly those numbers (the spec's owner-review point is the distance). The planner and walker copy the Scuttle Away structure (`planScuttleMove`, `walkScuttleMove`, `executeScuttleAway`, `dungeon-combat.mjs:13027`+): enumerate cells reachable within the Leap distance with the same wall-, occupancy- and terrain-aware helpers, score them, walk the token with the module's teleport-style move (the #87/#141 lesson: a plain `token.update` is wall-collision constrained), and never leave the token off its grid.
- **Deflecting Shot needs an ally collector.** `collectDefensiveReactionOptions` (`:5053`) only collects for the attack's target. Task 3 adds `collectAllyAcBonusOptions(combat, attacker, target, ctxBase)` modelled on `collectChampionOptions` (`:5855`): candidates are `combatantAllies(combat, target)`, each an agent-controlled character (or, with `allowPlayers`, a player's party actor through the #1386 prompt), not downed, reaction unused, able to see the attacker (`canTargetState(stateFor(matrix, attacker.id, reactor.id))`), wielding a loaded firearm or crossbow (`wieldedWeapons`, `isRangedFirearm`, `ammoLoaded`), with the ally within `rangeIncrementFeet` of that weapon. The row is `{ id: "deflecting-shot", match: /^Deflecting Shot\b/i, triggers: ["allyTargetedByAttack"], kind: "allyAcBonus", acBonus: 2, priority: 8, policy: (ctx) => acBonusTurnsHitToMiss(ctx, 2) }`. It is invoked at the same three seams the target's own AC-bonus reactions use: `applyTargetedByAttackReactions` (`:5142`, AI attackers), `reaction-intercept.mjs:189` and `:262` and `check-roll-install.mjs:124` (player attackers). `executeAcBonusReaction` already takes the reactor from the chosen option, so the ally case reuses it, and the chat line names both creatures.
- **Nightwave.** `GUNSLINGER_FEATS` entry `nightwave-springing-reload` (kind `nightwaveSpringingReload`) with two candidates per (weapon, foe) as the spec says: Leap then reload, and reload then Leap (the order is part of the candidate id). The reload is `reloadOneInteract` (`:28735` Running Reload's helper) and the Leap is Task 1's walker, toward the foe by default (Running Reload's own purpose) when the foe is not in melee reach. The 2-action High/Long Jump variant is out of scope.

---

### Task 1: The Leap planner and walker

**Files:**
- Create: `scripts/leap-move.mjs` (pure planner helpers)
- Modify: `scripts/dungeon-combat.mjs` (the walker next to `walkScuttleMove`)
- Test: `tests/leap-move.test.mjs` (new), the Scuttle Away tests as the movement harness (`grep -ln "planScuttleMove\|walkScuttleMove" tests/`)

**Interfaces:**
- Produces: `leapReachFeet(speedFeet): number` (10, or 15 when `speedFeet >= 30`; 0 when the Speed is below 15, so no Leap); `planLeapMove(combat, combatant, { awayFrom = null, toward = null, maxFeet }): { cell } | null` in `dungeon-combat.mjs`: the best legal cell within `maxFeet` of the token, farthest from `awayFrom` or nearest to `toward`, never occupied, never through a wall; `walkLeapMove(combat, combatant, plan): Promise<boolean>` moves the token to the cell and reports whether it arrived.

- [ ] **Step 1 (gate): the Leap rule.** Print `actions/basic/leap.json` from the 8.7.2 pack, confirm the 10 ft / 15 ft thresholds and the vertical limit, and record them in the test header; confirm `planScuttleMove` and `walkScuttleMove` can be called with a distance and reused, or copy only their cell enumeration.
- [ ] **Step 2: Write the failing tests.** `leapReachFeet(10)` is 0, `(15)` and `(25)` are 10, `(30)` and `(60)` are 15. The planner: picks the cell farthest from `awayFrom`, nearest to `toward`, never an occupied cell, never across a wall, never beyond `maxFeet`; returns null with no legal cell. The walker: moves with the teleport-style move and returns true on arrival; a blocked move returns false and leaves the token on its cell.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/leap-move.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass, then the neighbours** (the Scuttle Away tests). PASS.
- [ ] **Step 6: Commit** `feat(#1880): Leap planner and walker`.

---

### Task 2: Hit the Dirt!

**Files:**
- Modify: `scripts/npc-reactions.mjs` (a row), `scripts/dungeon-combat.mjs` (`collectDefensiveReactionOptions` ~5053, `executeAcBonusReaction` ~5100), `data/` (the reaction description-hash pin table the character rows use; `grep -n "descriptionHash" scripts/npc-reactions.mjs` to find it)
- Test: `tests/npc-reactions.test.mjs` (the registry tests), `tests/dungeon-combat-ac-bonus-reaction.test.mjs` (the existing AC-bonus execution tests; `grep -ln "executeAcBonusReaction" tests/`)

**Interfaces:**
- Consumes: Task 1.
- Produces: the row `{ id: "hit-the-dirt", label: "Hit the Dirt!", match: /^Hit the Dirt!/i, triggers: ["targetedByAttack"], kind: "acBonus", acBonus: 2, requiresPhysicalRanged: true, leapProne: true, priority: 8, policy: (ctx) => ctx.leapCell != null && acBonusTurnsHitToMiss(ctx, 2) }`; `collectDefensiveReactionOptions` fills `ctx.leapCell` (from `planLeapMove(..., { awayFrom: attacker, maxFeet: leapReachFeet(speed) })`) for rows with `leapProne`; `executeAcBonusReaction` for a `leapProne` row walks the Leap and then `reactor.actor.increaseCondition("prone")` (skipped when already Prone), after the usual reaction bookkeeping, and the chat line says it Leapt and fell Prone; when the walk fails the reaction still counts and the reactor is Prone where it stands (the text: "Regardless ... you land Prone").

- [ ] **Step 1 (gate): ranged Strike versus ranged spell.** Read a real attack message's `flags.pf2e.context` (from an existing test fixture or the system source `gh api repos/foundryvtt/pf2e/contents/src/module/system/check/...`, read-only) and decide whether `context.type`, `context.item` or `context.domains` distinguish a Strike from a spell attack. If they do, add `isStrike` to `attackReactionContext` and make the row require it; if not, the row stays on `requiresPhysicalRanged` and the owner-review point records that a ranged spell attack also qualifies.
- [ ] **Step 2: Write the failing tests.** Registry: the row matches the feat name and no other row newly matches. Collector: a ranged Strike against a Gunslinger with a legal Leap cell and a visible attacker gives the option with `leapCell`; a melee Strike, a reactor that cannot see the attacker, a used reaction, and a map with no legal cell give none. Policy: offered only when the +2 turns the hit into a miss (a hit that +2 cannot change, a critical hit by more than 2 and a miss give no option). Execution: the attack becomes a miss (the existing `reactionAttackMisses` record), the token ends on the Leap cell and Prone, the reaction is spent once; a failed walk still ends Prone; an already Prone reactor is not raised again; Nimble Dodge, Ghost Dodge and Swat Projectile are unchanged.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-reactions.test.mjs tests/dungeon-combat-ac-bonus-reaction.test.mjs` FAIL.
- [ ] **Step 4: Implement** the row, the collector field and the executor step.
- [ ] **Step 5: Run to verify they pass, then the neighbours** (`tests/reaction-intercept*.test.mjs`, the #1031 character reaction tests: `grep -ln "buildCharacterDerivedReactionDefs" tests/`). PASS.
- [ ] **Step 6: Commit** `feat(#1880): Hit the Dirt!`.

---

### Task 3: Deflecting Shot

**Files:**
- Modify: `scripts/npc-reactions.mjs` (a row), `scripts/dungeon-combat.mjs` (new `collectAllyAcBonusOptions`; `applyTargetedByAttackReactions` ~5142; `executeAcBonusReaction` chat line), `scripts/reaction-intercept.mjs` (~189, ~262), `scripts/check-roll-install.mjs` (~124)
- Test: `tests/npc-reactions.test.mjs`, `tests/dungeon-combat-ac-bonus-reaction.test.mjs`, `tests/reaction-intercept.test.mjs` (`ls tests | grep reaction-intercept`)

**Interfaces:**
- Consumes: the Task 2 row pattern.
- Produces: the row in Planner findings (`kind: "allyAcBonus"`, trigger `allyTargetedByAttack`); `collectAllyAcBonusOptions(combat, attacker, target, ctxBase): [{ reactor, def, ctx }]` with the gates in Planner findings, `ctx` carrying the roll numbers like `collectDefensiveReactionOptions`; the three attack seams call it and run the combined list through the existing decision (`resolveReactions` for AI attackers; the intercept's `decideAcBonus` accepts `allyAcBonus` rows alongside `acBonus`); `executeAcBonusReaction` names both the reactor and the ally in its chat line when they differ.

- [ ] **Step 1 (gate): the player-attack seams.** Read `reaction-intercept.mjs:180-290` and `check-roll-install.mjs:110-135` and confirm where the decision for a player's attack roll is made and what `event` and `options` it receives, then add the ally options to exactly that list; the retroactive AI path (`applyTargetedByAttackReactions`) is the other seam. Record both in the test header.
- [ ] **Step 2: Write the failing tests.** Registry: the row matches and no other row newly matches. Collector: an ally within the reactor's first range increment, a visible attacker, a loaded wielded firearm give the option; an ally beyond the increment, an unloaded or unwielded weapon, an attacker the reactor cannot see, a used reaction, the reactor being the target itself, and a melee-only party give none. Policy: offered only when +2 turns a hit into a miss. Execution: the ally's hit becomes a miss, the reactor's (not the ally's) reaction is spent, no ammunition changes, the paired damage roll is skipped; a player-controlled reactor goes through the Use/Decline card (#1386) and a decline leaves the hit standing.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run` those files FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass, then the neighbours.** PASS, with the target-side AC-bonus tests unchanged.
- [ ] **Step 6: Commit** `feat(#1880): Deflecting Shot`.

---

### Task 4: Nightwave Springing Reload, the audit and the version bump

**Files:**
- Modify: `scripts/firearm-state.mjs` (`GUNSLINGER_FEATS`), `scripts/dungeon-combat.mjs` (`computeGunslingerVocabularyEntries` ~10855, `executeGunslingerFeat` ~28735), the generated feat audit fixtures, `module.json` (`version`, `download`)
- Test: `tests/gunslinger-feats.test.mjs`, `tests/gunslinger-feats-exec.test.mjs`, `tests/feat-audit-report.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: `GUNSLINGER_FEATS.get("nightwave-springing-reload") = { kind: "nightwaveSpringingReload", verifiedText: ["You Leap and then Interact to reload, or Interact to reload and then Leap."], reviewer }`; vocabulary entries `make("nightwaveSpringingReload", ...)` for each (unloaded one-handed-reloadable weapon, foe) with the order in the entry's slug suffix (`:leap-first` and `:reload-first`), offered only when `reloadsWithOneInteract(actor, weapon)` and a Leap cell toward the foe exists (a foe already in melee reach is not offered, as for Running Reload); the executor does the Leap and the reload in the chosen order, a failed Leap before the reload still allows the reload and a failed reload does not undo the Leap, and returns `{ performed: true, attacks: 0, results: [], text, tone }`.

- [ ] **Step 1: Write the failing tests.** Table: the entry exists, its pin matches the real item text, a drifted text disables it. Vocabulary: both orders offered for an unloaded reloadable weapon with ammunition and a foe out of reach with a Leap cell; not without ammunition, with a loaded weapon, with a foe in melee reach or with no Leap cell. Execution: each order reloads one round and moves the token; a disrupted move in the first position still reloads when the order was Leap then reload only if the move reported success (mirror Running Reload's disrupted rule); Running Reload's tests are unchanged.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/gunslinger-feats.test.mjs tests/gunslinger-feats-exec.test.mjs` FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Regenerate the audit fixtures** with the command named in the header of `tests/feat-audit-report.test.mjs` (and the Gunslinger golden's, if separate); confirm the diff moves the three feats to modelled, touches no other row and annotates the five left-out feats (Redirecting Shot, Fake Out, Instant Return, Grit and Tenacity, Instant Backup) with #2288, #2289 and #2290.
- [ ] **Step 6: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 7: Run the neighbours.** `npx vitest run tests/leap-move.test.mjs tests/npc-reactions.test.mjs tests/dungeon-combat-ac-bonus-reaction.test.mjs tests/gunslinger-feats.test.mjs tests/gunslinger-feats-exec.test.mjs tests/feat-audit-report.test.mjs tests/feat-population-audit.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [ ] **Step 8: Commit** `feat(#1880): Nightwave Springing Reload and the audit (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1880, stays open"); the ticket moves to `verification` for the live check.

---

## Gate

- **Architecture impact:** a new file `scripts/leap-move.mjs` imported by `dungeon-combat.mjs`: run `update-architecture-docs` in the same PR so `docs/architecture.md` lists it.
- **Deployment impact:** `scripts/` and `data/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a live AI gunslinger reacts with Hit the Dirt! to a ranged Strike (Leaps, the hit becomes a miss, lands Prone) and with Deflecting Shot for an ally, and uses Nightwave Springing Reload in both orders.
- **Owner review points:** (1) the Leap distance is PF2e's own (10 ft, 15 ft at Speed 30+); (2) Deflecting Shot spends no ammunition because the text does not say it fires; (3) a ranged spell attack may qualify for Hit the Dirt! if the attack context cannot tell a Strike from a spell (Task 2, Step 1); (4) the spec's per-row feat-item flag is not needed: these are `reaction` feats; (5) Nightwave's 2-action High/Long Jump variant is out of scope.
