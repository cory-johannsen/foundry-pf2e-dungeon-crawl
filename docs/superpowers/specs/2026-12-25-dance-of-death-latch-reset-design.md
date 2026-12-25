# Dance of Death: the Prelude latch resets after an hour of quiet (#3683)

Refs #3683, #3450, #3682. Date 2026-12-25.

## What the code does today

- The Prelude fires through `latched(hazardActor, "<key>|approach|<tokenId>", true, ...)` in `handleHazardApproach` (`scripts/hazard-reaction-runtime.mjs`). The latch is a flag on the hazard actor; nothing ever clears the Prelude's keys.
- `resetHazard` (`scripts/hazard-reset.mjs`) clears only Aethusa's Prison immunities and leaves the combat. `clearHazardDancers` releases the dancers on disable or destroy; the latch stays.
- Result: each creature token is preluded once ever, per hazard actor.
- Pack Reset text: "The eerie orchestra spends an hour retuning its phantasmal instruments, after which it is ready to begin its routine again."

## Design (owner approved 2026-12-25): the hour of quiet is the reset, applied lazily on the next approach

1. **An activity stamp.** The hazard actor gets a module flag `hazardActiveAt`: the world time of the orchestra's last activity. It is written when the Prelude fires and each time the haunt takes its routine turn (a one-line call-through from `hazard-turn.mjs`) through a new tiny leaf `scripts/hazard-activity.mjs`. Nothing goes in `dungeon-combat.mjs`.
2. **Lazy reset on approach.** When a creature approaches, before the latch check, the reaction runtime asks whether `worldTime - hazardActiveAt >= 3600` s. If so, the hour of retuning has passed: it clears every `...|approach|*` key and the `|initiative` key of that entry, and the orchestra is ready again. No timer runs.
3. **Within the run, a re-approach does nothing.** A creature that leaves and re-enters inside the hour of the haunt's activity is not preluded again, dancing or not. Reasoning (my call): the Prelude compels everyone who hears it and ends "The haunt then rolls initiative", so the Prelude is the opening and the routine drives the encounter. The alternative, a reaction available once per round, is recorded in the plan as the road not taken. A creature never preluded in this run (it arrives later) still gets its Prelude, as today.
4. **Disabled or destroyed.** `clearHazardDancers` stays. Re-enabling needs no special case (the hour rule covers it); a GM who wants it ready sooner clears `hazardActiveAt` with one `setFlag`, which #3678's card hint can name later.
5. **Combat end** clears nothing by itself; the hour is the only reset, as the pack says.
6. **Left out:** other hazards' latches (Steam Jet is per round; the others are single-use by their texts), and the per-approacher Prelude as against "all creatures that can hear it", which is #3450's design.

## Tests (live-shaped)

World time as a plain number; the latch flag as stored today, so a world with old latches is covered.

- Approach, Prelude, leave, re-enter 10 minutes later: no second Prelude.
- The same creature after 3600 s of quiet: the latches clear and it is preluded again.
- An old world's latch with no `hazardActiveAt` is treated as ready (cleared on the next approach), so existing worlds are not stuck.
- A haunt that took a routine turn 30 minutes ago keeps its latches.
- A creature already dancing is not preluded twice.

## Architecture impact

New leaf `scripts/hazard-activity.mjs`, imported by `scripts/hazard-reaction-runtime.mjs` and `scripts/hazard-turn.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
