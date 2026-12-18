# Burst shapes with no stated range (#2450)

Refs #2450, #1613, stays open as the tracker. Left out of #1613 batch 1 (PR #2444; plan `docs/superpowers/plans/2026-12-12-save-remainder-batch-1.md`). Texts are from pf2e 8.7.2.

**Builds on:** the parser in `scripts/npc-ability-parse.mjs` (the `@Template` shape handling and `FILTER_TRAITS`) and the reviewed override tables.

## Real texts

Stunning Screech (Vrock, once per minute, hash `14c00c9731c628`): each non-demon creature within a 30-foot burst, Fortitude DC 28, Stunned 2 on a failure and Stunned 3 on a critical failure. Otherworldly Laugh (Korred, three times per day, hash `0eb60f756183f9`): each non-fey creature within a 30-foot burst, Fortitude DC 21, Slowed 1 for 1 round on a failure or Stunned 1 on a critical failure. Derghodaemon's Stare (hash `0c65360b1386db`): a non-evil target, Will DC 32, Confused for 1 round (1 minute on a critical failure), immune for 10 minutes. The two bursts state a size ("distance:30") and no range.

## The current rule

A burst is offered only with a stated range ("centered on a point within N feet"), because a burst's centre must lie in range (the rules as written). A burst with no stated range is not offered.

## Design

1. **A missing range read as the burst's own size, per reviewed entry.** The text's only stated distance is the 30-foot burst. Each reviewed entry states the shape (`areaType: "burst"`, `distanceFeet: 30`, `rangeFeet: 30`), so the burst's centre can lie within 30 feet of the user. This is a reading, not a rule: it is recorded in each entry's limitations and flagged for the owner. The default pipeline is unchanged: a burst with no stated range and no reviewed entry is still not offered.
2. **The two entries**, pinned by `descriptionHash`: Stunning Screech (Vrock): non-demons, Fortitude DC 28, Stunned 2 on a failure and Stunned 3 on a critical failure, once per minute. Otherworldly Laugh (Korred): non-fey, Fortitude DC 21, Slowed 1 for 1 round on a failure or Stunned 1 on a critical failure, three times per day.
3. **A non-evil filter.** The target filter list (`FILTER_TRAITS`) gains `evil`, so "non-evil", "non-demon" and "non-fey" filter alike. The trait is read from the live traits Set; the plan checks the shape.
4. **Derghodaemon's Stare.** It states no range and no shape, so building it needs an invented range. It stays out of this spec; the reporter is asked for a ticket asking the owner to rule on its reach.
5. **Left out.** A general default range for every burst, and Derghodaemon's Stare.

## Dependencies

None beyond what is merged.

## Owner-review points

Reading the stated burst size as the range of the burst's centre for these two entries (a reviewed reading, not a rule), and deferring Derghodaemon's Stare.

## Testing

The two entries are offered with the burst centred within 30 feet and affect only creatures inside it that pass the filter; a burst text with no range and no entry is still not offered; the filter keeps evil and non-evil creatures apart. Fixtures carry the live traits Set as well as the compendium array.

## Architecture impact

None.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
