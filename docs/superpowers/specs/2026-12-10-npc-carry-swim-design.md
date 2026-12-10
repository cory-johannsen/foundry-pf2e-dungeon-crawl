# Carrying a Grabbed Creature While Swimming (#1906)

Refs #1906, stays open as the tracker.

**Builds on:** #1385 (`docs/superpowers/specs/2026-12-09-npc-carry-grabbed-design.md`, merged as PR #1905), #1201 submerged regions (`scripts/submerged-regions.mjs`), #1095's air counter.

## Intent

A drthak, tylosaurus or shui gui that grabs a creature and swims off should take it along. Today a swim move releases the grab even though `data/npc-carry-abilities.json` already holds the swim entries.

## Goals, non-goals

- **Goals:** carry through a swim move for Drthak's Pull Under, Platecarpus and Tylosaurus's Aquatic Drag, Shui Gui's Drag Under, Old Thrasher's Into the Deep, and the swim part of the Slither items.
- **Non-goals:** Graem and Grinlowe's Pull Under (a maze spell, not a carry); drowning rules beyond #1201.

## Approaches

1. **Extend #1385's executor to the swim mode (chosen).** Every listed ability is "Swim, carrying the grabbed creature", so one design fits all.
2. Per-ability handlers. Duplicates the mechanism for no rules difference. Rejected.

## Design

1. **Executor.** `CARRY_MODE_OF` in `scripts/dungeon-combat.mjs` gains `swim: "swim"`. A swim move with a live grab goes through `carryAllowance(actor, grab, "swim")` as Stride and Fly do. The move is capped at the entry's `speedFraction` (0.5 for Pull Under, Aquatic Drag and Drag Under; 1 for Into the Deep). Slither entries (`mode: ["stride","swim"]`) carry on either move.
2. **Placement and elevation.** At the move's end the captive is placed in an open adjacent square with the #141 teleport write; with none open the grab releases and logs. The swim path is two-dimensional, so elevation is unchanged; the carry block's `restoreElevation` is recorded and restored as today.
3. **Breath (owner decision).** Left entirely to #1201. The captive's settled position inside a submerged region starts Remaining Air via the existing update hook; outside one, air resets. No new breath code; a test pins that a swim-carry placement triggers the reconcile.
4. **Conditions.** Each entry's `conditions` is respected. Drthak's text says Grabbed or Restrained; its entry is checked against that and corrected if the table says Grabbed only.
5. **Audit.** The prose audit marks the swim rows modeled, following #1385's pattern, with the fixture updated so a drifted description hash fails the test.
6. **Vocabulary.** The swim move entry for a carrier with a live grab is labelled "carrying X".

## Error handling

A drifted entry text, an unreadable size or a missing grab record means no carry and the grab releases as today.

## Testing

Swim move keeps the grab per entry; the speed cap (0.5 and 1); Slither on stride and swim; adjacent placement and the no-open-square fallback; the submerged reconcile fires; the Restrained condition on Pull Under; existing release tests unchanged for non-carriers.

## Architecture impact

None.

## Deployment impact

None.

## Left to the builder

The exact Drthak condition fix and the audit fixture regeneration.
