# AI flyers: landing, hovering and falling (#3256)

Refs #3256 and #2917, which stay open as trackers. On the #1574 list.

## Rule (pf2e 8.7.2 `actions/basic/fly`; Player Core, Falling)

- "You can move straight down 10 feet for every 5 feet of movement you spend. If you Fly to the
  ground, you don't take falling damage."
- "You can use an action to Fly 0 feet to hover in place."
- "If you're airborne at the end of your turn and didn't use a Fly action this round, you fall."
- Falling: "If you fall more than 5 feet, when you land you take bludgeoning damage equal to half
  the distance you fell. If you take any damage from a fall, you land prone." Landing on a
  creature: a DC 15 Reflex save (Archives of Nethys, Player Core pg. 420; `carry-landing.mjs`
  already implements it for #2220).

## Where things stand

A fly move puts the token at one fixed height (`FLY_ELEVATION_FT`, 10) and any land move puts
it at 0, so there is no descent cost to track. `combat-glide.mjs` (#2316) already runs an
end-of-turn fall for the Desmohund (above ground and did not Glide: falls through the pure
`fallDamage`, 5 bludgeoning and prone from 10 ft, applied by `applyFallToCombatant`). Every other
flyer stays at height 10 forever (#2917's named limit).

## Design

1. **Tracking.** A per-turn `flew` flag on the actor, set by any executed move in fly mode
   (a take-off included) and cleared at the end-of-turn check; the same flag shape as Glide's.
2. **End-of-turn fall.** A new `scripts/flyer-fall.mjs`, `flyerFallAtEndOfTurn(combatant, combat,
   core)`, called from the same `pf2e.endTurn` hook: a combatant above elevation 0 with no
   `flew` flag falls to 0 through `fallDamage` and `applyFallToCombatant` (5 bludgeoning and
   Prone from the module's 10 ft). The Desmohund keeps its own Glide rule (Glide is not Fly).
3. **Hover and land.** Two one-action AI candidates, offered only to an airborne flyer that has
   not flown this round: Hover (Fly 0 feet) sets the flag; Land (Fly to the ground) sets
   elevation 0 with no damage. Policy: a flyer with a reviewed Powerful Dive entry (a reason to
   stay up) hovers; any other flyer lands. A creature with no action left falls, which is the
   rule's consequence. The take-off candidate is offered only with at least 2 actions remaining,
   so a take-off never forces a fall the same turn.
4. **Falling onto a creature.** If another token stands below, the fall reuses `carry-landing.mjs`'s
   occupant save and damage (#2220).
5. **Player-controlled flyers.** The module does not see a player's Fly actions, so nothing
   falls automatically; an airborne player character at the end of its turn gets a GM whisper
   naming the rule, and the GM decides.
6. **A land move from the air.** The module lowers elevation to 0 with no damage for any non-fly
   move. The spec records this as the Fly-to-the-ground it effectively is; the plan checks that
   no other candidate assumes altitude persists.
7. **Exceptions.** Some NPCs say they hover or stay aloft. The plan audits the pack for them and
   keeps any found as reviewed exceptions, never guessed.

## Approaches

1. Make every flyer land at once on any turn. Rejected: it breaks Powerful Dive (#2397).
2. Track real altitude. Rejected: one fixed fly height is the module's model.
3. The Glide pattern generalised, plus Hover and Land candidates. **Chosen.**

## Live data shape

A live token's `elevation` is a number of feet on the token document; the `flew` flag is a boolean
actor flag; a live flyer has `system.attributes.speed.otherSpeeds` entries `{ type: "fly", value }`.
Tests give a live flyer token at elevation 10 with and without the flag, a fall that takes damage
and one that lands on an occupant, a Desmohund that keeps its Glide rule and a player-character
whisper, alongside the pack shape.

## Left to the builder

The hook's wiring; the Hover and Land candidates' ids and summaries; the exceptions audit's
fixture name.

## Architecture impact

A new `scripts/flyer-fall.mjs` behind the existing deps bag; the plan refreshes
`docs/architecture.md` with the `update-architecture-docs` skill.

## Deployment impact

World reload; no containers or hosts.
