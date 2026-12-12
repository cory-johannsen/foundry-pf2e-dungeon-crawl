# Cover Fire Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI Gunslinger with Cover Fire can make a firearm or crossbow Strike after the target decides, before the roll, whether to duck, with the duck's AC bonus and ranged penalty or the Gunslinger's +1 to hit.

**Architecture:** The decision reuses the existing reaction decision plumbing (`resolveReactions` and `decideReaction`, #931 and #1386) with one synthetic, item-less reaction row: an NPC target is asked through the hybrid decision (agent service, 5 s), a player-character target through the Use/Decline card. Every fallback declines (`decision: true` row), so a timeout, no answer or a decline means no duck. A reviewed `GUNSLINGER_FEATS` entry offers the Strike; its executor asks, applies the matching temporary effects, rolls the Strike through `rollAndApplyStrikeAtVariant` and cleans up.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-cover-fire-design.md`

## Global Constraints

- The text (pf2e 8.7.2 `feats/class/gunslinger/level-1/cover-fire.json`): level 1, 1 action, frequency once per round, no rule elements, requires a loaded firearm or crossbow. Pins for `verifiedText` (after `renderPlain` and the table's `normalize`): "Make a firearm or crossbow Strike; the target must decide before you roll your attack whether it will duck out of the way.", "If the target ducks, it gains a +2 circumstance bonus to AC against your attack, or a +4 circumstance bonus to AC if it has cover.", "It also takes a -2 circumstance penalty to ranged attack rolls until the end of its next turn.", "If the target chooses not to duck, you gain a +1 circumstance bonus to your attack roll for that Strike."
- A timeout, a decline, a closed card, no connected owner or an agent-service failure means no duck. The Strike always happens (the target cannot cancel it).
- The decision is asked once per Cover Fire and recorded on the chat card for the GM.
- Foundry 14 only. Runtime change (`scripts/`, `data/`, `lang/` if the card text is localized): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- Nothing is left out. "Refs #1878, stays open"; no closing keyword even negated.

## Review Focus

- A player-character target with no connected owner, a closed card, a decline or a timeout: no duck, the Strike still happens with the Gunslinger's +1 (Task 2).
- An NPC target whose agent-service call fails or times out in 5 s: no duck, never the policy default (Task 1).
- Cover: a ducking target with cover gets +4 AC (not +2 + 2 stacked: circumstance bonuses do not stack), without cover +2 (Task 2).
- The duck's AC bonus and the Gunslinger's +1 exist for exactly one Strike and are gone afterwards even when the Strike throws (Task 2).
- The -2 ranged penalty is on the target only when it ducked, lasts through the end of its next turn, and does not touch its melee attacks (Task 2).
- Cover Fire is not offered twice in a round, without a loaded firearm or crossbow, or at a target out of range (Task 3).
- A changed text disables the entry (Task 3).

## Planner findings

- **The decision machinery already fits.** `resolveReactions(combat, event, execute, deps)` (`dungeon-combat.mjs:4595`) takes caller-built `options: [{ reactor, def, ctx }]`, so it does not need the def to be matched from an item: the reactor (the target) owns no "Duck" item. Task 1 defines `COVER_FIRE_DUCK_DEF` in a new `scripts/cover-fire.mjs` (`id: "cover-fire-duck"`, `label: "Duck"`, `kind: "coverFireDuck"`, `priority: 5`, `policy: () => false`, `free: true`, `decision: true`) and does **not** add it to `REACTION_DEFS`. `free: true` skips the one-reaction economy check (a duck is not a reaction) and `decision: true` makes an NPC target take the model branch even when it is the only option; `fallbackReaction` filters out `decision` rows (`npc-reactions.mjs:974`), so every NPC fallback declines. A player-character target (a reactor without the `agentControlled` flag) goes through `requestPlayerReactionDecision`, where `source: "timeout"` and any non-Use answer are a decline and no owner means `continue` (no prompt, no duck). The card text comes from `promptEffectText(option)` (`dungeon-combat.mjs:4731`), which gets one more branch for `coverFireDuck` ("+2 circumstance bonus to AC against this attack (+4 with cover); -2 to your ranged attack rolls until the end of your next turn").
- **The agent request.** `reactionDecisionRequester(combat, reactor, mover, trigger)` (`:4547`) builds the request with `decisionKind: "reaction"`; the trigger string is `"coverFire"` and the candidate summary comes from `ctx.summary` ("Duck: the Gunslinger's Cover Fire Strike at you: +2 AC (+4 with cover), -2 to your ranged attacks until the end of your next turn; declining gives it +1 to hit").
- **How the bonuses are applied.** The Gunslinger's +1 goes in as a roll modifier: `rollAndApplyStrikeAtVariant(..., extras)` already accepts `extras.modifiers` (`:21099`, "Twisting Tail's -2"), so a `new game.pf2e.Modifier({ slug: "cover-fire", label: "Cover Fire", modifier: 1, type: "circumstance" })` rides on that one roll with no cleanup. The target's AC bonus is a temporary effect created on the target and deleted in a `finally`, exactly as `withCoverBonus` does (`:14392`): `FlatModifier` selector `ac`, type `circumstance`, value 2 (4 when `coverBetween(coverInputFor(combat, attacker, target)).bonus > 0`); the +4 beats the standard cover effect that `withCoverBonus` adds inside the roll and the system keeps only the highest circumstance bonus.
- **The -2 penalty effect.** A timed effect on the target, `FlatModifier` selector `attack-roll` with predicate `["item:ranged"]` (the widened Feint plan, #1877, verifies `item:ranged` is a roll option; this plan reuses its gate result and does not pass until `item:ranged` is confirmed), type `circumstance`, value -2, duration 1 round `turn-end` with the target as the effect's origin so it ends at the end of the target's next turn: Task 2 builds it like `buildFeintOffGuardEffect` (`feint-off-guard-effect.mjs`), whose critical-failure effect has the same "until the end of the bearer's next turn" lifetime.
- **Once per round.** The feat's frequency is `{ max: 1, per: "round" }`: the candidate check reads the item's frequency (`system.frequency.value` > 0 when the module keeps it) and the creature's own turn memory (`getAgentTurnState`); Task 3's Step 1 confirms which of the two the existing frequency-limited feats use and follows it.
- **Candidates** follow Warning Shot (`dungeon-combat.mjs:10878`): `wieldedWeapons(actor)` x foes within the weapon's maximum range (`maxRangeFeet`), requiring `isRangedFirearm(weapon)` (group `firearm` or `crossbow`) and `ammoLoaded(weapon)`. Unlike Warning Shot the executor does not spend a round itself: the Strike spends it.
- **Audit.** The feat-audit fixture (`tests/fixtures/magus-gunslinger-feat-audit.json`) and the Gunslinger golden (`gunslingerAuditRows`) gain Cover Fire; the slice's `cover-fire` requirement row (`tests/fixtures/gunslinger-firearm-slice.json:1206`) is unchanged.

---

### Task 1: The duck decision

**Files:**
- Create: `scripts/cover-fire.mjs`
- Modify: `scripts/dungeon-combat.mjs` (`promptEffectText` ~4731; a new `askCoverFireDuck(combat, gunslinger, target)` next to `resolveReactions`)
- Test: `tests/cover-fire.test.mjs` (new), `tests/dungeon-combat-reaction-prompt.test.mjs` (the existing #1386 prompt test file; `grep -ln "requestPlayerReactionDecision" tests/`)

**Interfaces:**
- Produces: `COVER_FIRE_DUCK_DEF` (frozen; as above); `coverFireDuckOption({ gunslinger, target, hasCover })`: `{ reactor: target, def: COVER_FIRE_DUCK_DEF, ctx: { summary, hasCover } }`; `async function askCoverFireDuck(combat, gunslinger, target): Promise<{ ducked: boolean, source: string }>` in `dungeon-combat.mjs`, which calls `resolveReactions(combat, { trigger: "coverFire", mover: gunslinger, subject: target, options: [option] }, async () => ({ performed: true }))` and returns `ducked: true` only when it ran the option; `source` is the decision's `source` (`policy`/`model`/`player`/`timeout`/`declined`/`fallback`) or `"none"`, for the GM line.

- [ ] **Step 1: Write the failing tests.** `cover-fire.test.mjs`: `COVER_FIRE_DUCK_DEF.decision` and `free` are true and its policy is false; `decideReaction([option], { reactorId, requestDecision: () => null })` returns `choice: null` (a service that resolves nothing declines); the same with a `requestDecision` that throws and one that never settles with `timeoutMs: 5` (a timeout declines, never the policy); a `requestDecision` returning `candidateId` of the option returns the option; a `requestPlayerDecision` answering `{ source: "timeout" }`, `{ choiceId: "decline" }` and a throw all return `choice: null`, and `{ choiceId: <the option id> }` returns it. Prompt test: `promptEffectText` for the duck option names +2 (+4 with cover) AC and the -2 ranged penalty. `askCoverFireDuck` (with injected `requestDecisionFor` / `requestPlayerDecisionFor` / `ownersFor`): an NPC target answering Use gives `ducked: true`; no connected owner for a player-character target gives `ducked: false` with no prompt opened; a defeated target gives `ducked: false`.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/cover-fire.test.mjs tests/dungeon-combat-reaction-prompt.test.mjs` FAIL.
- [ ] **Step 3: Implement** the module, the `promptEffectText` branch and `askCoverFireDuck`, passing the injected deciders through to `resolveReactions`' `deps` for tests.
- [ ] **Step 4: Run to verify they pass, then the neighbours.** The same files plus the existing `resolveReactions`/`decideReaction` tests (`grep -ln "resolveReactions\|decideReaction" tests/`) PASS.
- [ ] **Step 5: Commit** `feat(#1878): the Cover Fire duck decision`.

---

### Task 2: The effects

**Files:**
- Modify: `scripts/cover-fire.mjs`
- Test: `tests/cover-fire.test.mjs`

**Interfaces:**
- Consumes: Task 1's module.
- Produces: `duckAcEffectSource({ bonus })`: an effect item source (`name: "Effect: Cover Fire (duck)"`, one `FlatModifier` on `ac`, circumstance, value `bonus`, duration `{ value: 0, unit: "rounds", expiry: "turn-end", sustained: false }`, flag `coverFire: true`) used only for the one Strike and always deleted afterwards; `duckAcBonus(hasCover)` = 4 or 2; `rangedPenaltyEffectSource({ targetActor })`: `FlatModifier` selector `attack-roll`, predicate `["item:ranged"]`, circumstance -2, duration `{ value: 1, unit: "rounds", expiry: "turn-end", sustained: false }` whose origin is the target; `gunslingerAttackBonus()`: the `{ slug: "cover-fire", label: "Cover Fire", modifier: 1, type: "circumstance" }` data for the attack roll.

- [ ] **Step 1 (gate): the penalty's lifetime and selector.** Confirm in the pf2e 8.7.2 source (read-only `gh api`) the selector for "ranged attack rolls" (`attack-roll` with `item:ranged`, as #1877's Task 1 gate confirms the option) and, with a test against the module's expiry sweep, that an effect created on the Gunslinger's turn with origin = the target, duration 1 round `turn-end`, is removed at the end of the target's next turn and not its current one. If `item:ranged` is unconfirmed (see #1877), Cover Fire still ships but without the penalty effect, and the plan's owner-review point records it.
- [ ] **Step 2: Write the failing tests.** Each builder returns the exact rules and durations above; `duckAcBonus(true)` is 4, `(false)` is 2; the penalty effect's predicate keeps a melee attack unaffected (evaluate it against `item:melee` and `item:ranged` option sets with the system's predicate helper or a plain evaluator in the test).
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/cover-fire.test.mjs` FAIL.
- [ ] **Step 4: Implement** the builders.
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#1878): Cover Fire effect sources`.

---

### Task 3: The entry, candidates, executor, audit and version bump

**Files:**
- Modify: `scripts/firearm-state.mjs` (`GUNSLINGER_FEATS`), `scripts/dungeon-combat.mjs` (`computeGunslingerVocabularyEntries` ~10800, `executeGunslingerFeat` ~28701), the generated feat audit fixtures, `module.json` (`version`, `download`)
- Test: `tests/gunslinger-feats.test.mjs`, `tests/gunslinger-feats-exec.test.mjs`, `tests/feat-audit-report.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: `GUNSLINGER_FEATS.get("cover-fire") = { kind: "coverFire", verifiedText: [<the four pins>], reviewer: "#1878 planner, read against pf2e 8.7.2 cover-fire" }`; vocabulary entries `make("coverFire", slug, weapon, strikerSlug, o, "<feat name> (1 action): <foe> decides whether to duck, then you shoot it with your <weapon>")`, one per (wielded loaded firearm or crossbow, foe within `maxRangeFeet`); the executor `kind === "coverFire"`: re-checks weapon, ammunition, range and line of sight, asks `askCoverFireDuck`, then: ducked: creates `duckAcEffectSource` on the target (bonus from `duckAcBonus(coverBetween(...).bonus > 0)`), runs `rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement)` and deletes the effect in a `finally`, then creates `rangedPenaltyEffectSource` on the target; not ducked: the same Strike with `extras: { modifiers: [<gunslinger +1>] }`; returns `{ performed: true, attacks: 1, strikeRecords, results, text }` with the decision's source in the text for the GM (for example "duck: model"/"no duck: timeout").

- [ ] **Step 1 (gate): the once-per-round check.** Find how the other frequency-limited Gunslinger or class feats in `computeGunslingerVocabularyEntries` and `featNow` limit a "once per round" feat (`system.frequency`, or a per-turn memory in `getAgentTurnState`); follow whichever exists and add the spent mark when the Strike resolves; the test in Step 2 proves it.
- [ ] **Step 2: Write the failing tests.** Table: the entry exists, its pins match the real item text, a drifted text disables it. Vocabulary: offered with a loaded firearm and a foe in range; not with an empty weapon, a melee weapon, no wielded weapon, a foe out of range or without line of sight, or a second time in a round. Execution (injecting the decision): ducking target without cover gets a +2 AC effect during the Strike and none after, with cover +4; its ranged penalty effect appears after the Strike and the Gunslinger gets no +1; a declining/timeout target gives the Gunslinger the +1 modifier, no AC effect and no penalty effect; the effect is deleted even when the Strike throws; `attacks` is 1 and the multiple attack penalty advances once; the Strike result is returned in both branches; the existing Warning Shot, Phalanx Breaker and Reloading Strike tests are unchanged.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/gunslinger-feats.test.mjs tests/gunslinger-feats-exec.test.mjs` FAIL.
- [ ] **Step 4: Implement** the entry, the vocabulary branch and the executor branch.
- [ ] **Step 5: Run to verify they pass.** The same files PASS.
- [ ] **Step 6: Regenerate the audit fixtures** with the command named in the header of `tests/feat-audit-report.test.mjs` (and the Gunslinger golden's, if separate); confirm the diff moves Cover Fire to modelled and touches no other row.
- [ ] **Step 7: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 8: Run the neighbours.** `npx vitest run tests/cover-fire.test.mjs tests/gunslinger-feats.test.mjs tests/gunslinger-feats-exec.test.mjs tests/feat-audit-report.test.mjs tests/feat-population-audit.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [ ] **Step 9: Commit** `feat(#1878): Cover Fire (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1878, stays open"); the ticket moves to `verification` for the live check.

---

## Gate

- **Architecture impact:** a new file `scripts/cover-fire.mjs` imported by `dungeon-combat.mjs`: run `update-architecture-docs` in the same PR so `docs/architecture.md` lists it.
- **Deployment impact:** `scripts/` and `data/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a live AI gunslinger uses Cover Fire on an NPC and on a player character, and one forced timeout shows no duck and the +1 to hit.
- **Owner review points:** (1) a timeout means no duck (the spec's choice; it favours the Gunslinger); (2) the Strike always happens; (3) the -2 ranged penalty depends on `item:ranged` being a roll option (see #1877 Task 1); if not, Cover Fire ships without it; (4) the duck decision is asked through the reaction plumbing but is not a reaction and spends none.
