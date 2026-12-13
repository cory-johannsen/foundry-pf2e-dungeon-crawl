# Per-round single-ally entries keep a never-reset counter (#2725)

Single-ally table entries whose item has `frequency { max: 1, per: "round" }` keep the item's use counter, which pf2e never restores for a per-round frequency, so the ability is unusable after its first use. Fix: derive the module's one-round recharge (and drop the counter) from the item's own frequency in `descriptorFromSingleEntry`, so no entry can be forgotten. `onceEachRound` / `oncePerRound` stay valid.

- [x] 1. Read the real frequency of every entry; decide the fix surface (derivation).
- [x] 2. Write the failing tests (real offer path and real single-ally executor, plain and live-shaped), capture the red run.
- [x] 3. Derive per-round in `descriptorFromSingleEntry` (scripts/npc-ally-single-table.mjs).
- [x] 4. Update the expectations that pinned the bug (Word of Heroism, Raise Defenses descriptors).
- [x] 5. Mutation checks per wiring point.
- [x] 6. Run the related tests, the data-dir guard and the combat guards.
- [x] 7. Commit.
