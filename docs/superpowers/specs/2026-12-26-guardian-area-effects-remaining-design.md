# Area effects reach the hidden guardian: the remaining paths (#2857)

Refs #2857, #2360, #2011. Date 2026-12-26.

## Rules text

Chakanaj, Bond with Host (pf2e 8.7.2; the Tattoo and Thorn Guardian say the same with "ward"): "Attacks that target the chakanaj target the host instead, but use the higher AC or saving throw values between the chakanaj and the host. Area effects apply to both the chakanaj and the host, as normal for an area of effect." The guardian "occupies the same space as its host and moves with its host".

## What exists today

`scripts/guardian-defenses.mjs` (#2360): a bonded guardian's token is hidden, so targeting drops it. `withBondedGuardians(targets, combat)` adds it back to an area's set whenever its bonded host is in the set, and the guardian then rolls its own save as any target. It is already wired into the five agent-candidate area builders, square auto-hit (Force Rain), breath weapon, cast area, Briar's Hold and the NPC save-ability executor. Player-placed Regions whisper the GM once (`onRegionCreated`). The remaining paths are listed in worker-1's "not wired" comment on #2360.

## Decision per item (owner approved 2026-12-26)

| Item | Today | Decision (RAW) |
|---|---|---|
| `scripts/trap-combat.mjs` `resolveAreaTargets`, and the areaMove, entanglingRune and solidifyMist scans | guardian included (they scan scene tokens), untested | keep, and add the missing tests through the real call paths |
| `eruptionPush` (Overflowing Tide) | skipped on purpose | keep skipping the push, and test it. The area applies to both, but a push moves a creature and the guardian "moves with its host", so it travels with the host; a separate push would pull it off its host. Any part of the effect that is not a move (a save, damage) goes through `withBondedGuardians` |
| `foeAreaDamage` (Manipulate Flames) | skipped | include through `withBondedGuardians`. It targets foes already taking persistent fire and the guardian is a creature in the area; the existing persistent-fire filter judges it, so a guardian with no persistent fire is still not a target and one that has it is not missed |
| Ally-buff areas (`allyEffectArea`, hear-command) | skipped | include through `withBondedGuardians` on the resolved target set, so an ally area buff applies to both; a hear-command still needs the guardian to hear, through the same filters |
| Player-placed MeasuredTemplates | skipped | a one-time GM whisper, as for a placed Region: the system's own targeting of a placed template cannot be changed by the module |

## Implementation

Each "include" is a one-line call to the existing `withBondedGuardians` at the function that builds the target set; the plan names the exact functions. The template case is a new `onTemplateCreated` in `guardian-defenses.mjs`, registered next to the Region hook with the same 10-second whisper dedupe (`WHISPER_DEDUPE_MS`).

## Flagged for the owner

The push decision is my reading of "occupies the same space as its host and moves with its host"; the text does not mention forced movement.

## Plan Task 1

Read the `eruptionPush` descriptor for any non-move part; locate the `foeAreaDamage` and `allyEffectArea` target builders; confirm the `createMeasuredTemplate` hook payload for the whisper.

## Left out

Other forced-movement abilities: they follow the same push rule with no change.

## Tests (live-shaped, through the real call paths)

An unlinked host with a bonded, hidden guardian:

- the trap scans (`resolveAreaTargets`, areaMove, entanglingRune, solidifyMist) include the guardian with the host;
- `eruptionPush` pushes the host only and the guardian's token follows it;
- `foeAreaDamage` includes the guardian only when it is taking persistent fire;
- an ally area buff lands on both;
- a placed template over the host whispers the GM once within 10 seconds;
- with no bonded guardian none of these change.

## Architecture impact

`scripts/guardian-defenses.mjs` gains `onTemplateCreated`, imported by `scripts/module.mjs`. Run `update-architecture-docs` in the implementing PR if imports change.

## Deployment impact

World reload (module code under `scripts/`).
