# An ally-event predicate and next-roll effect patches (#3356)

Refs #3356, #3234, #3268, #3480. Date 2026-12-21.

## What the pack and code say (pf2e 8.7.2)

- **Obvious Flattery** (Spriggan Stooge, 1 action, auditory; no range in the text): "Requirements: An ally succeeded at a Strike against an opponent within the last round. Effect: ... a +1 circumstance bonus to the next saving throw they attempt before the end of their next turn." The linked `Effect: Obvious Flattery` is a plain +1 circumstance on every saving throw with no remove-after-roll, so applying it as shipped over-grants.
- **Mercy Stroke** (Wild Hunt Monarch, 2 actions, once per round): "A creature within reach was critically hit by another wild hunt creature since the end of the wild hunt monarch's last turn. Effect: two glaive Strikes against the required creature." The `wild-hunt` trait is on all six Wild Hunt creatures.
- **Capability 2 already exists in pf2e.** `FlatModifier` and `DamageDice` accept `removeAfterRoll`; 145 pack effects use it; `save-outcome-effects.mjs` already uses it. The pack effect just lacks the flag.
- **The event log** (`creature-events.mjs`, #1688) stores each creature's strikes for its current and previous turn (`round`, `kind`, `outcome`, `targetIds`). The three existing predicates read the acting creature's own log.
- **Sizing of the second shape.** Of the bestiary effects whose text says "next <roll>" without `removeAfterRoll`, four exist: Obvious Flattery and Curse of the Baneful Venom fit "the bearer's own next roll"; Evoke Fault is bound to one target; Create Opening ends on the next incoming Strike (a roll the bearer never makes, so `removeAfterRoll` cannot express it); Keep Up With Me! is already modelled.

## Design (owner approved 2026-12-21)

1. **A new predicate `allyEvent`** in `scripts/creature-events.mjs`, with `predicateProblems` support: `{ type: "allyEvent", kind: "strike", outcome: "hit" | "criticalHit", subject: "striker" | "target", traitOfStriker?: "wild-hunt" }`. It scans the logs of the other combatants on the actor's side and returns the matching creatures, which become the "required creature". Window: events after the same initiative slot one round earlier, `(round-1, turn)` to now. One rule covers both texts (the stooge's last 6 seconds and the monarch's "since my last turn" are the same slot). `buildEvent` gains a `turnKey: { round, turn }` field. The log keeps one turn of history per creature, so a delayed or readied turn can drop an event; that fails closed.
2. **Rows.**
   - Obvious Flattery: `{ type: "allyEvent", kind: "strike", outcome: "hit", subject: "striker" }`. The target is the striker, not deafened (`actorHasCondition`, troop-aware from #3480). The text has no range, so none is applied; a note records it.
   - Mercy Stroke: `{ type: "allyEvent", kind: "strike", outcome: "criticalHit", subject: "target", traitOfStriker: "wild-hunt" }`. The target must be within reach; the two Strikes go through the existing multi-Strike path with the shared multiple attack penalty.
3. **Next-roll patch table, not a new lifecycle.** New `data/effect-next-roll-patches.json`: a reviewed list of `{ effectSlug, descriptionHash, addRemoveAfterRoll: [ruleIndex...] }`, whole-or-nothing like the other hash-pinned tables. Obvious Flattery's effect gets `removeAfterRoll: true` on its FlatModifier when the effect is created on the target. The pack effect's own description (an AC line that disagrees with its rules) is left alone; the rules decide. Curse of the Baneful Venom is added only if its source ability is already offered (the plan checks); the others are listed in the audit as "not covered" with the reasons above.
4. **Duration.** The effect keeps the pack's `turn-end`, 1 round, which matches "before the end of their next turn".
5. **Left out.** Evoke Fault and Create Opening's end-on-incoming-Strike lifecycle (different shapes), recorded in the audit. The reporter is asked to ticket the incoming-Strike lifecycle if the owner wants it.

## Tests (live-shaped)

Live-shaped logs on a combat flag (`current` and `previous` arrays, ids as combatant ids) and an `Effect: Obvious Flattery` as the pack ships it:

- The stooge gets the ability when an ally hit an opponent in the window, and not when the hit was outside it, was a miss, or was by the stooge itself.
- The effect lands on the striker with `removeAfterRoll` and the first saving throw consumes it.
- A deafened ally is skipped.
- Mercy Stroke is offered only for a critical hit by a `wild-hunt` creature on a target within reach.
- A changed pack text disables the patch row.

## Architecture impact

`scripts/creature-events.mjs` gains the predicate and `turnKey`; new `data/effect-next-roll-patches.json` read by the ally-effect apply path. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
