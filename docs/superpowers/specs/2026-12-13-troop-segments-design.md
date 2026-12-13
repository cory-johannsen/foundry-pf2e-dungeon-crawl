# Troop segments: HP and immunity rules (#2231)

Refs #2231, stays open as the tracker. Left out of #1865 (`docs/superpowers/specs/2026-12-12-multi-target-grab-and-army-haul-away-design.md`). Texts are from pf2e 8.7.2 (the Troop Defenses and Troop Movement glossary entries and `packs/battlecry-bestiary/giant-ant-army.json`). Related: #2229 (Grasping Mandibles reads the segment count).

## Problem

A troop is four 10-foot segments on the grid that must stay contiguous. It has two HP thresholds (typically 2/3 and 1/3 of maximum) and loses a segment each time it drops below one; crossing a threshold sets that threshold as the troop's new maximum HP; at 0 HP it disperses. Troops are typically immune to non-damaging effects that target a single creature (Charm, Demoralize); area abilities affect each segment in range separately. Troop Movement moves one segment and the others follow. The Giant Ant Army is "HP 120 (4 segments); Thresholds 80 (3 segments), 40 (2 segments)". The module has one token per troop and models none of this; troops are only excluded from some ally selections and from encounter rosters.

## Approaches

1. **Model the HP and immunity rules, leave segment geometry to the GM (chosen).**
2. Only the segment count. Leaves maximum-HP resets and the immunity unenforced. Rejected.
3. Full multi-segment troops with real geometry. Needs multi-token troops, a redesign of how the module places and moves tokens, and its own umbrella ticket. Rejected.

## Design

1. **Who.** Any NPC with the `troop` trait whose stat block carries a Troop Defenses item. The thresholds are parsed from the HP line, pinned by the item's description hash. A troop whose text cannot be read is left alone and the audit says so.
2. **Segments from HP.** One helper, `troopSegments(actor)`, returns 4, 3 or 2 from current HP against the thresholds. The rule says a troop loses a segment when it "drops below" a threshold, so a troop at exactly the threshold still has the higher count. #2229's Grasping Mandibles reads the same helper; its text says "at or below", and the plan reconciles the two.
3. **Maximum HP reset.** When the troop drops below a threshold, that threshold becomes its new maximum HP, so healing cannot restore it. The plan checks the live shape of the actor's HP fields before choosing how to hold the lowered maximum (a clamp on healing, or an effect the module owns).
4. **At 0 HP.** The troop leaves the fight and the GM gets a note that the survivors surrender, flee or are easily dispatched, as the rule says. The module applies no condition.
5. **Immunity.** Single-target non-damaging effects (Charm, Demoralize) are not offered against a troop by the AI target filter, at the candidate-builder seam. When a player aims one at a troop, a GM note says the troop is immune. Area and damaging effects are unaffected.
6. **GM's call.** Segment positions, flanking and cover from segment centres, per-segment area saves and checks, targeting whole segments with 5 or more targets, and Troop Movement's grouping. One token stands for the troop, and the card says when a rule needs a GM ruling.
7. **Left out entirely.** Multi-token troops; filed by the reporter as an umbrella ticket if the owner wants it.

## Owner-review points

"Drops below" versus #2229's "at or below" is reconciled at plan time. Immunity is enforced for the AI only; for players it is a note.

## Testing

`troopSegments` returns 4 above the higher threshold, 3 and 2 below each, and the exact-threshold case matches the rule. Crossing a threshold lowers the maximum and healing cannot exceed it. A troop at 0 HP leaves the fight with the GM note. The AI never offers Charm or Demoralize against a troop, and does offer damaging and area options. A troop whose text cannot be read is left alone. Fixtures carry the live shape of actor HP and the troop trait as well as the compendium shape.

## Architecture impact

None expected: one small helper and edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
