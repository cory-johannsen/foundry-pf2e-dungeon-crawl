# Fated Duel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI-controlled mythic character with Fated Duel can declare a duel (spend a Mythic Point, pick an opponent within 30 ft); the opponent accepts or refuses through the Cover Fire decision plumbing; an accepted duel caps both duelists' distance at 30 ft, blocks all damage to or from anyone but each other, and runs a doom clock; a refusal refunds the point and triggers a mythic Demoralize.

**Architecture:** A pure module `scripts/fated-duel.mjs` (record shape, weekly gate, caps, damage rule, doom level) with a reviewed pin (slug plus description hash), a new reaction decision `fatedDuelAccept` through `resolveReactions` (as `askCoverFireDuck`), a duel record on the combat flag, two hook guards (`preUpdateToken` for movement, a `preUpdateActor`/`updateActor` pair for HP, modelled on `scripts/ostovite-chariot.mjs`), an AI target filter and an `updateWorldTime` doom clock.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-fated-duel-design.md`; builds on #1878 (`askCoverFireDuck`, `coverFireDuckOption`), `scripts/mythic-points.mjs`, `noteDamageSource`, the Ostovite HP detector and #1817 world-time records.

## Global Constraints

- Pinned feat (`descriptionHash` of the 8.7.2 text): Fated Duel **`14f255d7cc12af`** (level 18, `actions.value: 1`, trait `mythic`, `frequency: { max: 1, per: "P1W" }`). A changed text disables it. The cost is the item's `system.actions.value` (1).
- **Path:** the allowlist route cannot carry it: the archetype/mythic audit classifies it `mythicPointExcluded` (it spends a Mythic Point outside the closed phrases), `MYTHIC_FEAT_META` is empty and `FEAT_STATE_META` is only reached for audit-`parses` slugs; the feat-override table (`scripts/feat-action-overrides.mjs`) only holds `sequence` entries and its comment says "Fated Duel stays out (#2175)". So Fated Duel gets its own reviewed check (slug plus hash, in `scripts/fated-duel.mjs`) and its own vocabulary entry and executor, like Elemental Transformation's `elementalTransformationNow` but without the allowlist. Characters only (`actor.type === "character"`).
- Declaring: offered with a Mythic Point (`canSpendMythic(actor, 1)`), a target opponent within 30 ft (PF2e distance, `pf2eDistanceFeet`), no active duel for either creature, and no duel declared in the past week of world time (actor flag `pf2e-dungeon-crawl.fatedDuelLast` holding `game.time.worldTime`, 604800 s). The weekly record is spent when declared, even on a refusal (the spec). One vocabulary entry per eligible opponent.
- Acceptance: `askFatedDuelAccept(combat, duelist, opponent, { deps })` mirrors `askCoverFireDuck`: `resolveReactions(combat, { trigger: "fatedDuel", mover: duelist, subject: opponent, options: [fatedDuelOption(...)] }, async () => ({ performed: true }), { onDecision })`; a new row `FATED_DUEL_ACCEPT_DEF` (`id: "fated-duel-accept"`, `kind: "fatedDuelAccept"`, `free: true`, `decision: true`, `policy: () => false` so the model must choose it, as the duck) and a `promptEffectText` case; a timeout, no owner, a closed card or a service failure is a refusal. `"fatedDuel"` is added to the reaction trigger list in `scripts/npc-reactions.mjs`.
- Refusal: `gainMythic(actor, 1, { reason: "Fated Duel refused", useId })` returns the point, then an Intimidation Demoralize against the opponent at mythic proficiency (`applyMythicProficiency` around the module's Demoralize skill-check step, `feat-action-sequences.mjs`; Task 2 Step 1 names the exact entry point).
- Duel record on the combat flag `pf2e-dungeon-crawl.fatedDuels`: an Array `[{ id, aId, bId, aActorId, bActorId, startWorldTime, doomed: 0 }]` (combatant ids and actor ids, so a record survives a token swap). Ends when either duelist is defeated or dies, the doom clock kills one, the combat ends, or the GM deletes the record.
- Movement cap: `preUpdateToken` returns `false` (cancelling the update) and posts a chat note when the changes include `x` or `y` and the new position of that duelist would be more than 30 ft from the other duelist's token (PF2e distance on the post-move rectangle); forced movement and teleports go through the same update and are caught. A duelist that is already beyond 30 ft when the duel begins cannot happen (declaring needs 30 ft).
- Mutual immunity: one `preUpdateActor`/`updateActor` HP pair (stash the HP before, then on a decrease attribute the source and **revert** the HP and post a note when the rule is broken). The rule: damage to creature X from source S is allowed unless (X is a duelist and S is not the other duelist) or (S is a duelist and X is not the other duelist). **Attribution** uses, in order: `takeDamageSource(actorId).attackerCombatantId` (noted by the module's own damage funnel, `npc-own-event.mjs`), else the speaker of the most recent damage roll chat message that targets the actor within 10 s (the Ostovite detector's `messageTargets` approach). **Damage with no attributable source** (persistent damage, hazards, falling) is allowed and not reverted.
- AI target filter: a duelist's agent opponent list holds only the other duelist; the single seam is where the agent candidate builder gets its opponents (the worker names it from `buildAgentCandidates`' caller; Task 3 Step 1). A player's attempt is caught by the HP guard (the revert plus note).
- Doom clock: an `updateWorldTime` handler (GM client): for each duel, at `worldTime - startWorldTime >= 60` both duelists gain Doomed 1 (`doomed: 1`), then +1 for each further full 60 s, using the module's condition-increase helper; a duelist who dies ends the record.
- Left out: duels of more than two, a prompt for a player duelist to pick (they target), other Prophesied Monarch feats.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2175, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium checked in `~/pf2e-data` (feat above); the module's own sources show the live shapes. Task 1 Step 1 and Task 3 Step 1 are the worker's read-only live confirmations.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feat | `actionType.value: "action"`, `actions.value: 1`, `frequency { max: 1, per: "P1W" }`, `rules: []` | prepared `FeatPF2e`, `slug` `fated-duel`; `item.system.frequency.value` Number (not used as the gate) |
| mythic points | n/a | `actor.system.resources.mythicPoints { value, max }` Numbers via `mythicPoints(actor)`/`canSpendMythic` |
| world time | n/a | `game.time.worldTime` Number of seconds; `updateWorldTime(newTime, dt)` hook arguments |
| duel record | n/a | a plain Array of objects under `combat.getFlag("pf2e-dungeon-crawl", "fatedDuels")` (stored as JSON, an **Array**, not a Map) |
| token update | n/a | `preUpdateToken(tokenDoc, changes, options, userId)`; `changes.x`/`changes.y` Numbers (pixels) for a move or teleport; `return false` cancels |
| HP update | n/a | `preUpdateActor(actor, changes, options)` with `changes.system.attributes.hp.value` Number; `options` carried to `updateActor` (the stash pattern) |
| damage message | n/a | `message.flags.pf2e.context` with `type: "damage-roll"`, `target` token/actor reference, `message.speaker.actor`/`token` ids; `message.timestamp` Number ms |
| doomed | n/a | condition item `slug: "doomed"` with `system.value.value`; read with `conditionValue(actor, "doomed")` |

Type branches: accept vs refuse vs timeout; player vs AI opponent; PC duelist vs AI duelist; damage from the opponent vs a third party vs no attributable source; a move within 30 ft vs beyond vs a teleport; duel at 59 s, 60 s, 120 s. Each is in the tests.

## Review Focus

- A move, push or teleport that would leave a duelist more than 30 ft from the other is cancelled and noted (Task 3).
- Damage from a third party to a duelist, and from a duelist to a third party, is reverted; the opponent's damage is not (Task 3).
- Unattributable damage is never blocked (Task 3).
- A refusal or timeout refunds exactly one point and runs the Demoralize, and the weekly use is still spent (Task 2).
- Doomed 1 at 60 s and +1 each further 60 s; a death ends the record (Task 4).
- Deleting the record ends every guard (Task 4).

## Planner findings

- **`noteDamageSource` covers only the own-event path** (`npc-own-event.mjs` lines ~245 and ~265), not every damage path; a player's damage roll and a manual Apply never note a source. The spec's HP guard "using noted damage source" therefore cannot be the only attribution: the plan adds the Ostovite-style recent-damage-message attribution and reverts after the fact (a `preUpdateActor` cancel cannot know the source). Damage with neither is allowed; that gap is an owner-review point.
- **The allowlist route does not fit** (see Global Constraints), so the feat has its own reviewed check. The audit row stays `mythicPointExcluded` and needs no fixture change.
- **The AI filter cannot live in `combatantOpponents`**: that function also feeds reactions, awareness and movement; the filter goes at the candidate-builder seam only.
- **The duel record is an Array under a combat flag**, so it needs `setFlag` with a whole-array write (Foundry merges objects, not arrays) and a read-modify-write helper.

---

### Task 1: The pure module

**Files:**
- Create: `scripts/fated-duel.mjs`
- Test: `tests/fated-duel.test.mjs` (new)

**Interfaces:**
- Produces: `FATED_DUEL_SLUG = "fated-duel"`, `FATED_DUEL_HASH = "14f255d7cc12af"`, `DUEL_RANGE_FEET = 30`, `WEEK_SECONDS = 604800`, `DOOM_INTERVAL_SECONDS = 60`; `weeklyAvailable(actor, now) => boolean`; `makeDuel({ a, b, now }) => record`; `duelOf(duels, combatantId) => record | null`; `otherOf(duel, combatantId) => id | null`; `damageAllowed({ duels, victimId, sourceId }) => boolean` (the rule above, `sourceId` null allowed); `moveAllowed({ distanceFeetAfter }) => boolean`; `doomedLevel(elapsedSeconds) => number` (0 below 60, else `1 + floor((elapsed-60)/60)`); `fatedDuelOption({ duelist, opponent }) => reactionOption`; `FATED_DUEL_ACCEPT_DEF`.

- [x] **Step 1 (live gate, worker, read-only):** on the live world print a mythic character's Fated Duel item (`system.actions.value`, `system.frequency`), `actor.system.resources.mythicPoints`, and one recent damage `ChatMessage`'s `flags.pf2e.context` and `speaker`; record on the ticket.
- [x] **Step 2: Write the failing tests:** `weeklyAvailable` true with no flag, false at 604799 s, true at 604800 s; `damageAllowed` allows duelist A hitting duelist B, blocks a third party hitting A, blocks A hitting a third party, allows two non-duelists, allows a null source; `doomedLevel` 59 gives 0, 60 gives 1, 119 gives 1, 120 gives 2; `moveAllowed` at 30 ft true and 31 ft false; `makeDuel` and `duelOf`/`otherOf` over an Array record; the accept def is `decision: true`, `free: true` with a policy that never auto-accepts.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/fated-duel.test.mjs` FAIL.
- [x] **Step 4: Implement.** Pure, no Foundry globals.
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2175): fated duel rules`.

---

### Task 2: Declaring, accepting and refusing

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`computeFatedDuelEntries`, `askFatedDuelAccept`, `executeFatedDuelFeat`, the `executeFeatCandidate` branch, `promptEffectText` case, the duel record helpers `readDuels`/`writeDuels`), `scripts/agent-candidates.mjs` (`buildFeatVocabulary` kind `fatedDuel`, one per opponent), `scripts/npc-reactions.mjs` (`"fatedDuel"` in the trigger list)
- Test: `tests/dungeon-combat-fated-duel.test.mjs` (new)

**Interfaces:**
- Produces: `computeFatedDuelEntries(combat, combatant, turnState) => entry[]` (`{ kind: "fatedDuel", targetId, itemId, slug, name, cost, traits, effectSummary }` per opponent within 30 ft); `askFatedDuelAccept(combat, duelist, opponent, { deps }) => { accepted, source }` (never throws; every fallback refuses); `executeFatedDuelFeat(combat, combatant, candidate) => { performed, attacks: 0, text, tone }`.
- Consumes: Task 1; `spendMythic`, `gainMythic`, `resolveReactions`, `requestPlayerReactionDecision`.

- [x] **Step 1 (live gate, worker, read-only):** read `scripts/feat-action-sequences.mjs` and name the exact entry point that runs a skill-check step for `action: "demoralize"` and where a mythic proficiency swap (`applyMythicProficiency`) can wrap it; record the choice on the ticket (if no entry point can be wrapped, the refusal posts the Demoralize as a GM note instead and says so in the report).
- [x] **Step 2: Write the failing tests:** entries are offered with a point, an opponent within 30 ft and no weekly record; none without a point, beyond 30 ft, with an active duel, within a week, for an NPC, with a drifted description; the executor spends one point and writes the weekly flag before asking; an accepting AI opponent (model decision injected) writes one duel record with both ids and the start time; a player opponent's Decline, a timeout and no connected owner all refuse; a refusal calls `gainMythic` once, runs the Demoralize with mythic proficiency applied and restored, and leaves the weekly flag spent; a failing point spend performs nothing and writes no flag. Fixtures use the live shapes in the table (Array record, numeric world time) as well as the compendium shape.
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass,** plus `tests/cover-fire.test.mjs` and the reaction decision tests (name the real files). PASS.
- [x] **Step 6: Commit** `feat(#2175): declare and accept a fated duel`.

---

### Task 3: The guards

**Files:**
- Modify: `scripts/fated-duel.mjs` (pure `moveBreaksDuel`, `attributeDamage`), `scripts/dungeon-combat.mjs` (`handleDuelTokenUpdate`, `stashDuelHp`, `handleDuelHpChange`, the AI opponent filter at the candidate-builder seam), `scripts/module.mjs` (hook registrations beside the Ostovite pair at ~1200 and the `preUpdateToken` at ~1452)
- Test: `tests/dungeon-combat-fated-duel.test.mjs`

**Interfaces:**
- Produces: `handleDuelTokenUpdate(tokenDoc, changes) => false | undefined` (GM and non-GM clients both evaluate the same rule for the local update; the chat note is posted by the active GM only); `stashDuelHp(actor, changes, options)`; `handleDuelHpChange({ actor, changes, options, deps })` (active GM only; reverts the HP and posts a note); `filterDuelOpponents(combat, combatant, opponents) => opponents`.

- [ ] **Step 1 (live gate, worker, read-only):** with a scratch duel record on a scratch combat, confirm `preUpdateToken` fires with numeric `changes.x/y` for a `token.move` with `action: "displace"` and for a drag, and that returning `false` cancels it; record on the ticket. Name the candidate-builder opponent seam (the function that supplies `opponents` to `buildAgentCandidates`). (NOT performed by the worker: needs a write on the live world; the owner checks it live. The Task 3 candidate-builder opponent seam is `buildPendingAgentTurn`'s `combatantTargets` call.)
- [x] **Step 2: Write the failing tests:** a move ending 25 ft from the opponent is allowed, one ending 35 ft is cancelled with a note, a teleport to 100 ft away is cancelled, a non-duelist's move is untouched; damage from the opponent is kept, damage from a third party (noted source) is reverted to the stashed HP with a note, damage dealt by the duelist to a third party (attributed by the recent damage message's speaker) is reverted on the third party, damage with no attributable source is kept; an HP increase is never touched; `filterDuelOpponents` returns only the other duelist for a duelist and the full list for anyone else; a duel whose record was deleted stops guarding; non-GM clients do not post notes or revert.
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass,** plus `tests/ostovite-chariot*.test.mjs` (name the real files) to confirm the shared hooks still pass. PASS.
- [x] **Step 6: Commit** `feat(#2175): fated duel movement and damage guards`.

---

### Task 4: The doom clock, ending, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`runDuelClock(combat, worldTime)`, `endDuelsFor(combat, combatantId)` called from the defeat seam and combat end), `scripts/module.mjs` (the `updateWorldTime` hook), `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-fated-duel.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `runDuelClock(combat, worldTime) => Promise<void>` (active GM only; never throws): for each duel applies `doomedLevel` to both duelists (raising Doomed to that level, never lowering), ending the duel record when a duelist is defeated; `endDuelsFor(combat, combatantId)` removes the record.

- [x] **Step 1: Write the failing tests:** at 59 s nothing happens, at 60 s both gain Doomed 1, at 120 s Doomed 2, at 90 s still 1; a duelist already at a higher Doomed is not lowered; a defeated duelist ends the record; combat end clears every record; two clock ticks at the same time raise nothing twice; a non-GM client does nothing.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement,** then run `update-architecture-docs` (the new `scripts/fated-duel.mjs` imported by `dungeon-combat.mjs`) and commit the refreshed `docs/architecture.md`.
- [ ] **Step 4: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/fated-duel.test.mjs tests/dungeon-combat-fated-duel.test.mjs tests/cover-fire.test.mjs`; PASS; one full suite on the branch before the PR. (SKIPPED on purpose: versions are assigned at merge time by the assign-version job (#2386); the targeted tests were run instead, no full suite locally.)
- [ ] **Step 5: Commit** `feat(#2175): Fated Duel (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2175, stays open"); the ticket moves to `verification`. (Committed as separate commits without a version; no PR opened, per the dispatcher.)

---

## Gate

- **Architecture impact:** one new script, three hook registrations and an `updateWorldTime` handler; Task 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a mythic duelist declares against an AI opponent that accepts; moving either beyond 30 ft is cancelled; a third party's damage to a duelist is reverted; at 60 s both are Doomed 1; a refusal returns the point and Demoralizes; the GM ends the duel by deleting the record.
- **Owner-review points:** (1) the guards also hold against GM-run effects (the GM ends a duel by deleting the record); (2) damage with no attributable source (persistent, hazards, falling) is not blocked, because `noteDamageSource` covers only the module's own-event path; (3) the AI filter sits at the candidate-builder seam, not in `combatantOpponents`; (4) the feat has its own reviewed check because the allowlist and override tables cannot carry it.
