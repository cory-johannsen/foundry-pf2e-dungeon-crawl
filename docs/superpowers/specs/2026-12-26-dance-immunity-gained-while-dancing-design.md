# Dance of Death: a creature that gains the dance's immunity while dancing (#3763)

Refs #3763, #3682, #3450. Date 2026-12-26.

## What the rules say (Archives of Nethys, Player Core "Immunity, Weakness, and Resistance", p. 408)

- General immunity: "If you have immunity to a specific condition or type of effect, you can't be affected by that condition or any effect of that type." It says nothing about an effect already in place when a permanent immunity arrives.
- The only passage on ongoing effects is Temporary Immunity: it "doesn't prevent or end ongoing effects of the source of the temporary immunity" (its example: a creature doesn't lose Frightened for the immunity it just gained).
- Deafened and Blinded say only "You are immune to auditory effects while deafened" and "immune to visual effects", with the same silence.
- The pf2e system removes no existing condition or effect when an immunity is gained.

The rule is unspecified for a permanent immunity. The nearest text says an effect already in place continues.

## What exists today

- The Prelude's save sets the dancer's `forcedActions` record (`scripts/forced-actions.mjs`: `readForcedActions`, `setForcedActions`, `clearForcedActions`); the routine's per-round Will save adjusts the count, which persists until the dance is cleared.
- #3682 drops an immune creature from each round's save, so its count stops changing; it does not stop spending its dance actions. Immunity is read from `actor.system.attributes.immunities` (an array of `{ type }`), with Deafened counted as in the Prelude.

## Design (owner approved 2026-12-26): the dance continues, the GM is told once

1. **The existing dance continues.** A creature already dancing that gains the immunity keeps spending its dance actions, with its count frozen. This is my reading where the book is silent (the nearest RAW text and the system's own behaviour), recorded as my call and not as RAW. If the owner rules for release later, the call-through in item 2 is the place.
2. **One GM line per dancer.** At the routine step, a creature that carries a dance record and is now immune (read as #3682 reads it) gets one GM whisper per dance: "X is now immune to auditory or mental effects; the rules don't say whether a gained immunity ends a dance already under way, so it keeps dancing. Release it by hand if you rule otherwise." The line carries the existing paste-able call that clears that creature's dance (`clearForcedActions`).
3. **Once-per-dance memory** is a field on the same forced-actions record, so clearing the dance clears the memory. The plan confirms the record's shape.
4. **No new hooks.** Detection happens where the routine already reads immunity, not on an item or effect change. A creature that gains the immunity and leaves before the next routine step is never noted.
5. **Left out:** a release button and any release logic.

## Tests (live-shaped)

An unlinked dancing creature with a `forcedActions` record and a prepared `immunities` array in its live shape.

- A dancer who gained auditory immunity is noted once at the next routine step, keeps its count and spends its dance actions as before.
- A second round posts no second line.
- A Deafened dancer is noted the same way.
- A creature not dancing, or not immune, is untouched.
- Clearing the dance clears the memory, so a later dance notes again.

## Architecture impact

None beyond a field on the existing record and a call in the routine step.

## Deployment impact

World reload.
