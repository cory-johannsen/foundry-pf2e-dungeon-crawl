# Drainberry Bush berries and Strangleroot blood engorged (#2746)

Refs #2746, #2369, #2023, #1935, #1574. Builds on #1935's berry counter and Consume Berries (`docs/superpowers/specs/2026-12-11-scene-gated-heals-design.md`, `data/npc-own-state-abilities.json`), #2369's variants (`scripts/npc-drain-variants-apply.mjs`), `scripts/iwr-adjustments.mjs`, #2367's `scripts/until-healed.mjs` effect pattern.

## Problem

#2369 left three riders as GM notes because it read the texts as silent. The real texts (pf2e 8.7.2) are not:

- **Blood Berries** (Drainberry Bush): "Each cluster of berries lasts for 1 day, and a drainberry bush typically has 1d6+3 clusters when encountered. When consumed, a cluster restores (2d8+10) Hit Points." Drain Blood: "For every creature damaged this way, a cluster of blood berries immediately grows along the bush's branches."
- **Blood Engorged** (Strangleroot): "When the strangleroot uses Drain Blood, it becomes blood engorged for 1 hour or until it uses Blood Spray, whichever comes first. While blood engorged, the strangleroot turns red and loses its immunity to bleed damage."
- **Blood Spray**: "Requirements: the strangleroot is blood engorged. ... sprays sap-poisoned blood in a 20-foot emanation. Each creature in the emanation takes 6d10 poison damage with a basic Reflex save (DC 25). Afterward, the strangleroot is no longer blood engorged." (2 actions.)
- **Strangleroot Drain Blood**: "A creature's drained condition decreases by 1 per hour."

No owner ruling is needed: the rules as written answer each.

## Design

1. **Berry clusters with expiry.** #1935's counter becomes a list of cluster expiry times in world time. On first use the starting 1d6+3 clusters are stamped to expire one day later; an existing numeric counter is read as that many clusters stamped from the first read. Consume Berries uses the oldest live cluster; expired clusters are dropped.
2. **Growth.** On the bush's Drain Blood, each creature that actually takes damage adds one cluster lasting one day; a creature that saves and takes no damage adds none. The berries GM note is removed.
3. **Blood Engorged.** On the strangleroot's Drain Blood it gets a module-managed effect lasting 1 hour of world time that removes its bleed immunity while it exists (through the IWR adjustments machinery). It is deleted on Blood Spray, on expiry and at combat end. The engorged GM note is removed.
4. **Blood Spray.** A reviewed entry pinned by `descriptionHash` and action cost, offered only while the Blood Engorged effect exists: 2 actions, 20-foot emanation, 6d10 poison, basic Reflex DC 25 through the existing area-save path. It always ends the engorged state, even if no creature is caught.
5. **Hourly Drained decrease.** The Drained applied by the strangleroot's Drain Blood is a flagged effect carrying `decayHourly`: on the world-time hour tick it falls by 1 and is removed at 0. A rise to Drained 5 still kills. Only Drained this ability applied decays; other sources are untouched.
6. **Display.** The cards name the new cluster count, the engorged state and its end, and the decay.
7. **Left out.** Players plucking and consuming berries (the Blood Berries ability's own rule) stay with the GM.

## Owner-review points

Existing Consume Berries counters are migrated by stamping from the first read. The hourly decrease is applied only to the Drained this ability gave; the text could be read as covering any of that creature's Drained.

## Testing

The bush gains one cluster per creature actually damaged and none for a creature taking no damage; clusters expire a day later; Consume Berries uses the oldest live cluster and is not offered at zero; Drain Blood creates the 1-hour engorged effect, bleed immunity is removed while it lasts, and expiry and Blood Spray remove it; Blood Spray is offered only while engorged, applies 6d10 basic Reflex DC 25 in the 20 ft emanation and always ends the state; the strangleroot-applied Drained falls by 1 each hour and is removed at 0, other sources untouched. Fixtures carry the live shape of the actor flag, effect items and IWR data as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
