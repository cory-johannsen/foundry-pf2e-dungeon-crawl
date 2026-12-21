# Ninth Army Bodyguard's Defense: a conditional while-adjacent effect (#3224)

Refs #3224, stays open as the tracker. Found by worker-1 on #3042. On the #1574 list. Related: #3178 (token destination helper), #2270 (`endsWhenNotAdjacent`).

## Intent

The Ninth Army Bodyguard's "Bodyguard's Defense" (2 actions) is a different text from the
other bodyguards' and is in `LEFT_OUT` of the reviewed single-ally table. Text (pf2e 8.7.2,
`pfs-season-3-bestiary/3-11/ninth-army-bodyguard`): the bodyguard selects one creature they
can see and hear within 30 feet. That creature gains a +2 circumstance bonus to AC as long
as the bodyguard is adjacent to the chosen creature and can act; this bonus lasts until the
start of the bodyguard's next turn. The linked `Effect: Bodyguard's Defense` is a fixed +2
circumstance AC, one round, expiry turn-start, so duration and bonus already match.

## Goals

- Model the text as written: the bonus applies only while the bodyguard is adjacent and can
  act, and returns if the two separate and re-adjoin within the duration.
- A 30-foot target filter the bodyguard can see and hear.

## Non-goals

- No change to the other bodyguards' entry (their "until no longer adjacent" ends the
  effect). The 5-foot `endsWhenNotAdjacent` approximation was refused as a rules deviation.

## Approaches

1. `endsWhenNotAdjacent`. Rejected: it removes the effect, so the bonus cannot return;
   the text says "as long as".
2. Leave it in `LEFT_OUT`. Rejected: the text is expressible.
3. A conditional effect toggled by adjacency and ability to act, plus a see-and-hear
   filter. **Chosen.**

## Design

1. **Conditional while-adjacent effect.** A new reviewed-entry parameter
   `whileAdjacent: true` beside `endsWhenNotAdjacent`. The created effect keeps its full
   duration. The module adds a `RollOption` rule whose value is read from a flag on the
   effect (active or not) and a predicate on the +2 `FlatModifier` naming that option, so the
   bonus applies only while the flag is on. The effect records both token ids as
   `endsWhenNotAdjacent` does.
   - The flag follows adjacency (the module's footprint-aware `isAdjacent`, as in
     `troop-defence.mjs`) and the bodyguard's ability to act (`cannotActNow`). It is
     re-evaluated on a token move (using the #3178 destination helper, because a v14
     `updateToken` reports the destination at move start, not the arrival), on turn
     changes, and when the bodyguard's conditions change. A missing token removes the effect.
   - The plan first confirms with a read-only live query that pf2e resolves a
     `RollOption` `value` from an item flag (`{item|flags...}`); if it does not, the module
     rewrites the effect's rules on each change instead.
2. **See-and-hear filter.** A new reviewed filter `userSeesAndHearsTarget` in the
   single-ally table. Today's `perceivesUser` runs the other way (the target perceiving the
   user). It requires line of sight (`hasLineOfSight`), the bodyguard not blinded or
   deafened, and the target not silenced (`actorIsSilenced`). The plan reads the existing
   `canHear` code to reuse its definition.
3. **The entry.** A hash-pinned entry: cost 2, `rangeFeet: 30`, `whileAdjacent: true`, the
   new filter. Allies only and no `includeSelf`, because the text needs the bodyguard
   adjacent to the chosen creature (the same precedent as the Clockwork Infantry entry
   #2270, whose note records that the text says "creature" while only allies are offered).
   The Ninth Army Bodyguard is removed from `LEFT_OUT`.

## Live data shape

Token documents are read at move start with the old position (v14); effects carry module
flags under `flags.pf2e-dungeon-crawl`; conditions on the bodyguard come from its actor's
`itemTypes.condition`. Tests use a live NPC actor with the feat, a token pair at several
distances, a bodyguard that becomes Unconscious mid-duration, and a separate-then-re-adjoin
sequence, alongside the pack shape.

## Left to the builder

The flag name; where the re-evaluation hooks live; entry `reviewer` text.

## Architecture impact

None expected (extensions in existing modules); the plan checks whether the #3178 helper
import adds an edge and refreshes `docs/architecture.md` if so.

## Deployment impact

World reload; no containers or hosts.
