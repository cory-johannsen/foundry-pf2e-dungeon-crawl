# Scent of Blood (#2260)

Refs #2260, stays open as the tracker. Left out of #1586 (`docs/superpowers/specs/2026-12-12-fanatical-frenzy-and-bullys-rage-design.md`). Texts are from pf2e 8.7.2 (Beast Eidolon, `pathfinder-npc-core/creature-companions/beast-eidolon.json`).

**Builds on:** the rage table (#1668, `scripts/npc-rage.mjs`, `data/npc-rage-abilities.json`) and its `LEFT_OUT_RAGE` list.

## Problem

Scent of Blood (Beast Eidolon, level 10, 1 action): "Requirements: a creature within the eidolon's scent range is taking bleed damage. The eidolon flies into a frenzy, gaining 10 temporary HP for 1 minute and a +4 status bonus to damage rolls with its unarmed attacks, but becomes Off-Guard. It can't voluntarily end the frenzy or start another frenzy while in the frenzy. The frenzy lasts for 1 minute, after which the eidolon is Fatigued for 1 minute." The stat block lists Scent as an imprecise sense at 30 feet. The rage table's requirement types are only `hasCondition` and `notHasCondition` on the creature itself, so the ability sits in `LEFT_OUT_RAGE`.

## Approaches

1. **A new `creatureBleedingNearby` requirement type reading the actor's own Scent range (chosen).**
2. A fixed 30-foot range. Wrong for any other creature with a different Scent range. Rejected.

## Design

1. **The entry.** A reviewed rage-table entry pinned by name and description hash; a changed text disables it. It leaves `LEFT_OUT_RAGE`. The cost is read from `system.actions.value`.
2. **The requirement.** A third rage requirement type, `creatureBleedingNearby`, true when any creature on the scene is taking bleed damage (a persistent-damage condition of the bleed type) and sits within the actor's own scent range. The range is read from the actor's Scent sense (30 feet here), measured edge to edge, with no line of effect needed since scent does not need sight.
3. **Who counts.** Any creature, as the text says: an enemy, an ally or the eidolon itself.
4. **The effect.** The rage table's existing machinery: 10 temporary HP for 1 minute, a +4 status bonus to damage rolls with unarmed attacks, Off-Guard, no second frenzy while one runs, and Fatigued for 1 minute when it ends. An actor with no readable Scent sense is not offered the ability and the audit says why.
5. **Display.** The card names the creature whose bleeding triggered it.
6. **Left out.** Other scent-based abilities and Scent as a general sense beyond reading its range; filed by the reporter if the owner wants them.

## Owner-review points

"Any creature" includes allies and the eidolon, as written. The plan checks the live shape of persistent bleed damage on a creature (an effect or a condition) and gives a fixture each way.

## Testing

Offered only with a creature taking bleed damage inside the actor's Scent range; not offered with none, with the bleeding creature out of range or with no Scent sense. The frenzy applies the temp HP, damage bonus and Off-Guard; no second frenzy while one runs; Fatigued follows after a minute. A changed text disables the entry. Fixtures carry the live shape of persistent damage and the actor's senses as well as the compendium shape.

## Architecture impact

None expected: edits to existing files and one table entry.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
