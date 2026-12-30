# Scratch player character: play its turn and answer its reactions — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a held `zz` scratch scene the ops-verifier can run a scratch player-owned character's turn (`runCandidate`) and answer its reaction prompts (`answerReaction`), so the five #2863 live steps that need a player-owned actor can run.

**Architecture:** One pure guard `isScratchPlayerActor` (in `scratch-hazard-turn.mjs`) is the only way past today's refusals. `runCandidate` skips its character and player-owned refusals only when the guard passes. Reactions: `playerReactionOwners` gets an optional `scratchPlayerIds`, filled through a resolver seam in `player-reactions.mjs` that `module.mjs` registers (no import from the combat leaves to the scratch modules, which would be a cycle); `answerReaction` answers the open prompt through the existing registry as the GM.

**Tech Stack:** Foundry VTT 14, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-scratch-player-character-turn-design.md` (issue #4380; refs #4380, #2863, #4306, #4316, stays open as the tracker).

## Global Constraints

- Every refusal for a real character, a Party member, a non-`zz` scene or a non-held scene stays (spec anti-goal). Refusal messages of `runCandidate` are unchanged.
- GM only, held `zz` combat, the current combatant, one call in flight, no model call, no new socket, no new setting.
- `scratchPlayerIds` is the only production-code change and is inert outside a held `zz` scene; `playerReactionOwners` called with no option behaves exactly as today.
- New hook lines in `module.mjs` obey the module-load test: no `game` or socket reads at load; registration through `safeRegister` inside `Hooks.once("ready")`.
- `scripts/dungeon-combat.mjs` is not touched. Agents never bump `module.json`.
- Deployment impact: none (module code only). Architecture impact: no new file; prose of `docs/architecture.md` only (Task 3, last step).

## Facts established while planning (the spec's "confirm first")

The spec asked whether Redirecting Shot, the surgical wound follow-up and the Gunslinger feats all reach `requestPlayerReactionDecision`. Read at `origin/main`:

- **Redirecting Shot**: yes. `applyAllyAssistReactions` (`gunslinger-ally-reactions.mjs:434`) → `resolveReactions` (`combat-leaves-3.mjs:579`) → `requestPlayerReactionDecision`. It only collects when the attacker is AI-controlled (`collectRedirectingShotOptions`: `isAiSource(attacker)`), the reactor is an ally.
- **Surgical wound follow-up**: no prompt at all. `handleDamageRollForWound` (`combat-leaves.mjs:3191`) is a damage-card hook; it rolls the wound die through `rollForActor(damageCardAttacker(message), ...)`, so it reaches a player's dice only when a player-owned actor's Strike produces the card.
- **Gunslinger shot feats** (`smokeCurtain`, `alchemicalShot`): no prompt. They run as candidates (`combat-npc-abilities.mjs:1495` → `executeShotFeat`).
- So only Redirecting Shot needs the reaction half; the other two (and Battle Medicine and Triangle Shot bleed) ride `runCandidate`. The spec's two-part design holds unchanged, so this plan proceeds rather than returning the spec; the specifier is told.

Two code facts the spec does not state, both handled below:

- **`scratch.actorIds` never contains a zz clone.** `startScratchCombat` (`scratch-dungeon.mjs:361-392`) accepts a clone separately (`isZzClone`) and records nothing. The spec's guard clause "the actor id is in `scratch.actorIds`" would refuse every clone, so the guard instead requires a token of the actor on this held scene (Task 1).
- **A clone's combatant is `agentControlled` by default** (`createCombat` → `isAgentEligible` for every non-party actor), and `resolveReactions` prompts only a combatant that is NOT agent-controlled (`isPlayerReactor`). The turn half needs it agent-controlled (the held pending turn exists only for agent-controlled combatants, `scratch-hold-ai.mjs:141`), the reaction half needs it cleared. The verifier clears the flag on the reactor clone through the module's own tracker toggle (the GM's per-combatant "disable AI" context action); `answerReaction`'s refusal says so when it sees the flag (Task 3). No code clears it.

## Live data shape

| Field read | Live shape | How checked | Fixture |
|---|---|---|---|
| clone actor | `type: "character"`, `name` starts `zz`, flag `flags["pf2e-dungeon-crawl"].zzScratch` a non-empty string | `scratch-dungeon.mjs:369` | a flagged actor with `getFlag` and one with only the `flags` object |
| Party members | `game.actors.party.members`, an Array of Actors (compared by `id`) | `scratch-dungeon.mjs:355` | an Array of `{ id }` |
| scene tokens | `scene.tokens` a collection; each token has `actorId` | `scratch-dungeon.mjs:356,380` | an Array and a Collection-like with `contents` |
| scratch flag | `scene.getFlag(MODULE_ID, "scratch")` `{ runId, actorIds, combatId? }` | `scratch-run-candidate.mjs:23` | both `getFlag` and `flags` shapes |
| prompt registry record | `{ promptId, combatId, reactorId, ownerIds, optionIds, resolve, timer }`; option ids are `reactionCandidateId(def.id, reactor.id, optionKey)` strings | `player-reactions.mjs:50` | records opened with a fake clock |
| prompt owners | active, non-GM users with OWNER permission on the actor (`actor.testUserPermission(u, "OWNER")`) | `player-reactions.mjs:16` | `{ id, active, isGM }` users |

## Review Focus

1. A clone that is also a real Party member (flag and `zz` name set) stays refused by `runCandidate` and gets no prompt.
2. A flagged `zz` actor with no token on this scene, on a non-`zz` scene, or on a scene that is not held is refused.
3. `answerReaction` with no open prompt refuses and says so; with the reactor still agent-controlled it says no prompt can open and to turn off its AI control first.
4. Answering twice: the second call refuses (the registry already settled it).
5. `playerReactionOwners` with no `scratchPlayerIds` returns what it returns today for a non-party actor (pinned).

## File Structure

- Modify `scripts/scratch-hazard-turn.mjs`: `isScratchPlayerActor`.
- Modify `scripts/scratch-run-candidate.mjs`: relaxed guard; new `answerReaction` in `createRunCandidateApi`.
- Modify `scripts/player-reactions.mjs`: `scratchPlayerIds` option, `setScratchPlayerResolver`, `scratchPlayerIdsFor`, registry `openFor`, labels.
- Modify `scripts/combat-leaves.mjs` (`livePlayerReactionOwners`: one line), `scripts/combat-leaves-2.mjs` (`requestPlayerReactionDecision`: pass option labels to `open`; one line), `scripts/module.mjs` (register the resolver; pass the registry to `createRunCandidateApi`).
- Tests: `tests/scratch-hazard-turn.test.mjs`, `tests/scratch-run-candidate.test.mjs`, `tests/player-reactions.test.mjs`, new `tests/scratch-player-actor.test.mjs`.

---

### Task 1: `isScratchPlayerActor`

**Files:** Modify `scripts/scratch-hazard-turn.mjs`; Test `tests/scratch-player-actor.test.mjs`.

**Interfaces:**
- Produces: `export function isScratchPlayerActor(actor, scene, { partyMemberIds = [] } = {}): boolean`. Never throws. True only when all hold: `assertScratchHeldScene(scene, "play a scratch player", { requireZz: true })` does not throw; `actor.name` starts `"zz"`; the `zzScratch` flag is a non-empty string; `actor.type !== "party"`; `actor.id` is not in `partyMemberIds`; a token of the scene has `actorId === actor.id`.

- [ ] **Step 1: Re-confirm the facts above.** Run `grep -n "isZzClone" scripts/scratch-dungeon.mjs`, `grep -n "isAgentEligible" scripts/combat-leaves-2.mjs` and `grep -n "isPlayerReactor" scripts/combat-leaves-3.mjs`; if any no longer matches, stop and tell the dispatcher (the spec may need an amendment). Record the three line numbers in the PR description.
- [ ] **Step 2: Write the failing table test.** Each condition failing alone returns false: a real character (no flag, not `zz`), an unflagged `zz` actor, a flagged actor named without `zz`, an empty-string flag, type `party`, a Party member (`partyMemberIds` contains it), a flagged actor with no token on the scene, a flagged actor on a scene not named `zz`, on a scene that is not held, on a real-play scene. The all-true case returns true. A `scene` of `null` and an `actor` of `null` return false without throwing.
- [ ] **Step 3: Run** `npx vitest run tests/scratch-player-actor.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** the function (read the flag through `getFlag` first, else `flags`; wrap `assertScratchHeldScene` in try/catch returning false).
- [ ] **Step 5: Run** the same command plus `tests/scratch-hazard-turn.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4380): isScratchPlayerActor guard`.

