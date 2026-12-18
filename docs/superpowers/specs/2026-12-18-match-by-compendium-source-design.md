# Matching creatures by compendium source (#2468)

Refs #2468, #1967, stays open as the tracker. Found by the ops-verifier's live check of #1967 and the reporter's read-only check of 18 NPC actors on 2026-12-12.

**Builds on:** `actorMatchesNames` and the `nameMatches` filter (`scripts/npc-ally-area-table.mjs`), the ally-area table `data/npc-ally-area-effects.json` (#1758, #1967).

## Live shape

`actor.slug` and `actor.system.slug` are null on all sampled NPCs. `actor._stats.compendiumSource` is set on all 18 (for example `Compendium.pf2e.pathfinder-monster-core.Actor.<16-character id>`, also `pathfinder-monster-core-2`) and is the same on the token's actor. `flags.core.sourceId` is not set on any of them.

## What the code does today

`actorMatchesNames` reads the actor's name, its slug and the last path segment of `_stats.compendiumSource`, and matches any of them against the entry's list by name or slug. The last segment of the live source is a pack id, so an id in an entry's list already matches a renamed creature (Commanding Shout's list carries `VUnzeDyz7gkJbS15` for the Gorumite Infantry for that reason). The gap is Chaotic Spawning's list, which names its swarms by name only. `nameMatches` has two users (Chaotic Spawning and Commanding Shout). The Queen's own ability is matched by item name and description hash, so a renamed Queen is already offered. The other prose entries the ticket names (Go Dark, Claim Wealth, Cloud of Giggles, Manipulate Flames) also match on the ability item's name and hash, never on the creature's name, so they are unaffected.

## Design

1. **Add the pack ids to Chaotic Spawning.** Its list gains the real pf2e 8.7.2 ids: `ksJuhQGIyTejZYWS` (Vescavor Swarm, Monster Core) and `Kz35FBcrdy5ej0Lr` (Damned Vescavor Swarm). The names stay as the last fallback, so a creature with no source still matches by name.
2. **A fallback to the other source fields.** `actorMatchesNames` also reads `flags.core.sourceId` when `_stats.compendiumSource` is missing (unset on all sampled actors, but a world imported another way may differ), and the token's actor's source the same way, each as a path's last segment.
3. **A table check.** The table validator warns at load about a `nameMatches` entry whose names are not accompanied by any pack id, and a test runs it over the shipped table so a future entry cannot repeat the gap. Commanding Shout is checked in the same pass.
4. **The comment is corrected.** The doc comment on `actorMatchesNames` says an id-form uuid "matches nothing"; it matches an id in the list.
5. **Left out.** Matching by traits, and any prose entry matched by item (already unaffected).

## Dependencies

#1967 and #1758's table (merged).

## Owner-review points

Reading the gap as the Chaotic Spawning list only, after checking every other entry, is this spec's finding rather than the ticket's assumption.

## Testing

A renamed Vescavor Swarm and Damned Vescavor Swarm with the live shape (`_stats.compendiumSource` of `Compendium.pf2e.pathfinder-monster-core.Actor.ksJuhQGIyTejZYWS`) is still buffed; one with only `flags.core.sourceId` is also buffed; a creature with no source still matches by name; a creature with a different id is not buffed; the validator flags a name-only list. Fixtures carry the live shape and the compendium name-form shape.

## Architecture impact

None.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
