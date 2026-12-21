# AI movement: walking on water and Water Sprint (#3258)

Refs #3258 and #2809, which stay open as trackers. On the #1574 list.

## Rule (pf2e 8.7.2)

- Water Sprint (Bog Strider, 3 actions): "The bog strider Strides up to three times in a straight
  line across smooth water. They can make a single Strike against a creature at the end of this
  movement."
- Water Stride (Bog Strider, Ore Louse, passive) and Water Glide (Quoppopak, Quoppopak Mummy): "can
  stand and move on the surface of water or other liquids without falling through... can go
  underwater if they wish, but they must Swim to do so."
- Constant Water Walk (Danava Titan, Rusalka, Gogiteth, Riekanoy, Davik Nettles) and Seldeg's
  Phantom Steed ("can walk on water") are the same ability from other sources.

The ticket's "up to three times, per what period" has no answer: it is three Strides inside one
use of the 3-action activity, not three uses per day or per fight. Nothing needs tracking.

## Where things stand

The move grammar already has `repeat`, `straightLine` and an end-of-move `strike`; Water Sprint is
`modes: ["land"]`, repeat 3, straight line, Strike at the end. The gap is the terrain rule:
`terrain-modes.mjs` bars `water` from the `land` mode. The summon code sets `flags.walkOnWater`
(`npc-summon.mjs`) and nothing reads it.

## Design

1. A pure `walksOnWater(actor)` in a new `scripts/water-walking.mjs`. True for: the
   `walkOnWater` flag; a passive item pinned by slug and `descriptionHash` (Water Stride, Water
   Glide; a changed text turns it off); an active Water Walk spell effect or a constant Water Walk
   spell entry, matched by slug.
2. Terrain: a `land`-mode move for such an actor treats `water` as ordinary ground (normal cost,
   not difficult). Lava, chasms and the rest stay barred, so "other liquids" is read as water only
   and lava damage is not modelled. Every other creature's table is unchanged.
3. The Water Sprint row: a reviewed, hash-pinned entry for the Bog Strider only (name,
   description hash, 3 actions) using the existing `repeat: 3`, `straightLine` and end-of-move
   Strike, plus one new field `overWaterOnly: true`: every square of the line must be water with
   no difficult terrain ("smooth water"). When the line cannot be drawn it stays off (fail closed).
4. A creature with passive Water Stride may Stride across water normally; the sprint is the
   three-Stride version with the Strike.
5. Out of scope, for the reporter: Marvelous Mount's heightened "can walk on water" has an
   end-of-turn condition the module does not model, so it stays off.

## Approaches

1. A new `surface` movement mode. Rejected: a flag-gated `land` rule keeps one path.
2. Treat every water cell as walkable for every creature. Rejected: wrong for everyone else.
3. A reviewed helper plus a gated terrain rule plus one grammar field. **Chosen.**

## Live data shape

A live NPC has `system.attributes.speed.otherSpeeds` entries `{ type, value }` and passive items
(`type: "action"`, `system.actionType.value: "passive"`); the terrain context is the plain
`{ kinds, difficulty, zones }` object `terrainAt` produces, with `kinds` including `water`. Tests
give a live Bog Strider with Water Stride, a creature whose Water Stride text changed (no water
walking), a token over water, and the pack shape.

## Left to the builder

The field's validation in the move-ability schema; where the hash table lives.

## Architecture impact

A new `scripts/water-walking.mjs`; the plan refreshes `docs/architecture.md` with the
`update-architecture-docs` skill.

## Deployment impact

World reload; no containers or hosts.
