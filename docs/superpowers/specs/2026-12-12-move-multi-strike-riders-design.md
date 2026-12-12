# Move-plus-multi-Strike variants with riders (#1898)

Refs #1898, stays open as the tracker. Split from #1408 at the owner's direction (2026-12-09). Parents: #1408, #1345.

**Builds on:** #1408's `strideStrikes` plan (`docs/superpowers/specs/2026-12-09-move-multi-strike-map-design.md`, merged), `runStrideStrikes` and `executeStrideStrikes`, the reaction registry, and the critical-failure-against trigger from the #1888 design (`docs/superpowers/specs/2026-12-12-trip-up-design.md`). Texts are from pf2e 8.7.2.

## The abilities

- **Heads Will Roll!** (Vorpal Dragon family, 6 stat blocks, 2 actions, once per minute): "Flies twice; at any point during this movement, the dragon makes up to two chin blade Strikes, each against a different creature within reach. The dragon's multiple attack penalty doesn't increase until all Strikes are made."
- **Flying Leap** (Wereant Disciple, 1 action, once per round): "Flies and makes two Strikes against different targets at any point during that movement. These Strikes deal an additional 2d6 precision damage if the disciple is above the target. If the wereant began this action Hidden, they remain hidden until after this ability's Strikes. Both attacks count toward the disciple's multiple attack penalty, but the penalty doesn't increase until after both Strikes." (The Desmohund's Flying Leap, "Leaps 10 feet into the air and then Glides", is a different ability.)
- **Rocketing Strafe** (Rocketeer, 2 actions): Flies and makes two melee Strikes at different creatures; or instead one slide pistol Strike plus an Interact to select the next loaded chamber. "Any Strike made as part of a Rocketing Strafe deals an additional 2d6 damage and takes the normal multiple attack penalty."
- **Darting Flurry** (The Rabbit Prince, 2 actions): Strides and makes a blade of the Rabbit Prince Strike and a harrow card Strike at any point during the Stride; MAP increases only after both.
- **Opportune Dodge** (Daemonic Rumormonger, reaction): trigger a creature critically fails a Strike against it; "Strides up to 20 feet and can Strike at any point during this movement; this Strike counts toward the multiple attack penalty on his next turn."

## Approaches

1. **All five, extending #1408's `strideStrikes` plan with the few extra fields they need (chosen).**
2. Only the three that need no new trigger or rider field (Heads Will Roll!, Darting Flurry, Rocketing Strafe's melee option). Rejected.

## Design

1. **Heads Will Roll!** The plan first checks whether #1408's general shape already parses it (the text has no rider). If it does, only the once-per-minute limit (the item's own frequency) and a fixture row are needed; if not, the "Flies twice" repeat phrasing is added to the grammar.
2. **Flying Leap.** A new plan field `bonusDamage: { dice, precision, whenAbove }` carries the rider. It applies only when the module can compare the attacker's and the target's elevations; otherwise it is not applied and a GM note says so. The "remains Hidden until after the Strikes" clause keeps the disciple's Hidden status until the Strikes are made.
3. **Rocketing Strafe.** The same `bonusDamage` field (not precision, not conditional) on each Strike. The first increment is the melee option.
4. **Darting Flurry.** A new `strikes: [named]` field lists the two named attacks in place of "N Strikes of one limb"; each is a named item, matched by name. MAP rises only after both.
5. **Opportune Dodge.** Reuses the critical-failure-against trigger from the #1888 design and the stride-and-Strike executor. The "counts toward next turn's MAP" clause is carried as an actor flag; if the module can't carry it across turns, the Strike takes the normal MAP and a note says so.
6. **Fail closed.** Each entry is pinned by `descriptionHash`. A changed text, or a rider the plan cannot apply, disables that entry and the audit says why (**owner-review point** for the elevation comparison and the cross-turn MAP flag).
7. **Left out, filed by the reporter.** The Desmohund's Flying Leap, and Rocketing Strafe's slide-pistol option.

## Testing

Heads Will Roll!: two Strikes at different creatures, MAP rising only after both, the once-per-minute limit. Flying Leap: the extra damage only when above the target, and Hidden kept until after the Strikes. Rocketing Strafe: +2d6 on each Strike. Darting Flurry: the two named Strikes, MAP after both. Opportune Dodge: offered only after a critical failure against it, the 20-foot Stride, and the MAP effect. A changed text disables its entry. The audit rows move to offered. After merge the ticket goes to `verification`: a live Vorpal Dragon's Heads Will Roll! with two Strikes, and a Wereant Disciple's Flying Leap with the above-target bonus.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
