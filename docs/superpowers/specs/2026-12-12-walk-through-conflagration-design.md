# Walk Through the Conflagration (#2168)

Refs #2168, stays open as the tracker. Left out of #1857 (`docs/superpowers/specs/2026-12-11-kineticist-impulse-state-audit-design.md`).

**Builds on:** the AI teleport plan (`plan.kind === "teleport"`, #1743: reviewed teleport entries with extras, `teleportOptions`, the executor in `scripts/dungeon-combat.mjs`), the fire-source registry (`fireSourcesOnScene` in `scripts/fire-sources.mjs`, #1078/#1594), the kinetic state (`scripts/kinetic-state.mjs`) and the area-save helpers.

## Problem

Walk Through the Conflagration (kineticist level 14 impulse, 1 action, teleportation): you transport yourself and what you wear and hold to a clear space within 120 feet you can observe that is adjacent to an open flame or a creature taking persistent fire damage; if it would bring another creature along, the action fails. A 5-foot emanation of fire either before you depart or after you arrive damages each creature in it, `(floor((level - 14)/3) + 4)d6` fire, basic Reflex save against your class DC; Level (+3) adds 1d6. It needs open-flame detection, which the module now has.

## Approaches

1. **Both whorl timings as two candidates of one reviewed teleport entry, the model choosing (chosen).**
2. Always on arrival. Throws away half the choice the text gives. Rejected.
3. Always on departure. The same loss. Rejected.

## Design

1. **Who and when.** Kineticist NPCs with the impulse. A reviewed teleport entry pinned by name and description hash, offered through the existing teleport plan, so a changed text disables it.
2. **Destinations.** A free square within 120 feet that the kineticist can see and that is adjacent to an open flame or to a creature taking persistent fire damage. An open flame is a lit source from `fireSourcesOnScene` (tagged tokens or tiles, fire-lit tokens, registered spell fires, fire-trait spell Regions). A creature taking persistent fire damage is read from the actor's persistent damage of the fire type. No destination, not offered.
3. **Variants.** Two candidates from the one entry: `whorl: "depart"` and `whorl: "arrive"`; the model chooses, since where the whorl lands decides which enemies take it.
4. **The whorl.** A 5-foot emanation around the kineticist where it stands when it appears (before leaving, or after arriving). Each creature in it takes `(floor((level - 14)/3) + 4)d6` fire damage with a basic Reflex save against the kineticist's class DC, through the existing area-save helpers. The (+3) heightening is the same formula.
5. **Movement.** The teleport carries the kineticist and what they wear and hold, and spends no movement reactions, as other teleports. "Fails if another creature would come along" is a card note only (an NPC kineticist never carries a creature in the module).
6. **Audit fixture.** The `impulse-state` reason for `walk-through-the-conflagration` is replaced by the real entry.
7. **Left out.** The effigy of flame left behind (flavour only) and a player-character version; filed by the reporter if the owner wants them.

## Owner-review points

A fire-lit token counts as an open flame through the same reviewed light table Drench uses, so an unlit or hand-tagged torch is not a destination.

## Testing

Offered only with a lit fire source or a creature with persistent fire damage adjacent to a free square within 120 feet in sight; not offered otherwise. Two candidates are built, one per whorl timing; the whorl damages each creature in the 5-foot emanation at the right moment, with the level-based dice and a basic Reflex save. The teleport spends no reactions. A changed text disables the entry. Fixtures carry the live shape of tokens, fire sources and persistent-damage conditions as well as the compendium shape.

## Architecture impact

None expected: edits to existing files and one table entry.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.