### Task 2: `runCandidate` runs a scratch player actor

**Files:** Modify `scripts/scratch-run-candidate.mjs`, `scripts/module.mjs`; Test `tests/scratch-run-candidate.test.mjs`.

**Interfaces:**
- Consumes: Task 1.
- Produces: `createRunCandidateApi(deps)` accepts `deps.partyMemberIds?: () => string[]` (default reads `game.actors.party.members` ids at call time).

- [ ] **Step 1: Write the failing tests** in the existing file: a scratch player actor (flagged clone, a token on the scene, a character type, `hasPlayerOwner` true) runs a candidate and returns the usual result; a real player-owned character is still refused with "the current combatant is a character or a Party member"; a `party`-type actor, a Party member carrying the flag and a `zz` name, an unflagged `zz` character and a flagged clone with no token are still refused; a recorded NPC still runs exactly as before (the existing tests stay green unchanged).
- [ ] **Step 2: Run** `npx vitest run tests/scratch-run-candidate.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Compute `const scratchPlayer = isScratchPlayerActor(actor, combat.scene, { partyMemberIds })`. The `character`/`party` line and the `hasPlayerOwner` line apply only when it is false; the `scratch.actorIds` line applies only when it is false (the guard already required a token on this scene). Nothing else moves.
- [ ] **Step 4: Run** the same file. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4380): runCandidate plays a scratch player character's turn`.

