# Troop area actions, Chant of Dominance, and one linked-effect funnel (#3270, #3271, #3272)

Refs #3270, #3271 and #3272, which stay open as trackers. From worker-1's #3047 work. On the #1574 list. Related: #2530 (troop segment geometry, built), #3248 (area-damage option), #3224 (while-adjacent effects), #3445 (troop self-effects on every segment).

## #3270: area actions for the Orc Skullcrushers

pf2e 8.7.2 text:
- Crush Skulls (1 to 3 actions, once per round): each enemy in a 5-foot emanation, basic Reflex DC 22,
  1d12 / (1d12+8) / (2d12+8) bludgeoning by the actions spent.
- Sacred Salvo (2 actions): a 10-foot burst within 50 feet, 3d6 bludgeoning plus 1d6 vitality to
  undead, basic Reflex DC 22; at 2 or fewer segments the burst is 5 feet.

The ticket's premise is partly stale. Crush Skulls has the shape of the #2230 cost-scaled area save
table (`data/npc-cost-scaled-area-saves.json`, the Giant Ant Army's Mandible Frenzy): it is one new
hash-pinned row with `recordsFailures: false` plus a new `oncePerRound` flag (the text's Frequency;
Mandible Frenzy has none). Sacred Salvo is a reviewed burst save with two extras: a second damage
line that applies only to undead (`onlyTraits: ["undead"]`) and a burst size that depends on the
segment count (`shrinkAtSegments: { atMost: 2, feet: 5 }`, read through `troopSegments`).

The ticket says a troop with no Strike is offered nothing; the plan confirms live why (an offer gate
on a Strike item is the suspect) and changes only that gate. Segment geometry (#2530) already
measures an emanation or burst from every segment token. Sacred Salvo uses #3248's area-damage
option pass-through once it lands.

## #3271: Chant of Dominance

Text: "Any creature damaged by the skullcrushers this turn also takes 1d6 persistent spirit damage."
The linked effect puts the persistent `DamageDice` on the selector `inline-damage`, which pf2e reads
only for inline damage rolled from the actor's own items; the module rolls its own damage, so the
effect never applies.

Design: a rider, not a selector reader. While the troop's Chant effect is live on a segment, a
creature that really loses Hit Points to damage by any segment this turn takes 1d6 persistent spirit
damage, once per creature per turn (persistent damage of one type does not stack). It is built on
the damage-source tracking of #1699 (`beginDamageBy` / `finishDamageBy`, which know who damaged whom
and what was lost) in a new `scripts/chant-rider.mjs` with a deps bag and the module's persistent-
damage applier. No `inline-damage` reader is built: one effect uses it. The effect must sit on every
segment (#3445's `createOnEachSegment`), so the Chant row waits on #3445.

## #3272: re-check "already has the effect" at execution

Dueling Dance and Close Ranks are self effects (a +2 circumstance bonus to AC until the start of the
next turn; Close Ranks adds Reflex). Nothing in the text forbids using one twice and a second +2
circumstance bonus does not stack, so the offer-time check is the AI's quality gate, not a rule, and
the risk it leaves is a duplicate effect document.

Design: one funnel, `scripts/linked-effect.mjs`, that every self-effect family calls to create a
linked effect. Immediately before creating, it re-reads the target's effects and refreshes a copy
from the same source and slug instead of adding a second. The offer-time check stays. The funnel
also carries #3445's each-segment creation and its false-success fix (pf2e silently dropping the
item for an immune actor), so #3445's spec reuses it; #3224's `whileAdjacent` flag rides through it.

## Approaches

1. A bespoke executor per ability. Rejected: Crush Skulls is a row in an existing table.
2. Read `inline-damage`. Rejected: one user.
3. Re-check only in each family. Rejected: eight families, one funnel.
4. Data rows, a rider, and one funnel. **Chosen.**

## Live data shape

A troop is several unlinked scene tokens, each with its own synthetic actor and items; a live NPC's
`system.attributes.hp.thresholds` gives the segments. Tests give a live troop with its segment
tokens, damage tracked through `finishDamageBy` with Hit Points lost, an effect already on the target
at execution, and the pack shape.

## Left to the builder

The `oncePerRound` stamp's storage; the funnel's name and the set of families moved in one PR.

## Architecture impact

New `scripts/chant-rider.mjs` and `scripts/linked-effect.mjs`; the plan refreshes
`docs/architecture.md` with the `update-architecture-docs` skill.

## Deployment impact

World reload; no containers or hosts.
