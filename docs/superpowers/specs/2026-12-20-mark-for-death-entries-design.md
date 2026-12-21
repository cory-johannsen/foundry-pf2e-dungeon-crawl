# Marked-target entries for the 8.7.2 Mark for Death texts (#3233)

Refs #3233, stays open as the tracker. Found by worker-1 on #3225 (the 8.7.2 slice refresh). On the #1760 marked-target family. On the #1574 list.

## Intent

The pf2e 8.7.2 packs carry six actors with a "Mark for Death" ability in five distinct
texts that the marked-target family (`data/npc-marked-target-abilities.json`,
`scripts/npc-marked-target.mjs`) does not model. The linked `Effect: Mark for Death`
(`bestiary-effects`) is a single `TokenMark` rule, slug `mark-for-death`, unlimited
duration. An entry is admitted only when the item's own rules carry every benefit in the
text (whole-or-nothing), so each text was checked against its own rules.

## Admitted (4 texts)

- **Paskis Nine-Knives** (3 actions): Requirements "Paskis can observe the creature she
  intends to mark". The pack does not define "observe"; `target.requires: "see"` (the
  stricter reading offers less), flagged for owner review. Her rules carry Seek +2, Feint +2
  and +2 precision strike damage against the mark when it is off-guard ("sneak attacks").
- **Gray Gardener Assassin and Zintaya Calbieste** (3 actions, identical text and hash): a
  creature they can see and hear (`seeAndHear`). The rules carry Seek +2, Feint +2 and
  deadly d8 on `itemType: melee`. NPC strikes (the hand crossbow included) are `melee`
  items, so "melee and ranged Strikes" is fully carried.
- **Siora Fallowglade** (2 actions): Requirements "Siora can see the target she intends to
  mark" (`see`). The rules carry Seek +2 and deadly d8 on the `shadow-hand` strike (the
  spectral hand). The item slug is derived from the name on a live item.

Each is a hash-pinned entry (`heldBy` the actor names, `casterEffectUuid` the shared
effect). The mark lasts until the mark dies or the creature uses Mark for Death again; a
new use replaces the old mark. The plan checks whether the family removes a mark when its
target dies; if not, the entry is still correct, because a mark on a dead creature has no
further effect.

## Stay off (2 texts), added to `LEFT_OUT`

- **Hryngar Skull Collector and Executioner** (1 action, identical text): the extra 1d12
  precision damage applies "the first time each round" the creature Strikes the mark. The
  item gates it behind a toggleable `first-attack` roll option that nothing in the module
  flips, the same reason Hunt Will is left out.

## Approaches

1. Admit all five texts. Rejected: the first-hit damage would never apply, so the entry
   would roll below the text.
2. Admit four, record two with the reason. **Chosen.**
3. Build the first-hit driver here. Rejected: it also unlocks Hunt Prey's 44 rows and Hunt
   Will, so it is its own ticket.

## Follow-up (through the reporter, after this merges)

One ticket for a driver that flips the first-hit-each-round roll option for the first Strike
against a mark, sized on every row that hangs on it (Hryngar Skull Collector, Executioner,
Hunt Prey's rows, Hunt Will).

## Correction to the ticket

The ticket's summary is loose in places (Paskis: "+2 Seek" only). The real texts also carry
the Feint bonus and the damage or trait riders, and the entries cover all of them.

## Live data shape

NPC strikes are `melee` items in the compiled pack, and an item's `slug` is null in the
compiled data and derived from the name on a live item; the effect's rules hold one
`TokenMark`. Tests give a live NPC actor with each text and its real effect uuid, a mark
replaced by a second use, and a derived slug, alongside the pack shape.

## Left to the builder

Entry `reviewer` text and fixture rows; the `LEFT_OUT` counts.

## Architecture impact

None (table rows and a `LEFT_OUT` entry; no imports change).

## Deployment impact

World reload; no containers or hosts.
