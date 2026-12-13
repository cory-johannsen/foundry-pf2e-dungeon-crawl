# Move-through saves (#2380)

Refs #2380, #1613, #986, stays open as the tracker. Left out of #1613 (`docs/superpowers/specs/2026-12-12-save-remainder-umbrella-design.md`, appendix class C). Texts are from pf2e 8.7.2.

**Builds on:** Trample (#986, `scripts/npc-trample.mjs`), path damage (`parsePathDamage`) and the post-move save group in `scripts/npc-move-parse.mjs`, the module's line-of-sight check (`hasLineOfSight`), and the reviewed-entry tables pinned by `descriptionHash`.

## Problem

Class C of #1613 is 12 abilities whose Stride, Fly or Swim forces a save on the creatures the movement touches. The module has Trample, path damage and an adjacent-after-move save, but not the other sets of affected creatures or the outcomes.

## Approaches

One engine with a named set of affected creatures per entry (chosen). Splitting Awful Approach and Captivating Dance (the "seen" and "near the end" sets) into a second spec was rejected: they use the same engine.

## Design

1. **Scope.** 12 abilities with their creature variants, as reviewed entries pinned by `descriptionHash` per distinct text. A changed text disables its entry.
2. **One engine, four sets of affected creatures.** Each entry says which set applies, and each creature is rolled once per use: creatures whose space the path enters or flies over; creatures adjacent at any point during the move; creatures that can see the mover from any cell of the path (`hasLineOfSight`); creatures within a distance of the mover at the end.
3. **Path and Trample abilities.** Flying Wheel (Ouroboros, 2 actions, requires eating its own tail): "As Trample", Huge or smaller, body, Reflex DC 45, flying up to double its Speed; the module does not track Devour Tail, so the AI does not offer it and the GM can run it. Keelhaul (Bone Ship, 3 actions): Trample at Reflex DC 43 swimming up to double its swim Speed, and creatures that fail are dragged under, placed by the GM (a GM note). Ravenous Void (Nasurgeth, 3 actions): Swim twice in a straight line through Huge or smaller creatures, jaws Strike damage to each creature whose space it enters, Reflex DC 45, a critical failure is Swallowed Whole through the module's swallow handling where it exists, otherwise a GM note. Whirling Slice (Augur, 2 actions): Fly or Stride, blade Strike damage to each creature whose space it enters, Reflex DC 16, each creature once.
4. **Moving through creatures with a condition.** Heavy Stride (Clay Effigy, 2 actions): Stride through Medium and smaller spaces, Reflex DC 29 or Prone. Devour All (Vescavor Swarm, 2 actions): Stride, creatures moved through Reflex DC 23 or Prone; the squares becoming difficult terrain are a GM note, because the module has no way to make squares difficult. Choking Swoop (Smoke Creeper, 3 actions): Fly through spaces, each breathing creature Fortitude DC 23 or Immobilized for 1 minute; ending it by coughing with a save is class F (a separate ticket), so it is a GM note here. Wailing Dive (Kongamato, Tamikan, 2 actions): Fly, each creature flown over Will DC 30 or Frightened 1 (2 on a critical failure), 1-hour immunity after the saves whatever the result, then an optional beak Strike at the end.
5. **Adjacent at any point.** Burning Rush (Striding Fire, 2 actions): Stride up to double its Speed in a straight line, no reactions, each adjacent creature Reflex DC 24, Prone on a critical failure, then it cannot use it again for 1d4 rounds. Rainbow Flight (Larabay, 2 actions): Fly up to its Fly Speed, no reactions, each adjacent creature Will DC 30 with the outcomes by degree in the text (Dazzled for 1 round on a success), 1d4 rounds recharge. The plan reads each full text when it writes the entries.
6. **Seen or near.** Awful Approach (The Mistake, Unrisen, Slithermaw, 1 action): Stride twice, each living creature that can see it during the movement Fortitude DC 28 or 22, Sickened 1 or Sickened 2 on a critical failure, a mental and visual effect, once per 10 minutes or recharging for 1d4 rounds by variant. Captivating Dance (Baobhan Sith, 2 actions): Stride up to its Speed, each creature within 30 feet at the end Will DC 26, with critical success immune for 24 hours, success Slowed 1 for 1 round and immune for 24 hours, and failure and critical failure Fascinated as the text says.
7. **The AI.** It plans the path to affect the most enemies and no allies where it can. Frequency and recharge use the existing mechanisms. A reaction-free move (Burning Rush, Rainbow Flight) is marked so reactions are suppressed, as other moves are.
8. **Display.** Each card names the move, who was affected and each result.
9. **Left out.** Making squares difficult terrain (Devour All), the cough that ends Choking Swoop (class F), the GM's drag placement (Keelhaul) and tracking Devour Tail (Flying Wheel).

## Owner-review points

Reading Whirling Slice's save as a basic Reflex, like Ravenous Void, is this spec's reading of the parenthesised "(reflex DC 16 save)". Leaving Flying Wheel un-offered to the AI because Devour Tail is not tracked is this spec's call.

## Testing

Each entry is offered only when its requirement is met and a changed text disables it. Each set of affected creatures is built correctly: path spaces, adjacent at any point, seen from any path cell, within a distance at the end; each creature is rolled once per use. Outcomes by degree: Prone, Sickened 1 or 2, Frightened 1 or 2 with the 1-hour immunity, Immobilized, Dazzled, Slowed, the 24-hour immunity and the damage of the named Strike. Reactions are suppressed for the two reaction-free moves and recharge or frequency is enforced. The Trample and path-damage tests still pass. The audit rows move to offered. Fixtures carry the live shape of tokens' positions and conditions as well as the compendium shape.

## Architecture impact

A new data table and a small executor file: the plan updates the architecture docs.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
