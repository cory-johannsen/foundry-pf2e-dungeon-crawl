# Heals gated by a scene object, a location or a creature counter (#1935)

Refs #1935, stays open as the tracker. Split from #1744 (self effects gated by an item, a check or the scene).

**Builds on:** #1843's Region-behavior pattern (`docs/superpowers/specs/2026-12-10-forbidden-zones-design.md`), #1817's world-time records (`docs/superpowers/specs/2026-12-11-post-save-immunity-actor-record-design.md`), the closed requirement-predicate set `npcSelfRequirementHolds` and the NPC self-heal path `applyNpcSelfHeal` in `scripts/dungeon-combat.mjs`.

## Scope

Three self-heals whose real texts need something the module does not model:

- **Dunk in Wax** (Scented Candle Homunculus, 2 move actions): "adjacent to the large wax cauldron" (from the one-shot A Fistful of Flowers) heals 2d6, no use limit.
- **Absorb the Bloom** (Bloom Cultist, 1 action): "places a hand against the wall or floor in the Cradle of Lamashtu" heals 4d6 and then "can't Absorb the Bloom for 24 hours".
- **Consume Berries** (Drainberry Bush, 1 action): heals 2d8+10 from "one cluster of blood berries" and that cluster dies. This is not a scene object: the bush's own Blood Berries ability says it carries `1d6+3` clusters when encountered, each lasting a day.

## Approaches

1. **A labelled Region for objects and locations, a creature counter for the berries, a world-time record for the lockout (chosen).**
2. A token or tile flag for the marker. Marks one cell well but needs a new editing control, and a Region already handles "adjacent" and room-sized locations. Rejected.

## Design

1. **Scene marker.** A new "Scene marker" Region behavior with one text field, the marker slug (for example `wax-cauldron`, `cradle-of-lamashtu`). The GM draws a normal Foundry Region over the object or room and gives it the behavior; markers are per scene and export with the scene. It is registered alongside the existing Terrain behavior, with lang strings.
2. **Location check.** A new requirement predicate `inMarker: <slug>` in the closed `npcSelfRequirementHolds` set. It holds when the creature's token is inside a Region carrying that slug. For Dunk in Wax, "adjacent" holds when the creature is inside or in a cell touching the Region, so the GM draws it around the cauldron. If the scene has no Region with the slug, the ability is not offered, and the AI log and a one-line GM note say which marker it needs.
3. **The entries (reviewed table, pinned by `descriptionHash`).** Dunk in Wax: 2 actions, requires `inMarker: wax-cauldron` (adjacent), heals 2d6, no use limit. Absorb the Bloom: 1 action, requires `inMarker: cradle-of-lamashtu`, heals 4d6, then sets a 24-hour lockout on the creature, a world-time expiry stored on the actor like #1817's, so it survives combat deletion; the ability is not offered inside the window. Consume Berries: 1 action, heals 2d8+10 (vitality healing, as the text says) and spends one berry cluster.
4. **Berry counter.** A per-creature counter stored as an actor flag. The first time the AI considers Consume Berries the module rolls the bush's own `1d6+3` (read from its Blood Berries item and pinned in the table) and stores it; each use reduces it by one; at zero the ability is not offered.
5. **Left out, ticketed.** Berry growth from Drain Blood and the one-day expiry of a cluster, and players consuming berries (the Blood Berries ability's own healing property).

## Error handling and edge cases

A marker slug the scene lacks means not offered, never a guessed location. A counter that cannot be read counts as zero. A failed lockout write is logged and does not block the heal.

## Testing

The Region behavior stores and reads a slug; `inMarker` holds inside a matching Region and for a cell touching it (Dunk in Wax only) and not outside or with no Region; the Dunk in Wax and Absorb the Bloom entries heal the right dice; the lockout blocks a second use within 24 hours of world time and allows it after, with no combat; the berry counter rolls once, decrements per use and blocks at zero; the hash pins and the audit fixture.

## Architecture impact

One new Region behavior and one predicate in existing files; the plan runs `update-architecture-docs` if a new file is added.

## Deployment impact

`scripts/`, `lang/` and `data/` change, so a world reload after the update; no restart. Scenes need their marker Regions drawn by the GM.
