# Grasping Tendrils (Busoborn Akata) and Fungal Possession (#1702)

Refs #1702, stays open as the tracker. Capability ticket from the #1587 screen (`docs/superpowers/specs/2026-12-07-conditional-rider-screen-design.md`, group F). Three one-offs that share no mechanism; two are built here, one is left out.

**Depends on:** #1762's zone creature effect and terrain fields (`docs/superpowers/specs/2026-12-10-npc-zone-and-area-abilities-design.md`), #1688's event log (`docs/superpowers/specs/2026-12-10-creature-event-log-design.md`), `scripts/prose-zones.mjs`, the existing heal and move paths.

## Scope

Grasping Tendrils for the Busoborn Akata and Shrewd Busoborn Akata (2 rows) and Fungal Possession (Cythnophorian). Left out: Restorative Familiar (Suhko, 2 rows) and Mu Spore's Grasping Tendrils.

## Approaches

1. **Both fitting one-offs on existing machinery; the third left out (chosen).**
2. Fungal Possession only, Grasping Tendrils ticketed. Smaller, but Grasping Tendrils covers two creatures and the zone machinery is being built anyway. Rejected.

## Design

1. **Grasping Tendrils (Busoborn Akata).** A reviewed entry, hash-pinned, 2 actions with the manipulate trait.
   - Zone: a 15-ft cone in front of the akata, as a prose zone; difficult terrain for enemy creatures only, expiring at the end of the akata's next turn. The plan confirms #1762's terrain fields can restrict the difficult terrain to enemies (`appliesToModes` and the zone's creature filter); if they cannot, the entry is left out.
   - Requirement: no more than one creature grabbed by the akata, a new `grabbedCountAtMost` predicate in the #1858 set reading Grabbed conditions sourced to it.
   - Attack bonus: +2 circumstance to attack rolls against targets within the zone. The Strike executor adds it when the target is inside an active tendril zone created by the attacking creature; it ends with the zone.
   - Recasting moves the zone, so a creature has one at a time.
2. **Fungal Possession (Cythnophorian).** A reviewed entry, 2 actions with the concentrate, manipulate, move and possession traits.
   - Requirement: its last action was a Strike that killed a target of size Medium or smaller, read through #1688's `lastActionWas` with a `killed` flag and the target's size (the log records the size at the time).
   - Effect: it regains 3d4 HP and moves into the killed target's space through the existing movement path, treated as a move action. The former host's corpse falling is flavor and is not modeled. Abilities and Speeds do not change, as the text says. The killed target's corpse record is left as it is.
3. **Left out and pointed.** Restorative Familiar (Suhko 1-2 and 3-4; 2 actions, once per day; the familiar Runt gives up its actions and heals Suhko for 1d8 or 2d8 if it is in Suhko's space): the module has no familiar tokens or "familiar in my space" state; it stays listed in the audit, and a familiar-state ticket can be filed if the owner wants it. Mu Spore's Grasping Tendrils is a different ability (a free reaction Improved Grab on a creature within 10 ft that moves or attacks it) and belongs with the grab reactions (`docs/superpowers/specs/2026-12-09-action-in-reach-and-grab-reactions-design.md`); a pointer goes there.
4. **Audit.** Modeled rows move to modeled; left-out rows stay listed with reasons.

## Testing

Grasping Tendrils is offered only with at most one creature grabbed; the zone is difficult terrain to enemies and not to allies, expires at the end of the akata's next turn, the +2 applies only to targets inside the zone, and a second use moves it. Fungal Possession is offered only after a Strike that killed a Medium or smaller target and not after a Large kill or a non-kill, heals 3d4, moves the creature into the victim's space and leaves the corpse record intact. The hash pins and audit fixture pass.

## Architecture impact

None expected: edits to existing files and rows in existing tables.

## Deployment impact

None beyond #1762's own.
