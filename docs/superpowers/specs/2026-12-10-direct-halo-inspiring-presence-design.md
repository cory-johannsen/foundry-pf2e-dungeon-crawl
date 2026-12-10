# Direct Halo: re-centre Inspiring Presence's +1 bonus on the halo (#1593)

Refs #1593, stays open as the tracker. Follow-up to #1078.

**Builds on:** #1078 (`scripts/aura-source.mjs`, the `direct-halo|empyreal-dragon` entry in `data/npc-prose-abilities.json`), #984 (`scripts/prose-zones.mjs`).

**Depends on:** #1762 (`docs/superpowers/specs/2026-12-10-npc-zone-and-area-abilities-design.md`) for the zone creature effect and its enter and exit sync.

## Scope

The empyreal dragon's Inspiring Presence is a 40-ft `Aura` rule element (predicate `not direct-halo`) applying "Effect: Inspiring Presence (Empyreal Dragon)" (+1 status bonus to saves and skill checks), excluding the dragon itself. Direct Halo sets the `direct-halo` roll option, which switches the native aura off, and places an `AmbientLight` marker at the chosen square; module aura consumers (Halo Pulse and the other area abilities) follow that point. The +1 bonus does not move, so while the halo is out nobody gets it. This spec makes the bonus follow the halo.

## Approaches

1. **The halo creates a zone that carries the Inspiring Presence effect, on #1762's zone effect (chosen).**
2. Apply the effect to nearby creatures at each turn start from the halo's point. Creatures moving in or out between turns get the bonus wrongly; the same gap #1762 rejected. Rejected.
3. Leave the bonus unmodeled. The ticket asks for it. Rejected.

## Design

1. **Halo zone.** The `deployAuraSource` step also creates a circular zone at the halo's square through `scripts/prose-zones.mjs`. The radius is read from the dragon's own Inspiring Presence item, as the halo's light already is. The zone is tagged to the dragon so it is removed with the halo.
2. **Zone effect.** The zone carries #1762's `effect` field: the compendium effect "Effect: Inspiring Presence (Empyreal Dragon)". Creatures inside get it, a creature that enters gets it, one that leaves loses it. The dragon is excluded from its own aura. The effect keeps its own traits (emotion, mental), so immunities to emotion effects still apply.
3. **Lifecycle.** The zone is removed when the halo is recalled (`recallAuraSource`), when the dragon is defeated or its token deleted, and at combat end, through the existing zone cleanup path. The native aura returns on recall as the `direct-halo` roll option clears. Removing the zone removes the effect from everyone, so no creature keeps the bonus twice.
4. **Limitations.** "The dragon can choose to exclude any creatures from the aura" is not modeled (the native aura does not model it either) and goes in the entry's `limitations`. The old limitation about the bonus not following the halo is removed.
5. **Entry.** The `direct-halo|empyreal-dragon` entry updates its `limitations` and `reviewer` text. Its `descriptionHash` pin is unchanged because the compendium text has not changed.

## Testing

The zone is created at the halo's square with the aura's radius; creatures inside get the effect and the dragon does not; a creature entering gets it and one leaving loses it; recall, defeat and combat end remove the zone and every effect; the native aura returns on recall; the hash pin and the audit fixture pass.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

None beyond #1762's world reload for the new zone behavior.
