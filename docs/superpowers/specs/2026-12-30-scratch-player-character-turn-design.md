# Scratch test hook: play a scratch player-owned character's turn and reactions

**Issue:** #4380 (from the ops-verifier's #2863 live check). Refs #4380, #2863, #4306, #4316, stays open as the tracker.
**Builds on:** `scripts/scratch-run-candidate.mjs` (#4306), `scripts/scratch-hazard-turn.mjs` (`assertScratchHeldScene`), `scripts/scratch-dungeon.mjs` (the `zzScratch` clone rules, ~342-392), `scripts/player-reactions.mjs` (`playerReactionOwners`, the prompt registry), `requestPlayerReactionDecision` (`combat-leaves-2.mjs` ~695).
**Status:** Design approved by the owner on 2026-12-30.

## Problem

Five #2863 steps cannot run live (Battle Medicine, Triangle Shot bleed, the surgical wound follow-up, Gunslinger shot-feat damage, Redirecting Shot prompts) because they fire only when the module plays a player-owned character's turn or reaction. `runCandidate` refuses any `character`, `party` or `hasPlayerOwner` combatant, and a scratch clone outside the Party gets no reaction prompt. A step the verifier cannot complete is a bug; this is the missing capability.

## Facts read from the code

- `runCandidate` refuses a `character` or `party` actor, a `hasPlayerOwner` actor, and an actor not in `scratch.actorIds`; it needs a held `zz` combat, the GM, the current combatant, and one call in flight.
- `playerReactionOwners` returns owners only for actors in the Party (`partyIds`) that are not AI-controlled. The prompt is a whispered chat card; the registry's `answer` already accepts a GM.
- `scratch-dungeon.mjs` already defines a safe `zz` clone: flag `zzScratch` set, name `zz...`, recorded by the build; real characters and Party members are refused.

## Design

1. **One pure guard.** `isScratchPlayerActor(actor, scene)` in `scratch-hazard-turn.mjs`, true only when: the scene passes `assertScratchHeldScene(scene, ..., {requireZz: true})`; the actor's name starts `zz`; `flags.pf2e-dungeon-crawl.zzScratch` is a non-empty string; the actor has a token on the scratch scene (amended 2026-12-30: `startScratchCombat` accepts `zz` clones separately and never records them in `scratch.actorIds`, so that condition could never be true for a clone; the owner approved this replacement); the actor is not type `party`; and the actor is not a member of the real Party (`game.actors.party.members`). Everything else keeps today's refusal.
2. **`runCandidate`.** The `character`/`party` type line and the `hasPlayerOwner` line are skipped only when `isScratchPlayerActor` is true. All other guards stay (GM only, held `zz` combat, current combatant, `scratch.actorIds`, one call in flight, no model call). Refusal messages are unchanged.
3. **Reactions.**
   - `playerReactionOwners` takes an optional `scratchPlayerIds`; an actor in it counts as a Party member for the prompt. Only the scratch modules pass it, only inside a held `zz` scene. Production callers pass nothing.
   - New `module.api.testing.answerReaction(combatId, {reactorId, choiceId | name})`: GM only, same guards, answers the open prompt of a scratch player actor through the existing registry (as the GM). It refuses an actor `isScratchPlayerActor` rejects, refuses when no prompt is open, and lists the open choices in the refusal. The prompt is answered, not bypassed, so the production decision path stays under test.
4. **Registration.** Both calls ride the shared `extraApi` spread with #4284, #4306 and #4316. No new socket, no new setting.

## Goals / non-goals / anti-goals

- Goals: the verifier runs a scratch player-owned character's turn and reactions on a held `zz` scene; every refusal for real characters and Party members stays.
- Non-goals: any change to real play; a way to act for a real player's character.
- Anti-goal: any path that lets the guard pass for a real character, a Party member, or a non-`zz`, non-held scene.

## Amendment, 2026-12-30 (owner approved)

- The `scratch.actorIds` condition is replaced by "has a token on the scratch scene" in the guard (step 1), as above. All other guards stay.
- The planner found that Redirecting Shot reaches `requestPlayerReactionDecision`, while the surgical wound follow-up (`handleDamageRollForWound`, a damage-card hook) and the Gunslinger shot feats (`executeShotFeat`, a candidate) ride `runCandidate`, which step 2 already covers.
- A clone's combatant is AI-controlled by default, so the verifier turns AI control off on the reactor clone for a prompt to open. `scratchPlayerIds` reaches `playerReactionOwners` through a resolver seam, because `combat-leaves` cannot import the scratch modules.

## Calls of mine (owner may overrule)

- A scratch character also listed in the real Party stays refused.
- The reaction path answers the prompt as the GM, not a direct trigger.
- `scratchPlayerIds` is the only production-code change and is inert outside a held `zz` scene.

## For the plan to confirm first

I did not trace how Redirecting Shot, the surgical wound follow-up and the Gunslinger feats reach `requestPlayerReactionDecision`. The plan's first task confirms that all three do, so one prompt hook covers them. If one does not, the planner returns it to the specifier and the spec is amended.

## Tests

`isScratchPlayerActor` table, each condition failing alone (real character, Party member, flagged actor with no token on the scratch scene, flagged actor on a non-`zz` or non-held scene, unflagged `zz` actor). `runCandidate` runs a scratch player actor and still refuses a real player-owned one. A scratch player actor gets a prompt and a real non-Party player-owned actor does not. `answerReaction` answers a scratch prompt and refuses a real one, an unflagged `zz` actor, and a missing prompt. A scan test pins that no production caller of `playerReactionOwners` passes `scratchPlayerIds` outside the scratch modules. Live: the verifier re-runs the five #2863 steps.

## Architecture impact

none (the guard sits in an existing scratch module; the new call is registered through the existing `extraApi`).

## Deployment impact

none (module code only).
