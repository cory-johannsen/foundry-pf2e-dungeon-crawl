# Swarming Bites for swarms, with Blood Drain and Suck Blood (#2799)

Refs #2799, #2370, #1574. Builds on the creature event log (`scripts/creature-events.mjs`), #1688's event-history table (`data/npc-event-history-abilities.json`, `docs/superpowers/plans/2026-12-12-suck-blood-and-feed.md`, which defers its Task 2 here), `scripts/afflictions.mjs` and `data/npc-afflictions.json`, #2367's `scripts/until-healed.mjs`, and the area helpers in `scripts/combat-leaves-2.mjs` (`creaturesInShapeAt`).

## Problem

Swarming Bites is not a breath weapon (no `@Template`), so the AI never offers it, and the follow-ups that trigger from it cannot fire. Texts (pf2e 8.7.2):

- **Mandragora Swarm, Swarming Bites:** "Each enemy in the swarm's space takes 7d8 piercing damage (basic Reflex DC 40) and is exposed to mandragora swarm venom. A successful save negates the poison exposure."
- **Mandragora Swarm, Blood Drain** (free action): "Trigger: an enemy takes damage from the mandragora swarm's Swarming Bites action. The swarm drains blood from the creature, dealing 9d6 untyped damage. If the creature is a demon, fey, or sorcerer, the mandragora gains temporary Hit Points equal to the damage dealt. A creature that has its blood drained by a mandragora is Drained 2 until it receives healing of any kind or amount."
- **Flea Swarm, Swarming Bites:** "Each enemy in the swarm's space takes (2d4+7) piercing damage and must attempt a basic Reflex save (DC 22). A creature that fails its save is exposed to flea fever."
- **Flea Swarm, Suck Blood:** "Requirements: the flea swarm's last action was Swarming Bites, and it dealt damage to at least one enemy. The flea swarm drinks the creatures' blood. Each victim becomes Drained 1 and the swarm regains 3 HP for each victim drained."

## Design

1. **Swarming Bites executor.** A reviewed entry pinned by `descriptionHash` and action cost, offered as a 1-action area ability. Its area is "each enemy in the swarm's space": the squares the swarm's token covers, with no template, through a new own-footprint shape in the area helpers. Each enemy in the footprint rolls the entry's save and takes the damage as a basic save; a reviewed rider then applies. The damaged creatures are written to the creature event log (`damagedIds`) for the follow-ups.
2. **Mandragora Swarm.** Swarming Bites 7d8 piercing, basic Reflex DC 40; a success or critical success negates the exposure, a failure or critical failure exposes the creature to mandragora swarm venom. A new reviewed affliction entry (Fortitude DC 40, maximum 6 rounds): stage 1, 4d6 poison and Stupefied 1 for 1 round; stage 2, 4d6 poison, Confused and Stupefied 1 for 1 round; stage 3, 6d6 poison, Confused and Stupefied 1 for 1 round.
3. **Mandragora Swarm Blood Drain** (free action). Triggered by an enemy taking damage from this swarm's Swarming Bites, read from the event log for each damaged creature. 9d6 untyped, no save. Temporary HP equal to the damage if the victim is a demon, fey or sorcerer. Drained 2 until healed (#2367). It fires once per enemy damaged; a creature that took no damage triggers nothing.
4. **Flea Swarm.** Swarming Bites (2d4+7) piercing, basic Reflex DC 22; a failure or critical failure exposes the creature to flea fever, a new reviewed affliction entry (Fortitude DC 19): stage 1 Drained 1 for 1d4 hours, stage 2 Drained 1 and Sickened 1 for 1 day, stage 3 Drained 2 and Sickened 1 for 1 day, stage 4 Drained 3 and Sickened 1 for 1 day, stage 5 dead. That its Drained can't be reduced or recovered naturally until cured is a card note. **Suck Blood** follows the existing plan: an event-history entry requiring `{ type: "lastActionWas", name: "Swarming Bites", damaged: true }`, each damaged victim Drained 1 and the swarm regains 3 HP per victim, with that plan's two schema extensions (the heal's temporary-HP fields optional together, and a rider with `targets: "damaged"`).
5. **Display.** The cards name the creatures in the footprint, the saves, the exposure and the drain.
6. **Left out.** The other swarms' Swarming Bites rows (about thirty distinct texts, each with its own rider), added as reviewed rows later; the reporter is asked for a ticket. Swarms are excluded from generated encounters, so this matters only when a GM places one.

## Owner-review points

"The swarm's space" is the squares under its token; a creature sharing them is hit. Blood Drain fires once per enemy damaged (a free action with an enemy-triggered trigger and no frequency limit).

## Testing

An enemy in the footprint rolls and one outside does not; each save degree applies the right damage and the exposure follows the failure, a success negating the Mandragora exposure. Blood Drain triggers once per damaged enemy and not for an undamaged one; temporary HP only against a demon, fey or sorcerer; Drained 2 until healed. Suck Blood drains each damaged victim by 1 and heals 3 per victim, not offered when no enemy was damaged. Both afflictions follow their stage tables. A changed text disables its entry. Fixtures carry the live shape of the swarm token's footprint, the event log and the affliction marker as well as the compendium shape.

## Architecture impact

A new shape in the area helpers and new table entries; the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
