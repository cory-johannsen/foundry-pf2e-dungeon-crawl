# Smothering Grasp (#2371)

Refs #2371, #2023, #1684, stays open as the tracker. Left out of #2023 (`docs/superpowers/specs/2026-12-12-grab-save-drain-design.md`). Text is from pf2e 8.7.2 (Omox Slime Pool, level 17, 1 action).

**Builds on:** #2023's grab-save table, the breath machinery in `scripts/save-outcome-effects.mjs` (`createRemainingAir` with `whileGrabbed`, `startSuffocating`) and the `whileGrabbed` check in `scripts/save-outcome-hooks.mjs`.

## Problem

Smothering Grasp: "Requirements The omox slime pool has a creature Grabbed or Restrained. Effect Omox slime flows onto the creature, completely covering it. The creature must then succeed at a Fortitude DC 38 save or it becomes Blinded and must hold its breath or begin suffocating. These effects last as long as the omoxes have the creature grabbed or restrained." The text links the system's `Effect: Remaining Air`. It was left out of #2023 because it needed the breath machinery checked.

## Approaches

The breath machinery already covers most of it, so there is one sensible way: a reviewed entry in the grab-save table that applies Blinded and the breath effects, tied to the hold.

## Design

1. **One reviewed entry**, pinned by `descriptionHash`, in #2023's grab-save table.
2. **The save.** Fortitude DC 38, not a basic save. A success changes nothing. A failure or critical failure applies both effects below, since the text gives no worse outcome for a critical failure.
3. **Blinded.** A module-managed effect that grants Blinded and carries the `whileGrabbed` flag the breath effects already use. It is removed when the creature is no longer Grabbed or Restrained, through the check in `save-outcome-hooks.mjs` that already ends a `whileGrabbed` effect. That check is wired only for the breath effects today; the plan extends it to this effect.
4. **Holding breath or suffocating.** The creature holds its breath through `createRemainingAir` with `whileGrabbed: true`, creating the system's own `Effect: Remaining Air` at `5 + Constitution modifier` rounds. When it runs out, `startSuffocating` takes over as for other abilities (Unconscious, then the escalating Fortitude check at each turn end). A creature that does not breathe is unaffected by the breath half but is still Blinded. A creature that already tracks its air keeps its counter.
5. **When the hold ends.** Both effects end at once when the creature stops being Grabbed or Restrained, as the text says, through the existing `whileGrabbed` check. Suffocation already started ends with the hold, as for other grab-based breath effects.
6. **The AI.** Offered when the omox has a creature Grabbed or Restrained that is not already Blinded by this ability.
7. **Display.** The card names the save, the Blinded and the air count.
8. **Left out.** The plural "omoxes" (the effect lasting while any omox holds the creature) beyond the single grabber record, which depends on #1917's several-captive model.

## Owner-review points

Reading "hold its breath or begin suffocating" as holding first and suffocating when the air runs out is this spec's reading of the breath rules. Treating a critical failure like a failure is this spec's reading, because the text has no degree split.

## Testing

The entry is offered only with a creature Grabbed or Restrained and a changed text disables it. A success applies nothing; a failure and a critical failure apply Blinded and Remaining Air; running out of air starts suffocation; releasing the creature removes Blinded, Remaining Air and suffocation. A creature that does not breathe is Blinded only. A creature already tracking air keeps its counter. The audit row moves to offered. Fixtures carry the live shape of the Remaining Air effect's flags and badge and of the grabbed or restrained conditions as well as the compendium shape.

## Architecture impact

None expected: edits to existing files and data.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
