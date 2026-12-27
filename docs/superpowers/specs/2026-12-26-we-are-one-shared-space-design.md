# We Are One: a shared-space model for a creature and its united companion (#3985)

Refs #3985, #3339, #3352. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-26-take-cover-derived-level-design.md` (We Are One recorded never offered there).

## Text (pf2e 8.7.2)

We Are One (mythic Beast Lord feat 14, passive): "You and your united companion can share each other's spaces. When you do so, both you and your united companion provide Lesser Cover to one another. You and your united companion also count as being adjacent to one another when sharing each other's spaces. A target is automatically Off-Guard against the first Strike each round each of you and your united companion make while sharing one another's spaces; this benefit also applies if you are mounted on your united companion."

## What the pack and code give

- The feat's own rules are a toggleable roll option `we-are-one` (domain `strike-attack-roll`) plus an `EphemeralEffect` Off-Guard predicated on it: the Off-Guard half is the same "flip a toggleable option around a Strike" shape as #3352's driver; no rule to write.
- Beast Lord Dedication has no rule elements, so "the united companion" is recorded nowhere; the text says you choose a qualifying companion.
- The one existing shared-space precedent is `scripts/mount.mjs` (`activeMountOf`, `mountPartnerIds`, `findMountSpot`).
- `scripts/cover-calc.mjs` judges only creatures strictly between attacker and target, so a creature in the target's own cell gives no cover today.

## Design (owner approved 2026-12-26)

The minimal reader, in one new leaf `scripts/united-companions.mjs`:

1. The pair record: an actor flag `unitedCompanion { actorId }` written on both creatures. It is set automatically when a character with the Beast Lord Dedication has exactly one companion on the scene, and otherwise by a GM control (the mark-control pattern), because the text makes it a choice. A mount partner who is the united companion counts as sharing space.
2. `sharingSpace(combat, a, b)`: a pure function, true for a united pair whose token footprints overlap, or who are rider and mount.
3. Four readers:
   - Adjacency: overlapping footprints already measure as zero distance, so adjacency is expected to hold unchanged; Plan Task 1 verifies `footprintGapSquares` for overlapping tokens and the pair gets an explicit `true` if not.
   - Cover: `coverInputFor` passes the partner as an extra cover creature (`sharedWith`) so `cover-calc` grants Lesser cover to either one when its partner shares its cell (Lesser counts for AC only, as cover-calc already says).
   - Off-Guard: a hash-pinned `we-are-one` row flips the `we-are-one` toggle around the first Strike each round for each of the pair while sharing space, through the #3352 driver (spent only on a hit).
   - Occupancy: AI pathing and placement allow a united pair to end in each other's cell (the occupancy checks exempt the partner).

My calls, flagged for the owner: no positioning policy (the AI does not deliberately move into its companion's space; the benefits apply when a GM, a player or the mount rule puts the two together; seeking it out is a separate ticket); "first Strike each round each of you make" is read per creature: both get their own first Strike.

## Left out

The other Beast Lord feats (Chosen Ward, Unified Stance, Defend Our Union and so on); the AI choosing the shared square.

## Plan Task 1

Read live how the system identifies companions on an actor (`actor.companions`; the animal-companion and construct-companion cases); `footprintGapSquares` for overlapping tokens; how pathing refuses an occupied destination; and `coverInputFor`'s creature list.

## Tests (live-shaped)

Live character and companion tokens, overlapping and apart, one case mounted:

- the auto-pair finds the single companion and a GM control sets another;
- overlapping tokens are adjacent, and apart ones are not paired as sharing;
- cover gives Lesser to the target sharing a cell, so an attacker's AC bonus is 1;
- Off-Guard applies to the first Strike each round per creature and not the second, and a miss does not spend it;
- a mounted pair counts;
- pathing lets the pair end together and still refuses other creatures' cells.

## Architecture impact

A new leaf `scripts/united-companions.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

World reload (module code under `scripts/`).
