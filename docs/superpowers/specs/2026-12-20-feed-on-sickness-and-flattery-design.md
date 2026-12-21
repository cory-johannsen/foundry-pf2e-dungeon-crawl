# Feed on Sickness and Obvious Flattery: requirement-predicate review (#3234)

Refs #3234, stays open as the tracker. Found by worker-1 on #3225 (the 8.7.2 slice refresh). On the #1574 list. Builds on #3041 (the requirement-predicate set), #1687 (`data/npc-nearby-creature-abilities.json`), #1688 (`scripts/creature-events.mjs`) and #984 (`scripts/npc-prose-toggle.mjs`).

## Intent

Two new pf2e 8.7.2 abilities carry Requirements clauses to be reviewed against the closed
predicate set. Each is modeled, or recorded as correctly never offered, with the reason.

## Feed on Sickness (Sicklight Wisp, 1 action, concentrate): model it

Text: Frequency once per round. Requirements: an enemy within 15 feet of the sicklight wisp
is sickened. Effect: the creature takes 4d10 void damage (basic Fortitude DC 33 save); the
wisp regains 2d10 Hit Points, and if the wisp has Gone Dark, its sicklight glow reactivates.

- **Requirement:** the existing `creatureNear` predicate covers it: `within: 15`,
  `relation: "enemy"`, `filter.states: ["sickened"]`. No new predicate.
- **Effect:** the nearby-creature family already has `healFormula: "2d10"` and a
  `rider` of kind `basicSaveDamage` (4d10 void, Fortitude, DC 33) applied to the matched
  creature. "Once per round" is the item's own frequency counter.
- **The one gap:** the glow. Go Dark is a prose toggle (#984, a toggleable `go-dark` roll
  option). `toggleProseEntry(actor, item, entry, false)` and `rollOptionIsOn` already turn
  it off. A new rider kind `endToggle` (naming the ability, here Go Dark) calls them, and only
  when the toggle is on. `riderProblems` accepts the new kind and rejects any other shape.
  Without it the entry would roll below the text, so it is part of the same entry.
- **Entry:** hash-pinned, with the real text in the fixture.

## Obvious Flattery (Spriggan Stooge, 1 action, auditory): correctly never offered

Text: Requirements: an ally succeeded at a Strike against an opponent within the last round.
Effect: a +1 circumstance bonus to the required ally's next saving throw before the end of
their next turn; linked `Effect: Obvious Flattery`.

- **Requirement outside the closed set.** Every predicate in `creature-events.mjs`
  (`lastActionWas`, `usedAbilityRecently`, `heldCreatureTookDamage`) reads the acting
  creature's own log. This one reads another creature's, so it needs a new predicate. Its
  window is the last 6 seconds: the previous round after the stooge's initiative slot plus
  this round before it.
- **The linked effect under-carries.** The text gives +1 to "the next saving throw"; the
  effect is a plain +1 circumstance on every saving throw for its duration, with no
  remove-after-roll rule (and its own description line, an AC bonus against a triggering
  attack, does not match its rules). Applying it would over-grant.
- The whole-or-nothing rule fails twice. The reasons go into `LEFT_OUT` and the audit.

## Approaches

1. Model both. Rejected: the ally-event predicate and the next-roll effect lifecycle are
   new capabilities shared by an unknown set of abilities.
2. Model Feed on Sickness, record Obvious Flattery with reasons. **Chosen.**
3. Model neither. Rejected: Feed on Sickness needs one small rider.

## Follow-up (through the reporter, after this merges)

One ticket: an ally-event predicate ("an ally succeeded at a Strike within the last round")
plus an effect that ends after the next roll of a selector (Obvious Flattery); check which
other abilities share either shape before sizing.

## Live data shape

Conditions on a live actor are `itemTypes.condition` with `slug`; the Go Dark state is the
actor's toggleable roll option (`actor.rollOptions[domain][option] === true`); creature event
records carry `round` and `index`. Tests give a live wisp with Go Dark on and off, a sickened
enemy at 14 and 16 feet, and the damaging-save fixture, alongside the pack shape.

## Left to the builder

The `endToggle` field names; entry `reviewer` text; the `LEFT_OUT` wording.

## Architecture impact

None expected (a rider kind in an existing module; the plan checks for a new import edge and
refreshes `docs/architecture.md` if there is one).

## Deployment impact

World reload; no containers or hosts.
