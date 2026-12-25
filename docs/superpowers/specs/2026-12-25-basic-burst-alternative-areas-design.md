# Basic-save bursts with more than one area (#3650)

Refs #3650, #3481, #3649, #3651, #3653, #3671. Date 2026-12-25.

## What the five texts are (pf2e 8.7.2)

| Text | What it is |
|---|---|
| Rain of Arrows (Archer Regiment, 2 actions) | Two alternatives: a 15-ft burst within 200 ft for 4d8, or a 10-ft burst within 100 ft for 6d8; both reduced by 5 ft at 2 segments. Reflex DC 29. |
| Tine and Tide (Tide Giant, 2 actions) | A 15-ft cone or a 5-ft burst within 100 ft, 9d8 bludgeoning; with the cloak of high tide active, a 30-ft cone or a 10-ft burst. |
| Reflective Arrows (Qadiran Camel Corps, 2 actions) | One 10-ft burst, 3d6; "In areas of bright light... the targets take a -1 circumstance penalty to the save." |
| Fire Shortbows! (Watchmage Squadron, 1 to 3 actions) | One burst; damage by actions spent: (1d6+3) piercing plus 1d6 force at 1, (3d6+6) plus 1d6 at 2, (4d6+6) plus 1d6 at 3. Once per round. |
| Windstorm (Blustering Gale, 2 actions) | One 10-ft burst, (3d8+10); a failure pushes 10 ft in any direction, a critical failure also knocks Prone; at 2 or fewer segments the area drops to 5 ft and the push to 5 ft. |

The burst family has one area per row. The core already places cones (`saveAreaFor`) and reads light (`lightAt`, `scripts/light-model.mjs`). The Tide Giant's cloak toggles at the start of each of the giant's turns and the module has no state for it.

## Design (owner approved 2026-12-25): three mechanisms, 2 rows now, 3 rows waiting

1. **`modes`: alternative areas in one row.** Each mode is `{ shape: "burst" | "cone", rangeFeet?, size: [{ feet, whenSegmentsAtMost? }], damage }`; the row's existing top-level fields become the single default mode. The offer emits one candidate per mode, each with its own best placement and a distinct summary ("15-ft burst, 4d8" / "10-ft burst, 6d8"), so the AI chooses as between any two actions. A cone mode has no range (it starts at the caster) and is placed with the core's `saveAreaFor`.
2. **`saveModifier` with a `when`.** Reflective Arrows: `{ value: -1, type: "circumstance", when: "targetInBrightLight" }`. The target's light level is read at its token with `lightAt`, and the penalty goes into that creature's save only. If the light cannot be read, no penalty applies (the smaller effect).
3. **`damageByActions`** for a variable-action ability: the offer emits one candidate per affordable cost (1 to 3) with that cost's damage lines.
4. **Rows now (2 texts):** Rain of Arrows (modes) and Reflective Arrows (the save modifier).
5. **Rows that wait (3 texts):**
   - **Tine and Tide:** cone-or-burst is covered here; the row waits on the cloak's state, which the module does not track (it toggles each giant turn). The reporter is asked to ticket tracking the Cloak of High Tide state; it is not guessed from turn parity.
   - **Fire Shortbows!:** `damageByActions` is covered here; the row waits on #3651 (two damage lines, no trait limit) and #3653 (once-per-round frequency).
   - **Windstorm:** waits on #3671's single-creature forced move for the push and on #3649's `riders` for Prone; the push distance shrinks on the same segment threshold.
6. **Audit:** `tools/audit-basic-burst-saves.mjs` gives the five texts their own reasons ("alternative areas (covered)", "needs cloak state", "needs frequency and two lines", "needs forced movement") instead of the one generic reason.

## Tests (live-shaped)

An unlinked Archer Regiment, Qadiran Camel Corps and Tide Giant from the real pack items, each with a hash-pinned row:

- Rain of Arrows offers two candidates with the right sizes and range; both shrink by 5 ft at 2 segments.
- A cone mode places from the caster.
- The -1 applies only to a target standing in bright light, and is absent in dim or unreadable light.
- A changed pack text disables the row.

## Architecture impact

`scripts/npc-basic-burst.mjs` and its executor gain `modes`, `saveModifier` and `damageByActions`, with the light read through `scripts/light-model.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
