# Punishing Momentum and Shoving Shield Wall (#1864)

Refs #1864, stays open as the tracker. Deferred from #1385 (carry mechanism).

**Builds on:** #1385's carry (`scripts/npc-carry.mjs`, `data/npc-carry-abilities.json`, the carry block on the grab record), #1862's rider block (`docs/superpowers/specs/2026-12-12-rough-rampage-carry-rider-design.md`), #1388's path-damage walk (Dance of Burning War) and #1688's event log (`scripts/creature-events.mjs`). Texts are from pf2e 8.7.2.

## The abilities

- **Punishing Momentum** (Bloom Wyvern, Minognos-Ushad, Bloodwing; one text, pronouns aside): "Requirements The wyvern Grabbed a creature this turn using Powerful Dive. The wyvern can Fly at half Speed while holding the creature in its claws, carrying that creature along with it and dropping it at the end of its movement. Alternatively, the wyvern can Strike the creature with its stinger with a +2 circumstance bonus."
- **Shoving Shield Wall** (Arboreal Copse, a troop, 2 actions): "The arboreal copse Strides. All enemies whose square the copse begins in or passes through during their movement take 5d6 bludgeoning damage (Fortitude DC 25, basic). On a failed saving throw, the arboreal copse carries the creature along on their shields, moving them in the same distance and direction for the rest of their Stride."
- **Treasure Dive** (Distracted Zaluraak, Fortune Archdragon): needs the dragon adjacent to its hoard and not covered in riches, then a Stride or Burrow through the hoard that regains a spontaneous spell slot, passes through creatures and pushes each in the path 10 ft (20 ft and Prone on a critical failure) on a failed Reflex save.

## Approaches

1. **Model Punishing Momentum and Shoving Shield Wall; ticket Treasure Dive (chosen).** The first two reduce to the carry plus a drop, and a path walk plus a carry on failure. Treasure Dive needs a hoard concept, a spell-slot regain and a push along the path, none of which the module has.
2. Model all three. Treasure Dive alone needs three new mechanisms and would be split into its own tickets first. Rejected.

## Design

1. **Punishing Momentum.**
   - **Requirement:** the creature Grabbed a creature this turn using Powerful Dive, read from the event log (an event of that ability this turn, against a creature still grabbed by this creature). A missing or unreadable log fails closed.
   - **Carry option:** Fly at half Speed carrying that creature, using the #1385 carry block with `speedFraction: 0.5` and a new `dropAtEnd: true` on the row. At the end of the movement the carry block ends, the grab ends and the creature lands at the carrier's destination. A drop from height uses #1868's fall damage once that lands; until then it lands without fall damage, and the spec records that as a limit.
   - **Strike option:** a stinger Strike against that creature with a +2 circumstance bonus, using the Stride-and-Strike plan's bonus field. It is offered with the Fly option, since the text says "alternatively".
2. **Shoving Shield Wall.** The copse Strides. Path damage is #1388's walk with the row's dice and save. A failed save marks the creature carried for the rest of the Stride, using the #1385 carry block with no grab condition (a `carryOnFailure` flag on the row), released at the end of the Stride at its destination. Troop segments (HP thresholds and troop movement) are not modelled here, as in the other troop abilities.
3. **Treasure Dive stays out.** One follow-up ticket lists the three pieces.
4. **Table rows.** Each is pinned by `descriptionHash` (Punishing Momentum has three texts; Shoving Shield Wall has one). The carry-slice fixture's excluded list loses the Punishing Momentum row.

## Testing

The Fly option is offered only with the Powerful Dive grab this turn, not otherwise or with a failing log; the carry moves at half Speed and the creature lands at the destination with the grab removed; the Strike option applies +2; Shoving Shield Wall rolls one basic Fortitude save per enemy along the path with 5d6; a failed save carries the creature for the rest of the Stride and a success does not; creatures not in the path are untouched; the carry ends at the end of the Stride; the table validates with the new fields and rejects malformed ones; the existing carry and path-damage tests still pass. After merge the ticket goes to `verification`: a live Bloom Wyvern with a Powerful Dive grab and a Punishing Momentum carry, and an Arboreal Copse Shoving Shield Wall across two enemies.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
