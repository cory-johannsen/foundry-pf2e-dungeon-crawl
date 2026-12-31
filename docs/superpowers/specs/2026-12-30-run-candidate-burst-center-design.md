# A burst-centre option on `runCandidate` (#4483)

Refs #4483, #4431, #4306. Stays open as the tracker.

## Intent

The ops-verifier cannot drive the "Thus Always to Tyrants" kill aura live for the #4431 item 8 check. The Fangwood clone has no Strike, and its Hail of Thorns burst centres on the 2-segment troop, not on the 1-HP victim; `runCandidate` (#4306) lets the caller choose neither the centre nor the target. Owner rule: a step the verifier cannot complete is a bug.

## Goals / non-goals

- Goals: an optional `centerId` on `runCandidate` so the caller names where a burst is centred; the rest of the chain stays real (burst, saves, damage, the real death seam, the aura with the caster as the killer).
- Non-goals: a hook that runs a died entry with a named killer, any change to how the AI chooses a centre, any change when `centerId` is absent.

## Current state

- The kill aura is `executeKillAura` (`npc-trigger-abilities.mjs`); it fires through the real damage seam when a creature reduces an enemy of at least its own level to 0 HP (`runOtherDeathReactions`, `combat-death-and-movement.mjs`).
- Hail of Thorns is offered by `basicBurstEntries` (`npc-basic-burst-execute.mjs` ~124): a placement per in-range foe, the pick being the one that catches the most foes and no ally. With a troop in range that is the troop's centre.
- The picked candidate already carries `centerId`, `centerType`, `targetId` and `affectedIds`; `runCandidate` runs it as is.

## Design

1. `runCandidate(combatId, { candidateId | name, centerId })`: the pick's centre is replaced by `centerId`, and its `targetId` and `affectedIds` are recomputed from that placement. Everything after is the real chain.
2. Legal centres: any centre `placementsFor` already computes (a foe within the burst's range). A centre that catches an ally is allowed (the verifier chooses on purpose) and the result lists the allies caught. A `centerId` that is not a combatant, is out of range or is not a foe is refused with the legal centres listed in the message.
3. Supported candidates: burst candidates that carry a `centerId` and re-choose a centre when executed: the NPC basic burst and area spells. Any other candidate is refused ("this candidate has no burst centre"); an executor that cannot honour the option is never silently ignored. The plan names the one seam per supported executor.
4. Guards: the `runCandidate` guards are unchanged (GM only, a held `zz` scratch combat, the current combatant, the actor tests, one call at a time). `centerId` is checked before anything runs; a refusal throws and nothing runs.
5. Result: gains `center: { id, name }`, `affectedIds` and `alliesCaught`; otherwise as today.

## Approaches

1. Chosen: a centre option on `runCandidate`; the whole chain is real, so the aura fires because the victim really dropped to 0 from a real burst, and "one result per caught troop segment" (#4431 item 8) is proved end to end.
2. Rejected: a hook that runs a died entry with a named killer. It is synthetic: it needs the victim already at 0 HP or a fake killer, and it tests the reaction function alone, not the burst, the damage seam or the per-segment saves.
3. Rejected: arrange the victim's and troop's positions so the AI picks the right centre. It works only for lucky geometry, which is what failed.

## Tests (written first, live-shape combatants and placements)

- Each refusal pinned: `centerId` not a combatant, out of range, not a foe; a candidate with no burst centre; a supported-executor gap.
- Without `centerId`, `runCandidate` is unchanged (pinned).
- A burst centred on the 1-HP victim reaches the real death seam, and the aura result lists one entry per caught troop segment.
- A placement that catches an ally is allowed and reported.

## Calls of mine (for the owner to check)

- An ally-catching centre is allowed and reported, not refused.
- The first supported candidates are the NPC basic burst and area spells; other kinds are refused until a ticket asks for them.
- The victim's level and HP setup is the verifier's, as in any scratch build.

## Architecture impact

None expected beyond one seam in each supported executor, which the plan names; the plan updates `docs/architecture.md` if an import changes.

## Deployment impact

Code module only: the release job bumps the version; a Foundry reload picks it up. No container or host change.
