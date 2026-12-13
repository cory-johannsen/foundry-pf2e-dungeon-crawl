# Blood Drain family: Drained until healed (#2367)

Refs #2367, #2023, #1684, stays open as the tracker. Left out of #2023 (`docs/superpowers/specs/2026-12-12-grab-save-drain-design.md`). Texts are from pf2e 8.7.2.

**Builds on:** #1684's drain machinery (`data/npc-drain-abilities.json`, `scripts/npc-drain.mjs`, `scripts/npc-drain-apply.mjs`, `drainStep`), the Fortitude basic-save pipeline, the reviewed-table pattern pinned by `descriptionHash`, and the `preUpdateActor`/`updateActor` stashed-HP pattern of `scripts/fated-duel-guards.mjs`.

## Problem

Every save-based or no-save Blood Drain text ends "Drained 1 until it receives any kind or amount of healing" (or a near wording). #1684's machinery raises Drained but nothing makes a condition end on healing, and the pf2e Drained condition has its own rules, so this rider must not reduce it on its own.

## Approaches

1. **A module-managed `untilHealed` effect removed on any HP increase (chosen).** One rule, reading data the module already hooks, exact on "any kind or amount".
2. Listen to the system's healing chat cards only. Smaller, but misses natural healing and any healing that posts no card. Rejected.

## Design

1. **Entries, one per distinct wording, pinned by `descriptionHash`.** The real wordings in 8.7.2: "until it receives any kind or amount of healing" (Giant Leech, both versions, with the Alchemy-Gorged Giant Leech; Mandragora; Giant Mosquito), "until it receives healing (of any kind or amount)" (Bloodseeker, Barbed Bloodseeker, Glass River Midge and Elite, Chupacabra, Bee Borer and others), "until it receives healing of any kind or amount" (Bruorsivi, Lesser Bruorsivi, Germinated, Void Zombie, Wraithvine Offshoot; Drained 2 for the Immense Mandragora and Mandragora Swarm) and "until it receives any type of healing" (Bloodsiphon). The plan reads each family's real text when it writes the entries; a creature in the ticket's list whose text cannot be matched stays out with its reason.
2. **The abilities.** Blood Drain (1 action; requires a creature Grabbed or Restrained, or attached where the text says so). Damage through the damage pipeline: a basic Fortitude save where the text has one, no save where it has none. A creature that takes any of the damage is Drained 1 (2 for the Immense Mandragora and Swarm). The Mandragora gains temporary HP equal to the damage for 1 minute only if the target is a demon, fey or sorcerer; the Giant Mosquito gains it always; the Giant Leech not at all.
3. **The until-healed effect.** The Drained is a module-managed effect carrying a flag `untilHealed` with the source creature and the value, not the plain condition. The `preUpdateActor`/`updateActor` pair removes every `untilHealed` effect on an actor when its HP rises, by any means (a spell, Battle Medicine, a potion, rest, any healing-from-damage effect). Temporary HP are not healing and do not count. A creature hit again while still drained gets nothing more, since the text sets a value and does not raise it.
4. **Other Drained.** The pf2e Drained condition's own rules are untouched. Another source of Drained keeps its own value, and the rider only ends the Drained it granted.
5. **The AI.** Offered when the requirement is met; a creature already carrying this rider from the same source is not drained again, so the AI prefers another action.
6. **Display.** The card names the damage, the Drained value, the temporary HP where the text grants them, and that it lasts until the target is healed.
7. **Left out.** Gnaw (Bergworm and Bergworm Tyrant: Clumsy 1 until healed) and the Unshadowed creatures (Stupefied 1 until healed to 150 HP or more), which share the idea but have a different condition or end. The reporter is asked for one ticket for them, since they reuse this rule.

## Owner-review points

Keying each distinct wording as its own entry, and counting any HP rise but not temporary HP as "any kind or amount of healing", are this spec's calls.

## Testing

Each entry is offered only against a target meeting its requirement and a changed text disables it. A save-based drain follows the basic save degrees and a no-save drain always damages; the target is Drained 1 (2 for the Immense Mandragora and Swarm) only if it took damage. The Mandragora's temporary HP depend on the target's type, the Mosquito's are unconditional and the Leech has none. Any HP rise ends the effect; temporary HP do not; a second hit does not raise it; another source's Drained is untouched. The audit rows move to offered. Fixtures carry the live shape of HP (value and temp) and of the effect as well as the compendium shape.

## Architecture impact

A new executor or table file likely: the plan updates the architecture docs.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
