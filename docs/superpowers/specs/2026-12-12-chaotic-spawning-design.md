# AI NPC swarm buffs: Chaotic Spawning (#1967)

Refs #1967, stays open as the tracker. Split from #1762. Tracker: #1590.

**Builds on:** #1758's ally-area table (`scripts/npc-ally-area-table.mjs`, `scripts/npc-ally-area-apply.mjs`, `data/npc-ally-area-effects.json`) and #978's restricted extra actions (`extraActions` with `restrictTo` in `scripts/agent-candidates.mjs` and `scripts/dungeon-combat.mjs`). Texts are from pf2e 8.7.2.

## The ability

Chaotic Spawning (Vescavor Queen, 3 actions): "The vescavor queen strengthens her swarms. All vescavor swarms within 100 feet become Huge and Quickened for 1 minute. Vescavor swarms can only use the extra action each round for the Ravenous Bites action." The pack's "Effect: Chaotic Spawning" is a `CreatureSize` rule (Huge) plus an in-memory Quickened condition for 1 minute. Ravenous Bites (Vescavor Swarm, Damned Vescavor Swarm) is a 1-action area attack on each enemy in the swarm's space.

## Approaches

One sensible way: a reviewed entry on #1758's table that applies the pack's own effect, with the extra-action restriction extended to named actions. Typing the size and Quickened by hand would duplicate the pack's effect.

## Design

1. **One reviewed entry** (Vescavor Queen, pinned by `descriptionHash`): `ally-area|chaotic-spawning`, 100 feet, the queen not included, applying the pack's "Effect: Chaotic Spawning". The size change and the Quickened condition come from the system's effect and are never typed by hand.
2. **Which creatures.** The table's filters have no name match, and both swarms share the generic `swarm` trait with non-vescavor swarms. The table gets one new filter `nameMatches` with the reviewed list Vescavor Swarm and Damned Vescavor Swarm, validated like the other filters.
3. **The extra-action restriction.** #978's restricted extra actions restrict only by kind (Strike or Stride). A new field `restrictToActions: ["Ravenous Bites"]` allows a named 1-action ability. The restricted extra action is seeded at the start of a swarm's turn while it carries the effect and lapses at the end of that turn, like the existing ones. `extraActionPermits` accepts a named cost-1 candidate whose name is on the list.
4. **Size.** The `CreatureSize` rule resizes the swarm's token, so its footprint and the space of Ravenous Bites grow with it. The plan confirms the module's footprint and path code read the new size (**owner-review point**); if they do not, the entry stays off and the audit says why.
5. **When it is used.** The AI offers it only when at least one vescavor swarm is within 100 feet and not already affected, so a repeat use is not wasted.
6. **Left out.** Nothing is dropped by this spec.

## Testing

The new `nameMatches` filter validates and matches only the two swarm names; a changed text disables the entry. The effect is applied to swarms within 100 feet, not to other swarms, and expires after 1 minute. A quickened swarm's extra action permits Ravenous Bites and nothing else, and lapses at the end of the turn. Nothing is offered with no unaffected swarm in range. The audit row moves to offered. After merge the ticket goes to `verification`: a live Vescavor Queen using Chaotic Spawning, the swarms growing to Huge, and one swarm using its extra action for Ravenous Bites.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