### Task 3: Reactions: `scratchPlayerIds`, the seam, `answerReaction`

**Files:** Modify `scripts/player-reactions.mjs`, `scripts/combat-leaves.mjs`, `scripts/combat-leaves-2.mjs`, `scripts/scratch-run-candidate.mjs`, `scripts/module.mjs`, `docs/architecture.md`; Test `tests/player-reactions.test.mjs`, `tests/scratch-run-candidate.test.mjs`, `tests/scratch-player-actor.test.mjs`.

**Interfaces:**
- Produces in `player-reactions.mjs`: `playerReactionOwners(actor, { ..., scratchPlayerIds = [] })` (an actor whose id is in the list passes the Party check; the AI-controlled and owner checks stay); `setScratchPlayerResolver(fn | null)`; `scratchPlayerIdsFor(reactor): string[]` (calls the resolver, `[]` when none or on a throw); the registry's `open({..., labels = {}})` stores `optionLabels`; `registry.openFor({ combatId, reactorId }): { promptId, optionIds, optionLabels } | null`.
- Produces in `scratch-run-candidate.mjs`: `answerReaction(combatId, { reactorId, choiceId?, name? })` on the object `createRunCandidateApi` returns; `deps.registry` (defaults to the module registry passed by `module.mjs`) and `deps.answer(promptId, choiceId, user)`. Resolves `{ ok: true, promptId, choiceId, source }`.

