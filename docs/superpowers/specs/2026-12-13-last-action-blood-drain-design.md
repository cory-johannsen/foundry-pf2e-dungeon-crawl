# Blood drains that need a last-action Strike (#2368)

Refs #2368, #2023, #1684, stays open as the tracker. Left out of #2023 (`docs/superpowers/specs/2026-12-12-grab-save-drain-design.md`). Texts are from pf2e 8.7.2.

**Builds on:** #978's `lastAction` turn state (`scripts/agent-candidates.mjs`, `recordLastAction`), #1684's drain machinery (`scripts/npc-drain.mjs`, `scripts/npc-drain-apply.mjs`) and #2367's `untilHealed` effect (`docs/superpowers/specs/2026-12-13-blood-drain-until-healed-design.md`).

## Problem

Blood Drain on the Void Zombies and the Giant Bloodseeker needs the creature's previous action to have been a successful Strike, not a grab. The module records the previous action and Strike, but no ability entry reads it as a requirement.

## Approaches

One sensible way: a reviewed entry per distinct text whose requirement reads `lastAction`, reusing #2367's until-healed effect. "A target with blood" has no definition in the module, so it is derived from traits with a GM override (chosen); treating everything as having blood (the bloodseeker would drain a construct) and a fixed list of creature types (a table to maintain for one ability) were rejected.

## Design

1. **Five entries, each pinned by `descriptionHash`.** Blood Drain (1 action) for the Void Zombie Adventurer, the Explorer and the Busoborn Void Zombie (three texts): "The void zombie's previous action was a successful feeding tendril Strike against the target creature." It deals 2d4 bleed damage and a creature that takes it is Drained 1 until it receives healing (of any kind or amount). The Void Zombie's Feed on Blood (1 action): the same requirement; the zombie regains 4 Hit Points and the creature is Drained 1 until it receives healing of any kind or amount. The Giant Bloodseeker's Blood Drain: "last action was a successful Strike with its proboscis against a target with blood"; 2d4 untyped damage, temporary Hit Points equal to the damage dealt, and the target is Drained 1 (no "until healed" in this text, so the plain condition).
2. **The requirement.** Read from the turn state's `lastAction` (#978): the previous action must be an NPC Strike with the entry's limb (the feeding tendril or the proboscis), against the target, that hit. `lastAction.strike` records the limb, target id and whether it hit. The entry is offered only then, so the AI sees it as a follow-up to its own Strike. Any other previous action: not offered.
3. **The damage.** 2d4 bleed or untyped through the damage pipeline with no save. Feed on Blood also heals the zombie 4 HP. The Bloodseeker gains temporary HP equal to the damage dealt, a self effect with the normal temporary HP stacking rules.
4. **Drained.** The Void Zombie family's Drained 1 uses #2367's `untilHealed` effect and its HP-rise removal. The Bloodseeker's Drained 1 is the plain condition from #1684's machinery, with no end. A creature that takes no damage is not drained.
5. **A target with blood.** Read from the target's traits: a target with the construct, ooze, elemental, undead or incorporeal trait has no blood, and the Bloodseeker's entry is not offered against it. This is the module's reading, not system text. A GM flag `bloodless` on the target's actor makes it count as having no blood and is the override for exceptions. The Void Zombie texts do not mention blood, so the test applies only to the Bloodseeker.
6. **Display.** The card names the previous Strike it follows, the damage, the Drained and the HP gained.
7. **Left out.** Nothing beyond #2367's own.

## Dependencies

Depends on #2367 landing first (the `untilHealed` effect); #978's `lastAction` is already merged.

## Owner-review points

The trait list for "has blood" and the `bloodless` override are this spec's calls.

## Testing

Each entry is offered only when the previous action was a successful Strike with its limb against the target and not after any other action or a miss; a changed text disables it. The damage, heal, temporary HP and Drained follow the text: Void Zombie Drained 1 ends on any HP rise, the Bloodseeker's does not; a creature that takes no damage is not drained. The Bloodseeker is not offered against a construct, ooze, elemental, undead or incorporeal target or a `bloodless` actor, and is against others. The audit rows move to offered. Fixtures carry the live shape of `lastAction` and of actor traits (a Set on the actor) as well as the compendium shape.

## Architecture impact

None expected: edits to existing files and data.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
