# Middenworm and Mandragora Swarm Blood Drain (#2370)

Refs #2370, #2023, #1684, stays open as the tracker. Left out of #2023 (`docs/superpowers/specs/2026-12-12-grab-save-drain-design.md`). Texts are from pf2e 8.7.2.

**Builds on:** #1684's drain machinery (`scripts/npc-drain.mjs`, `drainStep`), #2367's `untilHealed` effect (`docs/superpowers/specs/2026-12-13-blood-drain-until-healed-design.md`) and #978's restricted extra actions (`scripts/agent-candidates.mjs`: `extraActions`, `restrictTo`).

## Problem

Three Blood Drain texts were left out of #2023: the Middenworm's (Drained that rises, plus a Quickened rider), the Mandragora Swarm's reaction after its own Swarming Bites, and a room-wide trap.

## Approaches

One sensible way for the two creature abilities: a reviewed entry each on existing or already-specced machinery. The trap needs a room-entry trigger and a hazard that rolls initiative, so it is ticketed. Holding all three until #2664 lands was rejected: it delays two abilities that need nothing from it.

## Design

1. **Entries.** Two reviewed entries, each pinned by `descriptionHash`; a changed text disables its entry.
2. **Middenworm** (level 5, Blood Drain, 1 action). Requirement: a Grabbed, Paralyzed, Restrained, Unconscious or willing creature within reach of its tails, with the reach read from the tail Strike's reach. The victim rolls Fortitude DC 22, not a basic save. A failure or critical failure makes it Drained 1, and an already-drained creature's value rises by 1 to a maximum of Drained 4 (`drainStep` with its own cap). A success changes nothing.
3. **The Middenworm's Quickened.** "The middenworm becomes Quickened until the end of its next turn, and can use the extra action to Stride, Climb, Swim, or Strike." Recorded as a restricted extra action (`extraActions`, #978) usable for Stride or Strike, expiring at the end of its next turn. Climb and Swim are not candidates the module offers, so the entry's limitations say so. The extra action is gained on its next turn, as the Quickened condition grants it at the start of a turn.
4. **Mandragora Swarm** (level 18, Blood Drain, a free action). Trigger: an enemy takes damage from its own Swarming Bites (7d8 piercing, basic Reflex DC 40). The module runs the reaction after Swarming Bites resolves, once for each enemy that took damage; a creature that took none (a critical success) is not drained. The reaction deals 9d6 untyped damage with no save.
5. **The Swarm's gains.** If the creature is a demon, fey or sorcerer (the actor's traits, or a player character whose class is sorcerer, as #2367 reads it), the swarm gains temporary HP equal to the damage dealt. The creature becomes Drained 2 through #2367's `untilHealed` effect, which ends on any rise in its HP. The 1-minute duration of the temporary HP is not tracked, as in #1684.
6. **The AI.** The Middenworm's drain is offered when the requirement is met. The Swarm's reaction has no candidate of its own, because it follows its Swarming Bites.
7. **Left out, filed by the reporter.** The Blood Drain trap (room-wide (2d6+8) void, basic Fortitude DC 26, Drained +1 on a failure, then rolls initiative): it needs a trigger when a living creature enters a room of its own accord and a hazard that rolls initiative (#2664).
8. **Display.** Each card names the save, the damage, the Drained and the temporary HP; the Middenworm's card names the extra action it gains.

## Dependencies

#2367 (the `untilHealed` effect). #978's restricted extra actions are merged.

## Owner-review points

Reading the Middenworm's "until the end of its next turn" as an extra action on its next turn, not the current one, is this spec's reading of how Quickened works. Running the Swarm's reaction once per creature that took damage is also this spec's reading.

## Testing

The Middenworm is offered only against a creature meeting the requirement within tail reach: a failure or critical failure gives Drained 1 and a drained creature rises by 1 to a cap of 4; a success changes nothing; the restricted extra action permits only Stride and Strike and expires at the end of its next turn. The Swarm's reaction runs once for each enemy damaged by Swarming Bites and not for one that took none; 9d6 untyped, temporary HP only against a demon, fey or sorcerer, Drained 2 ending on any HP rise. A changed text disables each entry. The audit rows move to offered. Fixtures carry the live shape of HP, the drained condition and the turn state's extra actions as well as the compendium shape.

## Architecture impact

None expected: edits to existing files and data.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
