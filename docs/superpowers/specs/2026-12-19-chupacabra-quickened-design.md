# Quickened for 1 minute with a restricted extra action: Suck Blood and Chupar (#2739)

Refs #2739, #2367, #2023, #2369, #1574. Builds on #2367's `scripts/until-healed.mjs` and blood-drain table, `withRestrictedExtra` (`scripts/hear-and-understand.mjs`, #1967 Chaotic Spawning), `seedRestrictedExtraActions` (`scripts/combat-leaves.mjs`) and `liveExtraActions` / `extraActionPermits` (`scripts/agent-candidates.mjs`).

## Problem

Suck Blood (Chupacabra, Amphibious Chupacabra, Winged Chupacabra) and Chupar (False Devil), 1 action, pf2e 8.7.2: "Requirements: the chupacabra has a creature Grabbed. The chupacabra sucks blood from the grabbed creature. The chupacabra gains the Quickened condition for 1 minute and can use the extra action only for Strike and Stride actions. A chupacabra can't [use this ability] again while it is quickened in this way. A creature that has its blood drained by a chupacabra is Drained 1 until it receives healing (of any kind or amount)." The ticket says a 1-minute grant needs a persistent extra action; the module already has it: the recurring `restrictedQuickened` effect (#1967) seeds one restricted extra action every turn while the effect exists.

## Design

1. **Reviewed entries.** Two entries (the Suck Blood text shared by the three chupacabras, and the Chupar text), pinned by `descriptionHash` and action cost, in the #2367 blood-drain table. A changed text disables the entry.
2. **Requirement.** The target is Grabbed by this chupacabra (existing grab record); offered only against that creature.
3. **Target effect.** Drained 1 until healed via #2367's `untilHealed` effect. No save and no damage (the text names neither).
4. **Quickened.** The chupacabra gets a recurring `restrictedQuickened` effect built with `withRestrictedExtra`: the extra action restricted to Strike and Stride, one per turn, lasting 1 minute (10 rounds, 60 seconds of world time) and ending with the combat. Its source flag marks it as this ability's. If the chupacabra is already Quickened by another source, no second grant stacks.
5. **Not again while quickened.** The ability is not offered while the chupacabra carries this effect; its existence is the guard and ends with it.
6. **Independent lifetimes.** An HP rise on the target ends the Drained only; the chupacabra's Quickened is unaffected.
7. **Display.** The card names the Drained value and the Quickened with its restriction and end time.
8. **Left out.** Creatures whose Quickened is shaped differently (until the end of the next turn, for 1 round, or other restrictions); the reporter can file them.

## Owner-review points

The extra action is seeded every turn for the whole minute (the recurring form), matching "for 1 minute". Quickened from another source is not stacked.

## Testing

Each entry matches its reviewed text and a changed text disables it; offered only against a Grabbed target and not while the effect is held; applying gives Drained 1 until healed and the restricted Quickened for 10 rounds, seeded each turn and permitting only Strike and Stride; expiry on duration end and on combat end; a target HP rise ends the Drained but not the Quickened. Fixtures carry the live shape of the effect flags and turn-state extra actions as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
