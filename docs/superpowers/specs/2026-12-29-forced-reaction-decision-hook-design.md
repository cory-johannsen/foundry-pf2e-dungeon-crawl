# Test hook: force a decision-row reaction to accepted in scratch combats (#4188)

Refs #4188, #2149, #4177, #1669. Stays open as the tracker. Owner-approved design (2026-12-29). Keeps the #4177 safety shape: GM-only, scratch-only, no agent-service call, no settings write.

## Problem

Icy Protection (#2149) is a `decision: true` row (#1669). `decideReaction` (`scripts/npc-reactions.mjs`) sends such a row to the model branch and declines on every fallback. With a held AI or no agent service, `requestDecision` is null or resolves null, so the row always declines and the acceptance (cold resistance 5 or 3, until Szvetneera's next turn, a second grant replaces the first) can never run live. The same holds for every other `decision: true` row (Cover Fire's duck, Fated Duel, the NPC rage rows).

## Design

1. **Hook.** `module.api.testing.forceReactionDecision(combatId, { defId, reactorId?, accept = true, uses = 1 })` arms a rule. `testing.clearForcedDecisions(combatId)` removes the combat's rules. `testing.forcedDecisions(combatId)` returns the log `[{ defId, reactorId, round, outcome: "accepted"|"declined" }]`. GM only (`game.user.isGM`), beside the #4177 hooks.
2. **Where it acts.** At the decision-request site of `resolveReactions` (`scripts/combat-leaves-3.mjs`, where `requestDecision` is chosen) one call into a new leaf `scripts/forced-decisions.mjs`. For a non-player reactor with a matching armed rule it supplies a `requestDecision` answering `reaction:<defId>:<reactorId>` (accept) or `decline`. `decideReaction` is untouched and the agent service is never called for a forced decision. No new code in `dungeon-combat.mjs` (#2388).
3. **Matching.** The rule's `defId` must be among the offered options; `reactorId`, when given, must match. With several options offered, only the named one is picked. A rule that matches nothing changes nothing: the normal path runs.
4. **Marking.** The decision comes back `source: "forced"`, rationale "test hook", so the GM-only offered-options log (#2143) shows it was forced. Each use appends to the log of point 1.
5. **Safety.**
   - GM only.
   - A rule applies only while the combat's scene is scratch, checked at arming and again at decision time. Scratch = a #4177 `zz-scratch` scene (flag plus name prefix) or a `noRewards` scene (#3076) that is not real play (`isRealPlayScene`). My call, flagged: `noRewards` scenes count without the `zz` prefix, because the module already treats them as scratch; the owner may require the prefix there too.
   - Never applies to a player-controlled reactor (their prompt path is unchanged).
   - Rules live in memory only, keyed by combat id; no settings write (the relay forbids it). They are dropped on combat deletion, by `deleteScratchDungeon`, and after `uses` decisions (cap 5, my call).
   - Arming on a real-play combat throws and arms nothing.
6. **Reuse.** Generic over decision rows; #4189 and #4192 may reuse it.
7. **Verification for #2149.** Arm `defId` for Icy Protection in a scratch combat, then Szvetneera casts a cold-trait spell: the effect lands on a bodyguard with cold resistance 5 (High Matriarch) or 3 (Matriarch), ends at the start of her next turn, and a second grant replaces the first. These hooks do not drive the cast; the plan names the existing scratch-combat route (`startCombat` with `noRewards`) and which step needs it.

## Tests

A rule picks the named option or declines; a `defId` not offered is ignored; `reactorId` filtering; a real-play scene throws and arms nothing; the decision is re-checked at decision time; a player reactor is unaffected; `uses` runs out; combat deletion clears rules; the decision carries `source: "forced"` and the log row; the agent-service requester is not called. Fixtures use the live shape of combatants, scene flags and options.

## Left out

Forcing a model choice between several real options; forcing turn decisions (#4192).

## Approaches considered

(a) A forced `requestDecision` at `resolveReactions` (chosen: no change to `decideReaction`, covers every decision row). (b) A deterministic provider behind the agent service (rejected: the issue asks for no service call). (c) A per-def "accept" override in the policy (rejected: it would change production policy and not be scratch-limited).

## Architecture impact

One new leaf, `forced-decisions.mjs`, imported by `combat-leaves-3.mjs`; the plan runs `update-architecture-docs`.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
