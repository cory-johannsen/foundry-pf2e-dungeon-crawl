# One shared extra action for overlapping Quickened sources (#2960)

Refs #2960, #2739, #1772, #1967. Date 2026-12-26. Its parent #2739 is built (PR #3051, live-verified).

## Rules text

Quickened (pf2e 8.7.2): "If you become quickened from multiple sources, you can use the extra action you've been granted for any single action allowed by any of the effects that made you quickened." One extra action; any one source's restriction may admit the action that spends it.

## The code today

- `seedRestrictedExtraActions` (`scripts/combat-leaves.mjs`) pushes one `{ count: 1, restrictTo, restrictToActions?, expiresAt }` entry per restricted-Quickened effect, so two effects give two extra actions.
- `extraActionPermits` (`scripts/agent-candidates.mjs`) checks `restrictTo` (the candidate's kind) and `restrictToActions` (its name); both must permit.
- The Chupacabra Suck Blood and Chupar entries are refused while the user is already quickened (the named limit from #2739, `scripts/quickened-minute.mjs`).

## Design (owner approved 2026-12-26)

1. **Merge at seeding.** All the seeds for a turn become one entry `{ count: 1, permits: [ { restrictTo, restrictToActions? }, ... ], expiresAt }`. `permits` is a list per source rather than a union of the two fields, because each source's two checks are an AND: a union of the fields would wrongly admit a Strike named by one source's `restrictToActions` through another source's `restrictTo`.
2. **`extraActionPermits` reads `permits` when present:** the extra action permits a candidate if any one source's own check permits it. An entry with no `permits` behaves exactly as today, so turn state stored mid-combat keeps working.
3. **A single source seeds byte-for-byte as today** (no `permits`), so existing effects change nothing.
4. **The merge lives in a new pure leaf `scripts/restricted-quickened-merge.mjs`** (`mergeExtraActionSeeds`, `permitsCandidate`), imported by both files, with no Foundry or combat import.
5. **Lifting the #2739 limit:** the Chupacabra entries are offered while the user carries another module-restricted Quickened. The "not again while quickened in this way" guard on its own effect stays, and the comment in `quickened-minute.mjs` stops calling it a named limit.
6. **Effects lapse independently:** seeding reads the effects present at each turn, so a source that ends drops out of the next merge.

## Left out (flagged for the owner)

A Quickened from a source the module does not seed (a real Haste on an NPC, which the AI turn loop does not read at all today) is still not modelled, so Suck Blood is still refused when only that kind is present. That is a separate gap for the reporter to file; it is not a stacking problem.

## Plan Task 1

Confirm the persisted turn state round-trips `permits` and that nothing else reads `extra.restrictTo` directly.

## Tests (live-shaped)

A combatant actor with real effect items (`itemTypes.effect`) carrying the `restrictedQuickened` flag, in a combat with a round and turn:

- two sources seed one entry with two permits;
- a Strike admitted only by source A and a Stride admitted only by source B both spend the single extra action, and a second action then costs a normal action;
- one source's name restriction does not leak into the other's kind check;
- a one-shot flag for another round is ignored;
- a single source produces today's exact entry;
- Suck Blood is offered with another module Quickened present and refused with its own.

## Architecture impact

A new leaf `scripts/restricted-quickened-merge.mjs` imported by `scripts/combat-leaves.mjs` and `scripts/agent-candidates.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code under `scripts/`).
