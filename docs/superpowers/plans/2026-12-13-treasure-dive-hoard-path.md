# Treasure Dive: the Stride must pass through the hoard (#2217)

Owner decision (b): "The dragon Strides or Burrows through their hoard" (pf2e 8.7.2 text; Requirements: adjacent to the hoard). The walked path must pass through the `hoard` Scene marker Region (some square of the path, the start included, inside it); it may end anywhere. Not offered when no reachable path crosses it.

- [x] Rebase onto main (resolutions kept both sides; architecture block regenerated) and re-run the branch tests
- [x] Red tests: tests/treasure-dive-path.test.mjs (path skirting, ahead, behind, retreat, edge square, walled in, far side of a wall, out of Speed, executor wiring)
- [x] `planHoardDiveMove` in scripts/treasure-dive.mjs; two wiring lines in `planNpcMove` / `computeNpcMoveEntries` (combat-leaves-4.mjs)
- [x] Architecture graph and prose refreshed
- [x] Mutation checks per wiring point; targeted related run
