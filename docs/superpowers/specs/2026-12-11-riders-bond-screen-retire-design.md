# Retire the Rider's Bond screen entry (#2081)

Refs #2081, stays open as the tracker. Split from #1909 (regenerating audit fixtures from pf2e 8.7.2); blocks #1909's regeneration of the prose and prose long-tail fixtures.

**Depends on:** `SENSE_SCREEN` in `tools/audit-prose-long-tail.mjs`, `tests/audit-prose-long-tail.test.mjs`, `tests/npc-prose-coverage.test.mjs`.

## Finding

On pf2e 8.7.2 the Rider's Bond (Thrasfyr) row leaves the prose inventory. The cause is not the text rewording ("the rider" to "them", "distance and direction" reordered): Thrasfyr lives only in the Pathfinder Feybound adventure bestiary on 8.7.2, and the prose audit scans only Bestiary 1-3 and Monster Core 1-2. The creature falls out of the scanned set, so re-keying the entry to a new hash would not help: the row would still be missing and the stale-key test would still fail.

Regenerating the two prose fixtures also removes 12 rows that later tickets now model (Consume Flesh, Change Shape, Deceptive Reposition, Flight Commander of Dis, Furious Fusillade, Manifest Shawl, Play the Pipes, Ritual Gate, Sugar Rush and others) and adds four, including Arc Lightning.

## Approaches

1. **Retire the entry (chosen).**
2. Re-key to the new hash. The row is not in the inventory, so the stale-key test keeps failing. Rejected.
3. Widen the scanned books to include Feybound. A scope change to the whole audit with many new rows. Rejected here; a separate ticket if wanted.

## Design

1. **The entry.** Remove the `Rider's Bond:1b65d95111991f` key from `SENSE_SCREEN` (13 entries become 12) and update the entry-count test and its per-ticket counts in `tests/audit-prose-long-tail.test.mjs`.
2. **The counts (owner-approved).** The three constants in `tests/npc-prose-coverage.test.mjs` move from 199/219/154 to 190/209/146, and the unmodeled count from 177 to 168 (the ticket said 178 to 169; #1591 moved the baseline by one before this spec was written, the nine-row drop is unchanged and was re-measured on current main). This covers all 12 removed rows, not only Rider's Bond, since the regeneration produces them together.
3. **No ticket for the mount half.** The old reason note ("mount acts on the rider's initiative") is in neither version of the text, and the creature is out of the audited books. Auditing Feybound would be a new scope ticket.
4. **Fixtures.** This spec does not regenerate them. After #2081 and #2082 both land, a worker regenerates the prose, prose long-tail and transformation fixtures from pf2e 8.7.2 as #1909's plan says, in the same PR as the table change and count constants, so CI never sees one without the other.

## Testing

The stale-key test passes with 12 entries; the coverage constants match the regenerated fixtures; the "every previously sense-class row has a ticket or unmodeledReason" test passes with no row left unscreened.

## Architecture impact

None.

## Deployment impact

None (`tools/` and `tests/` only).
