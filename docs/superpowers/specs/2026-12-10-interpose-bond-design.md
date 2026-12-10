# Interpose on a bond record (#1673)

Refs #1673, stays open as the tracker. Capability ticket split from #1585 (`docs/superpowers/specs/2026-12-04-stateful-resource-screen-design.md`); touches #1590.

**Builds on:** #1858's requirement predicates (`npcSelfRequirementHolds`), `scripts/aura-source.mjs` (the stale-record cleanup pattern).

**Depends on:** #1759 (`docs/superpowers/specs/2026-12-10-single-ally-buffs-and-heals-design.md`) for the single-ally table (`allyEffectSingle`) and its "until the start of its next turn" handling.

## Scope

Interpose (Chakanaj, Tattoo Guardian, Thorn Guardian; 3 rows, 1 action): the guardian's host or ward gets a +2 circumstance bonus to AC until the start of the guardian's next turn, from the compendium "Effect: Interpose". The chakanaj requires being "Bonded with a Host"; the other two "Bonded with or adjacent to its ward". Each creature has a family around the bond that nothing models: Bond with Host or Ward (entering the host's space, occupying it and moving with it, and a constant spell while worn), Peel Away and Fly Free, and Retaliate. The module has no host or ward concept and no encounter generation pairs them.

Not built here, ticketed: the bond lifecycle abilities, and ward assignment in generated encounters.

## Approaches

1. **Interpose on a minimal, GM-settable bond record; lifecycle abilities ticketed (chosen).**
2. Build the full bond lifecycle here. Adds token co-location and moving with a host, touching pathfinding and placement, and makes Interpose wait on the largest part. Rejected.

## Design

1. **Bond record.** A flag on the guardian, `bond: { hostTokenId, state: "bonded" | "free" }`, the host being a token on the same scene. A GM sets it by hand, or a later ticket's Bond ability sets it. A record whose host token is gone reads as no bond and is cleaned, as `deployedAuraSource` does for a missing marker.
2. **Predicates.** `bondedWithHost` is true for a record in the "bonded" state. `bondedOrAdjacentToWard` is true when bonded, or when the record names a ward that is adjacent (one square, footprint-aware). With no record Interpose is not offered, since the module cannot tell who the ward is. Both join the #1858 predicate set.
3. **Interpose entries.** Three reviewed entries in #1759's `allyEffectSingle` table, pinned by `descriptionHash`, whose target is the record's host or ward and which apply the compendium effect. They reuse #1759's lifecycle: the effect lasts until the start of the guardian's next turn and is replaced if the same guardian uses Interpose again.
4. **Audit.** The three `statefulResource` rows move to modeled; Bond with Host or Ward, Peel Away, Fly Free and Retaliate stay listed as unmodeled.

## Testing

The bond record is read, cleaned when the host token is gone, and unreadable data is treated as no bond; `bondedWithHost` for each state and `bondedOrAdjacentToWard` for bonded, adjacent and not adjacent; Interpose is not offered with no record, targets the right creature, lasts until the guardian's next turn start, and a repeat use replaces it; the hash pins and audit fixtures pass.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

None.