- [ ] **Step 1: Write the failing tests.** `playerReactionOwners`: with no option a non-party actor returns `[]` (as today); with `scratchPlayerIds: [id]` an active non-GM owner is returned, an AI-controlled id is still `[]`, a non-owner user is still excluded. `scratchPlayerIdsFor`: `[]` with no resolver; the resolver's result with one; `[]` when the resolver throws. `openFor`: finds the open prompt by combat and reactor, `null` after it settles. `answerReaction`: answers a scratch prompt by `choiceId` and by `name` (a label; "Decline" or `choiceId: null` declines) through `answer` with a GM user; refuses with "nothing run" and the open choices listed for an unknown choice; refuses a reactor that `isScratchPlayerActor` rejects (real character, unflagged `zz` actor); refuses when no prompt is open, adding "the reactor's combatant is still agent-controlled: turn off its AI control in the tracker first" when its `agentControlled` flag is true; a second call after the first refuses; refuses for a non-GM, a non-held scene and a non-current combat the way `runCandidate` does. A scan test in `tests/scratch-player-actor.test.mjs`: the text `scratchPlayerIds` appears in `scripts/` only in `player-reactions.mjs`, `combat-leaves.mjs` (inside `livePlayerReactionOwners` only) and the two scratch modules, and no `playerReactionOwners(` caller outside those passes it.
- [ ] **Step 2: Run** the three test files. Expected: FAIL.
- [ ] **Step 3: Implement.** `player-reactions.mjs`: the option, the seam, `openFor`, `labels`. `livePlayerReactionOwners` passes `scratchPlayerIds: scratchPlayerIdsFor(reactor)` (one line). `requestPlayerReactionDecision` passes `labels` built from `byId` (`id → o.def.label`) to `open`. `module.mjs`, inside the existing `ready` registration style: `safeRegister("scratchPlayerResolver", () => setScratchPlayerResolver((reactor) => isScratchPlayerActor(reactor?.actor, reactor?.parent?.scene ?? reactor?.combat?.scene, { partyMemberIds: partyActorIds() }) ? [reactor.actor.id] : []))`, and `createRunCandidateApi({ ..., registry: playerReactionRegistry, answer: answerPlayerReactionPrompt })` using the names already exported for the GM answer path (`dungeon-remote.mjs:handleReactionPromptAnswer`). `answerReaction` guards in the same order as `runCandidate` (GM, combat, `assertScratchHeldCombat(..., { requireZz: true })`, the reactor is a combatant of this combat and `isScratchPlayerActor`), then looks up the prompt.
- [ ] **Step 4: Run** the three files, then the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), the module-load test, and every test that reads `combat-leaves.mjs`, `combat-leaves-2.mjs` or `module.mjs` source (`grep -ln "combat-leaves\|module.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`) through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Expected: PASS.
- [ ] **Step 5: Docs.** If `docs/architecture.md` describes `scratch-run-candidate.mjs` (grep it), add `answerReaction`, the resolver seam in `player-reactions.mjs`, and `isScratchPlayerActor` to that sentence; the Mermaid block is generated, never edited.
- [ ] **Step 6: Commit** `feat(#4380): answer a scratch player character's reaction prompt`.

## Gate

- Targeted tests, scan guards and module-load test pass; CI `test` green; PR auto-merged with "Refs #4380, stays open".
- Deployment impact: none. Architecture impact: prose only, done in Task 3.
- **Live (ops-verifier, "zz scratch scope" with `noRewards` and `holdAi`)**: re-run the five #2863 steps with a flagged `zz` clone owned by the player seat: Battle Medicine, Triangle Shot bleed, the surgical wound follow-up and a Gunslinger shot-feat damage roll through `runCandidate` (clone left agent-controlled); Redirecting Shot with a second clone as the reactor (AI attacker, AI control turned off on the reactor in the tracker) through `answerReaction`. Each step shows the player's dice prompt where #2863 says it should.

## Self-review

- Spec coverage: guard (Task 1), `runCandidate` (Task 2), `playerReactionOwners` option and `answerReaction` (Task 3), the scan pinning production callers, the live re-run.
- Departures from the spec, all told to the specifier: the guard requires a token on the scene instead of `scratch.actorIds` membership (zz clones are never recorded there); `scratchPlayerIds` reaches `playerReactionOwners` through a resolver seam because `combat-leaves.mjs` cannot import the scratch modules (cycle risk), so `livePlayerReactionOwners` is the one production line that names it; the reactor clone needs AI control turned off by the verifier; two of the three features the spec listed do not reach `requestPlayerReactionDecision` and ride `runCandidate` instead.
- Types: `isScratchPlayerActor(actor, scene, { partyMemberIds })` is used with that shape in Tasks 2 and 3; `openFor` returns `optionLabels` that `answerReaction` reads.
