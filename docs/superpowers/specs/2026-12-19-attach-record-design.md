# Attach record and the attached Blood Drain abilities (#2738)

Refs #2738, #2367, #2023, #1574. Builds on the grab record (`scripts/dungeon-strike-riders.mjs`: `readGrabs`, `recordGrab`, `clearGrab`, the `impaled` entry pattern), #2367's `scripts/until-healed.mjs` and `docs/superpowers/specs/2026-12-13-blood-drain-until-healed-design.md`, and `followSourceToken` in `scripts/prose-zones.mjs`.

## Problem

Attach is a text-only Strike effect (`attackEffects: ["attach"]`) and nothing records it, so the Blood Drain texts that require "attached to a creature" cannot read their requirement. The real texts (pf2e 8.7.2): "When [the creature] hits a target larger than itself, its legs attach it to that creature. This is similar to Grabbing the creature, but it moves with that creature rather than holding it in place. [It] is Off-Guard while attached. If [it] is killed or pushed away while attached to a creature it has drained blood from, that creature takes 1 bleed damage. Escaping the attach or removing [it] in other ways doesn't cause bleed damage." The Bee Borer differs: both it and the host are Off-Guard, it stays until the host dies or Escapes (DC 19), no bleed rule.

## Design

1. **Record.** An entry in the existing grab record with `attached: true` (as `impaled` is): attacher, host, limb, Escape DC where the text gives one, `drained: false`. It clears wherever a grab clears (Escape, either creature leaving or defeated, combat end).
2. **Setting.** A Strike carrying the `attach` effect that hits a target larger than the attacher sets it (the Giant Tick's "Strikes" is read as a hit). A creature has one attach at a time; a new record replaces the old.
3. **Host not held.** No Grabbed or Restrained condition; the host moves freely.
4. **Off-Guard.** The attacher gets a module-managed Off-Guard effect (the Bee Borer's host too), removed with the record.
5. **Moving with the host.** When the host's token moves the attacher is placed in a free adjacent square (the `followSourceToken` idea); with none free, the record stands and the GM gets a note.
6. **Escape.** The host's Escape works as for a grab through the existing path; the DC is the entry's own where the text names one (Bee Borer 19), otherwise as the existing machinery reads it. Escape causes no bleed.
7. **Bleed.** If `drained` is true and the attacher is killed or pushed away while attached, the host takes 1 bleed damage. Blood Drain, Drain Water and Drain Fat set `drained: true`.
8. **Abilities.** Reviewed entries pinned by `descriptionHash`: Blood Drain on Glass River Midge and Elite, Bloodseeker (four variants) and Giant Tick; Drain Water (Hyacinth Lamprey); Drain Fat (Bee Borer, living host needed). They use #2367's `untilHealed` Drained with a new requirement kind `attachedTo`, offered only while this creature's record names the target as host. Damage as each text states (1d4 untyped; Bee Borer 1d8+4), temporary HP where granted, Drained 1 until healed.
9. **Display.** The card names the attach, the Off-Guard and any bleed when it ends.
10. **Left out.** Attachers whose text differs, and attaching to a target not larger than the attacher.

## Owner-review points

The module places the attacher next to the host (the rules say only that it moves with it). The 1 bleed is flat bleed damage as the text's formula reads; the lamprey's label says "1 persistent bleed" and the plan records which the pack formula yields.

## Testing

A hit on a larger target sets the record, equal or smaller does not; Off-Guard follows the record; the Blood Drain abilities are offered only against the host; the attacher follows the host; Escape clears with no bleed; a drained attacher killed or pushed away deals 1 bleed, an undrained one none; one attach at a time; clearing when either leaves; a changed text disables its entry. Fixtures carry the live shape of the grab record, effect items and tokens as well as the compendium shape.

## Architecture impact

One new script for attach plus the entries; the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
