# After-the-Event Damage-Seam NPC Reactions (#1402)

**Issue:** #1402 — damage-seam NPC reactions and save/defensive effect shapes (child of #1344, parent #961).

**Builds on:** `docs/superpowers/specs/2026-12-02-npc-proximity-reactions-design.md` (#1344), #961's `scripts/npc-reaction-triggers.mjs` (`WIRED_TRIGGERS`, `EXECUTABLE_SHAPES`), `scripts/npc-reaction-overrides.mjs` (text-pinned overrides), `docs/superpowers/specs/2026-12-08-petrifying-glance-design.md` (#1646's `saveCondition` shape), and #1156's single damage detector pattern (`preUpdateActor` / `updateActor`, `scripts/ostovite-chariot.mjs`).

**Status:** Approved by the owner on 2026-12-09 (design reviewed in the foreground session). Owner chose: the two "after the event" shapes here, with the "act before resolution" and compound shapes filed as their own tickets.

## Summary

Seven NPC reactions that respond after a hit or damage has already happened are recognized but never offered. This models them: five Strike-backs through the existing `counterStrike` executor with reviewed riders, and two crit-triggered damage reactions through a new save-damage shape.

## Intent and why

The audit shows about 24 creature rows (cinder and diabolic dragons, blobs, drakes, peludas and others) whose reaction never fires. They share the same trigger events and executors, so one spec covers them.

## Goals, non-goals, anti-goals

- **Goals:** the five Strike-backs with their riders; the save-damage shape; a `reactorDamaged` event; text-pinned overrides.
- **Non-goals:** reactions that act before the hit or damage resolves (#1887), Trip Up and Slink (#1888), the grab reactions (#1403), changes to the proximity shapes.
- **Anti-goals:** a reaction fired without a legal target; a double fire when the same hit is seen twice.

## Findings

Of the 51 unoffered audit rows, 13 are reactorGrabs (#1403). The remaining 14 distinct abilities fall into four shapes; two need nothing before the damage resolves. `reactorHit` and `attackedInReach` are already wired triggers; `reactorDamaged` is not. #1156 added a single `preUpdateActor`/`updateActor` detector that sees every HP change, with the damager read from the originating chat message.

## Approaches

1. **After-the-event shapes only, the rest ticketed (chosen).** Reuses `counterStrike`, `reactorHit` and the #1646 save shape.
2. All 14 in one spec, designing an interception seam inside it. Complete but several specs of work, and the seam question blocks the easy part. Rejected.

## Design

1. **Strike-backs.** Five reviewed overrides in `npc-reaction-overrides.mjs`, pinned to the item text, run through `counterStrike` with a small rider list:
   - **Retaliating Strike** (carnivorous blob): `reactorDamaged`. Target the adjacent creature that dealt the damage, else any adjacent target.
   - **Vengeful Throw** (sedacthy marauder): `reactorDamaged` from a source 20 feet or more away. The ranged spear Strike takes no range-increment penalty within the second increment.
   - **Wrappings Lash** (morrigna): a creature within reach Strikes or attempts a skill check. A critical hit disrupts the triggering action.
   - **Tail Lash** (river drake): the same trigger. On a hit the creature takes a -2 circumstance penalty to the triggering roll, through the item's linked effect.
   - **Quill Thrust** (peluda): a melee Strike against the peluda within 10 feet. The peluda Steps into the nearest legal square first, then makes the quill Strike, which is outside the multiple attack penalty in both directions.
2. **Save-damage shape (new).** Boiling Blood (8d6 fire, Reflex DC 34) and Hell's Sting (8d6 mental, Will DC 36; a holy creature uses an outcome one degree worse). Trigger `reactorHit`, filtered to a critical melee hit. It uses the #1646 save framework with basic-save damage on the attacker; DC and dice are read from the item text, and holy from the target's traits. `EXECUTABLE_SHAPES` gains `saveDamage`.
3. **`reactorDamaged` event.** Emitted from the #1156 damage detector. The damager and its distance come from the damage message's origin. With no readable source, Retaliating Strike still targets any adjacent creature and Vengeful Throw is not offered, because its 20-foot condition needs the source.
4. **Gates.** Agent-controlled, item present, once per round, and a legal Strike or save target.

## Error handling and edge cases

- An unreadable damage message means no source; handled as above.
- A failed Step before the Quill Thrust Strike still allows the Strike from the current square.
- A drifted entry text disables that override.
- The same hit seen by two handlers fires once.

## Testing

Each override against its fixture text, including drifted-text rejection; the `reactorDamaged` detector with source known and unknown; Strike rider behavior (disruption on a critical hit, the -2 effect, shift then Strike, no multiple attack penalty); the save-damage shape across the degrees including the holy case; once-per-round gating and no double fire. The golden reaction audit is updated (about 24 more creature rows offered).

## Not included (ticketed)

- Reactions that act before the hit or damage resolves: #1887.
- Trip Up and Slink: #1888.
- reactorGrabs and skill-check triggers: #1403.

## Architecture impact

None, or a refresh if the plan adds a new `scripts/` file.

## Deployment impact

None.

## Left to the builder

The exact seam for emitting `reactorDamaged`, the rider encoding in the override table, and the Step selection for Quill Thrust.
