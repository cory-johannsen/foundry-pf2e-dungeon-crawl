# A willing-creature signal, and Confused ended only by a named source (#3244, #3245)

Refs #3244 and #3245, which stay open as trackers. From worker-1's Extract Memory (Nymolus) work, refs #1350. On the #1574 list. Builds on #1684 (the drain family) and #3041 (the requirement-predicate set).

## #3244: a willing signal

Extract Memory (Nymolus, 3 actions; pf2e 8.7.2): "The target creature must be Grabbed,
Paralyzed, Restrained, Unconscious, or willing". The module has no signal for "willing", so
a willing target is never offered.

Scan of every NPC ability in the pack whose Requirements clause mentions willing: seven.
Extract Memory, Implant (Xill), Siphon Mind (Ilakni), Tissue Siphon and Vargouille's Kiss
are the drain family and accept "Grabbed, Paralyzed, Restrained, Unconscious, or willing".
Bond with Host (a bond ability) and Warding Shift ("adjacent to a willing ally") are not
drain-family rows; the plan checks each of the seven against its existing table row and
changes only a row that currently drops "or willing". Many more abilities mention a willing
creature in the effect text, not the Requirements; they are out of scope.

### Design

- One GM-set boolean flag on the creature, `flags.pf2e-dungeon-crawl.willing` (default
  false). Willingness is the table's agreement, so the GM sets it, with a
  `setWilling(token, true|false)` API call and a toggle on the token HUD; for a player
  character the GM sets it after the player agrees. The AI never asks a player mid-turn,
  because that would stall the turn.
- Read in the candidate builders where the drain family already tests the creature's
  states, as one more accepted state. A creature without the flag behaves exactly as today.
- Cleared at combat end, so a creature is not willing forever.

## #3245: Confused ended only by a named source: no code, recorded

Extract Memory's critical failure: "As failure, but the creature can only roll to end this
condition if it takes damage from the nymolus themself or if counteracted by an effect of at
least 13th level or 7th rank". The real Confused condition: "Each time you take damage from
an attack or spell, you can attempt a flat check DC 11 to recover from your confusion and
end the condition."

- The module never automates that flat check: Confused is a plain 60-second timer (Extract
  Memory's failure and critical failure both set it). A Confused creature therefore already
  cannot end it early, which is what the critical failure requires. There is nothing to
  restrict, so no record and no damage hook are built.
- Shape scan: only Extract Memory has this exact shape. Rotting Gift (control ends only by
  the Rotting God's death or an effect that removes curses) and Hallucinatory Home (a Will
  save allowed only at the end of a turn in which the creature attacks an ally) restrict
  ending an effect in different ways.
- The plan confirms that nothing in the module ends Confused early. If Confused's
  recovery flat check is ever automated, this restriction needs a record then.

## Approaches

1. Per-ability willing logic. Rejected: seven abilities share the need.
2. A prompt to the player when the AI wants to use the ability. Rejected: it stalls the turn.
3. A GM-set flag read where the drain states are read. **Chosen.**
4. Build an "ended only by" record for Confused. Rejected: nothing in the module ends
   Confused early today.

## Live data shape

A creature flag is read from the actor (`actor.getFlag(MODULE_ID, "willing")`, a boolean); a
token HUD toggle writes the actor's flag. Tests give a live actor with the flag set and unset,
each of the five drain-family texts offered only against a willing target, and the flag
cleared at combat end, alongside the pack shape.

## Left to the builder

The HUD control's placement and label; the exact candidate-builder function where the
state test lives.

## Architecture impact

None expected (a flag, a toggle and a read in an existing builder); the plan refreshes
`docs/architecture.md` if an import edge changes.

## Deployment impact

World reload; no containers or hosts.
