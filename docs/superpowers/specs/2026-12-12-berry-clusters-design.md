# Drainberry Bush berry growth and expiry (#2151)

Refs #2151, stays open as the tracker. Left out of #1935 (`docs/superpowers/specs/2026-12-11-scene-gated-heals-design.md`).

**Builds on:** #1935's `healCounters` (`scripts/npc-heal-records.mjs`: the bush's clusters, rolled once from 1d6+3), its Consume Berries entry in `data/npc-own-state-abilities.json`, and #1817's world-time records. Growth hooks into Drain Blood, which #2369 models.

## Problem

Blood Berries: draining blood grows berry clusters, each lasts 1 day, and a consumed cluster restores 2d8+10 Hit Points. Drain Blood: "For every creature damaged this way, a cluster of blood berries immediately grows along the bush's branches." #1935 models only the bush's own Consume Berries against an integer counter rolled once from 1d6+3. Not modelled: growth when Drain Blood feeds, the one-day expiry of a cluster, and players consuming berries.

## Approaches

1. **A list of cluster expiry times in world time, growth through a helper Drain Blood calls (chosen).**
2. Include players plucking and eating clusters. Needs a new player interaction; a much larger ticket. Rejected.
3. Growth only, no expiry. Contradicts "lasts for 1 day". Rejected.

## Design

1. **The counter.** The integer in `healCounters` becomes a list of cluster expiry times (world time), stored on the actor. Every read first drops expired clusters; the count is the length of what is left.
2. **Initial clusters.** The first time the module reads the bush it rolls its own `1d6+3` as #1935 does, each cluster expiring one day after that moment.
3. **Growth.** When a Drain Blood run damages N creatures, N clusters are added, each expiring one day after it grows. Growth belongs to Drain Blood's execution, built with #2369; this spec defines the call, `growBerries(actor, count)`. Until #2369 lands the clusters only expire and are consumed.
4. **Consuming.** Consume Berries removes the cluster that expires soonest, then heals 2d8+10 as today. With none left the ability is not offered.
5. **Migration.** An existing integer counter is read as that many clusters expiring one day after first read, and rewritten as a list on the next change.
6. **Left out.** Players plucking a cluster (unarmed Strike or Thievery check against the bush's AC) and eating one; filed by the reporter if the owner wants it.
7. **Verification.** After merge a live check that clusters count down with world time and Consume Berries stops when none are left; the ticket goes to `verification`.

## Owner-review points

World time (as the text says "1 day") rather than combat rounds, matching the module's other day-long records.

## Testing

First read rolls 1d6+3 clusters, each expiring a day later. Expired clusters drop from the count; Consume Berries removes the soonest-expiring and heals, and is not offered with none left. `growBerries` adds one per damaged creature with a one-day expiry. An integer counter migrates to a list. Fixtures carry the live shape of the actor flags and world time as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.
