# Swarm follow-ups: Flea Fever's Drained lock, Swarming Bites area damage, 0-HP victims (#3247, #3248, #3249)

Refs #3247, #3248 and #3249, which stay open as trackers. Found by worker-1 on the swarm work (#2799). On the #1574 list. #2020 (temporary-HP damage readers) is related and is not touched.

## #3247: Flea Fever's Drained lock

pf2e 8.7.2 text (Flea Swarm, Flea Fever): "Drain from flea fever can't be reduced or recovered
from naturally until the disease is cured." The mechanism exists (#1666, #1663): a stage's
`lockedCondition` is copied onto the affliction marker by `afflictions.mjs`, and
`unveil-secret.mjs` blocks a non-GM client's change or deletion of that condition while a live
marker exists (Flash Web locks Sickened this way).

- Add `"lockedCondition": "drained"` to Flea Fever's four stages in `data/npc-afflictions.json`.
  The hash-pinned `reviewed` block is unchanged. The stage text drops the "(a note: the module
  does not enforce it)" tail.
- The lock lifts when the affliction ends, because its marker goes. The affliction's own writes
  are the GM's and are not blocked.
- Known limit: Drained from any other source on the same creature is locked too, because the
  lock cannot tell sources apart. Recorded, not solved.
- The plan checks live that the player-client rest path (Drained reduced by 1 per rest) goes
  through the lock.

## #3248: Swarming Bites area damage

pf2e applies an `area-damage` weakness or resistance by testing the roll option `area-damage`
(pf2e.mjs, the `area-damage` IWR predicate), not by looking at a shape. The Mandragora Swarm has
area-damage weakness 15 and the Flea Swarm 4. `applyBasicSaveDamage` passes no roll options to
`applyDamage`, so the weakness never applies. The ticket's shape question needs no answer: the
swarm's own-space shape is not needed, only the option.

- `applyBasicSaveDamage` gains an optional `rollOptions` list (default none, so no other caller
  changes), passed through to `applyDamage`. `swarming-bites.mjs` passes `["area-damage"]`
  for the damage (the save descriptor keeps its own `area-effect`).
- Other area sources (breath weapons, area spells) are not changed here; the plan lists the
  callers that would need the same, for the reporter to size.
- The plan checks live that `applyDamage` reads the option from `rollOptions`, with a live
  Mandragora Swarm as the fixture.

## #3249: temporary-HP duration and 0-HP victims

- **No timer.** The ticket asks for a "1-minute temporary Hit Points duration". Neither text
  gives one: the Mandragora Swarm's Blood Drain says "gains temporary Hit Points equal to the
  damage dealt", and so does the Young Bloodseeker Swarm's Swarming Bites. Player Core (Temporary
  Hit Points, Archives of Nethys ID 2321) says "Most temporary Hit Points last for a limited
  duration" with no default, and for several sources "choose whether to keep the amount you
  already have and their corresponding duration or to gain the new temporary Hit Points and
  their duration". So no timer is built. `writeLargerTempHp` stays as the module's approximation
  of that choice and is recorded as such, not as a rule.
- **0-HP victims.** Today a victim that is `isDefeated` gets a GM note and no exposure. A
  defeated NPC is dead, so the note is right. A player character at 0 HP is dying and still
  alive, so `swarming-bites.mjs` applies the exposure and the follow-up Blood Drain to a
  character, and keeps the note for a defeated NPC. The plan checks live what `isDefeated` is for
  a dying character.

## Approaches

1. Per-ability code for each. Rejected for #3247: the lock exists.
2. Build a shape descriptor for the swarm's space. Rejected: pf2e needs only the option.
3. A timer for temp HP. Rejected: no text gives a duration.
4. Data change, one pass-through option and a character branch. **Chosen.**

## Live data shape

A live affliction marker carries `flags[MODULE].<affliction>.lockedCondition`; a live NPC's
`system.attributes.weaknesses` entries are `{ type, value }` objects. Tests give a live Flea
Fever marker locking Drained then the same after the cure, a live Mandragora Swarm applying its
area weakness, and a dying player character exposed with a defeated NPC noted, alongside the
pack shape.

## Left to the builder

The `rollOptions` parameter's placement in the options object; the wording of the stage note.

## Architecture impact

None expected.

## Deployment impact

World reload; no containers or hosts.
