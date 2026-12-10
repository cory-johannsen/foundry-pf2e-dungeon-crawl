# Drench single-square variants: Water Wisp and Weak Water Wisp (#1592)

Refs #1592, stays open as the tracker. Follow-up to #1078 (`docs/superpowers/specs/2026-10-09-ai-npc-prose-abilities-design.md`).

**Builds on:** #1078 (`extinguishFires`, `scripts/fire-sources.mjs`, the six existing `drench|*` entries in `data/npc-prose-abilities.json`).

## Scope

The Water Wisp and Weak Water Wisp texts: "The wisp puts out all fires in a single 5-foot square. They extinguish non-magical fire of that size or smaller automatically and attempt to counteract magical fires (counteract modifier +6)." The six emanation variants (water mephit, water scamp, living waterfall, Muraxi, tidal master, elemental tsunami) already have entries and are unchanged.

## Approaches

1. **A `squareFeet` range of 5 ft on `extinguishFires`, one candidate per legal square (chosen).**
2. Unlimited range within line of sight. The text does not say so, and the sibling Water Scamp (Bestiary Battles) says "within 5 feet". Rejected.
3. Model the wisp as a 5-ft emanation. An emanation covers the wisp's whole neighbourhood, not a single square. Rejected.

## Design

1. **`squareFeet`.** The `extinguishFires` step (`scripts/npc-prose-table.mjs`, `scripts/npc-prose-execute.mjs`) gains an optional `squareFeet` range, mutually exclusive with `radiusFeet`. The validator rejects both together and any value other than 5.
2. **Candidates.** One candidate per legal square: the wisp's own square and every square within 5 ft that holds a lit fire from the scene fire registry. Ranked by the number of fires; if no square has a fire, the ability is not offered, as for the emanation variants.
3. **Resolution.** Each fire in the chosen square is handled as today: non-magical fires go out automatically, magical fires get the counteract check at the item's stated modifier (+6) with the rank from the fire's registry record. Report text, announcement and action-spent rules are unchanged.
4. **Oversized fires.** "Non-magical fire of that size or smaller" means a larger non-magical fire is not extinguished. The plan checks whether the registry records a fire's extent. If it does, such fires are skipped with a note; if not, every registry fire counts as one square and the entry's `limitations` says so.
5. **Entries.** `drench|water-wisp` and `drench|weak-water-wisp`, each pinned by its own `descriptionHash` (the wording differs slightly).
6. **Audit.** The prose audit fixtures show both wisps as modeled.

## Testing

The validator accepts `squareFeet: 5` and rejects both fields together or another value. Candidates: the wisp's own square, each adjacent square with a fire, a square without fires, none offered when nothing burns. Resolution: a non-magical fire, a magical fire (counteract), an oversized non-magical fire if the registry has extents, and the six existing entries unchanged. The hash pins and the audit fixtures pass.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

None.
