# AI NPC abilities that counteract: Arcane Consumption, Inhale Light, Drain Light (#1956)

Refs #1956, stays open as the tracker. Split from #1761.

**Builds on:** `scripts/counteract.mjs` (`rollCounteract`, `counteractRank`, `parseCounteractStats`), #1078's fire and light source registry (`scripts/fire-sources.mjs`, `extinguish`), the counteract call in `scripts/npc-prose-execute.mjs` (`counteractFireSource`), and #1105's recorded counteract rank and DC on the effects it applies (Charm and Sleep markers, the curse panel). Texts are from pf2e 8.7.2.

## The abilities

- **Arcane Consumption** (Hexmoth +16, Hexworm +11; 1 action): "attempts to consume the magic of an adjacent magical effect or unattended magic item. It attempts a counteract check against the target with a +16 modifier. On a success, the magical effect ends. A magic item instead becomes a mundane item for 1 round. The hexmoth gains 2d8 healing Hit Points." The ticket names the Hexmoth only; the Hexworm has the same text with +11.
- **Inhale Light** (Torcheater; 1 action, or 2 for a source within 30 feet): "consume a source of light within its reach ... It automatically extinguishes a non-magical flame, and it attempts to counteract a magical fire or light effect at 2nd-rank with a counteract modifier of +8. If the torcheater successfully counteracts an effect, it gains a reach of 10 feet, a +5 foot status bonus to Speed, and fast healing 2 until the end of its next turn, plus an additional number of rounds equal to the counteracted effect's rank. During this time ... reducing its resistance to physical damage to 2."
- **Drain Light** (Shimmerthief; 2 actions): "targets a light source within 30 feet, then attempts to counteract it with a spell attack roll. If they succeed, the shimmerthief regains 2d8+10 Hit Points (4d8+20 on a critical success)."

## Approaches

1. **Counteract the scene's fire and light sources and recorded magical effects on creatures; leave the unattended magic item out (chosen).**
2. Fire and light sources only, ticketing Arcane Consumption whole. Rejected: recorded effects already carry the data it needs.

## Design

1. **Four reviewed entries**, pinned by `descriptionHash`, one per distinct text: Arcane Consumption (Hexmoth, +16), Arcane Consumption (Hexworm, +11), Inhale Light (+8, rank 2) and Drain Light (spell attack as the check).
2. **Inhale Light.** Targets a source in the #1078 registry in reach (within 30 feet for the 2-action version). A non-magical flame is extinguished automatically; a magical fire or light effect is counteracted at rank 2 with +8 through `rollCounteract`. On a success it applies the reach 10, +5 status Speed and fast healing 2 rider for the stated rounds, with its physical-damage resistance 2 while solid; the text's own heal is applied.
3. **Drain Light.** Targets a light source within 30 feet and rolls its spell attack as the counteract check against the source's recorded DC. A success heals 2d8+10 and a critical success 4d8+20.
4. **Arcane Consumption.** Targets a magical effect on an adjacent creature, only one whose counteract rank and DC the module recorded. It rolls the counteract check at the entry's modifier; on a success it ends the effect and heals 2d8.
5. **Unresolvable targets.** A source or effect with no known rank or DC is reported "counteract by hand" to the GM and nothing is applied. An entry is offered only when a target the module can resolve is in range, so the AI never spends the action on an unresolvable counteract.
6. **Left out, filed by the reporter.** The unattended magic item that becomes mundane for 1 round, because nothing models item magic.

## Testing

Inhale Light: a non-magical flame is extinguished automatically, a magical fire is counteracted by the roll and the success rider applies with the right durations. Drain Light: it heals on success and more on a critical success. Arcane Consumption: a recorded effect ends and heals, and an effect without a record is not offered. Nothing is offered when no valid target is in range. A changed text disables its entry. The audit rows move to offered. After merge the ticket goes to `verification`: a live Torcheater putting out a torch and then counteracting a magical light, and a Hexmoth ending a recorded effect.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
