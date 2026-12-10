# Self-effect vocabulary gaps (#1747)

Refs #1747, stays open as the tracker. Capability ticket from the #1589 screen (selfEffectOutsideGrammar gap), extended by #1590.

**Depends on:** #1743 (`docs/superpowers/specs/2026-12-10-timed-self-states-and-teleports-design.md`), which supplies the `timedSelfState` family and `data/npc-timed-self-states.json`.

## Scope

Harden Chitin, Crimson Shroud (2 rows), Beseech the Spirits, Pray to the Rotting God, Recalibrate, Defensive Slam, and from #1590 Hunter's Precision, Imbue Righteousness, Monologue and Hobgoblin Phalanx.

Routed elsewhere by a pointer comment (checked against the target ticket's scope): Commanding Shout (acts on another creature) to #1759; Chant of Dominance, Close Ranks and Asp Stance (effects on others or on a troop, classed `unmodeledTarget` by the audit) to #1762.

## Approaches

1. **Extend #1743's table and family with a few new entry fields (chosen by the owner).** One table, one executor, one audit fixture.
2. A separate `data/npc-self-vocabulary.json` and family. Duplicates apply, expire and recharge logic, and the two would drift. Rejected.

## Design

1. **New optional entry fields** in `data/npc-timed-self-states.json`, pinned by `descriptionHash`: `endsOn` (`moveAction`, `startOfNextTurn`, ...), `onDeath`, `reduceConditions` (with an exclusion list), `permanentCost`, `afterStrike` (run one Strike through the existing Strike path, then apply the effect) and `escalates` (a per-use stack).
2. **Entries.**
   - Harden Chitin: resistance 10 to all damage except mental and spirit, `endsOn: moveAction` (the module sees every move action it executes; a creature that never moves keeps it, as the text says).
   - Crimson Shroud: fast healing 9 for 1 minute and an Interact for +1 AC until the start of its next turn; `onDeath: vanish` flags a defeated token as vanished and posts a GM note. Corpse-reading abilities honoring the flag is #1938.
   - Beseech the Spirits: lifesense 60 ft and all-around vision for 10 minutes, once per day.
   - Pray to the Rotting God: heals 4d6+8, +1 status bonus to attacks for 1 minute, and `reduceConditions` for each valued condition except Slowed; the drawback is read from the real text and pinned by the builder.
   - Recalibrate: heals 125 and permanently deactivates one of its five melee attacks. The AI picks the lowest-damage melee Strike (specifier's call, marked for owner review); a flagged effect disables it and `strikeUsable` (#1051) respects the flag.
   - Defensive Slam: one Strike, then +2 circumstance bonus to AC until the start of its next turn (`afterStrike`); no longer excluded.
   - Hunter's Precision: a stance with +2d8 precision damage, +20 ft ranged increments, and 2d6 persistent bleed on a critical hit.
   - Imbue Righteousness: until the start of its next turn, its Strikes with a wielded weapon gain the holy trait and deal 1d6 spirit to unholy creatures.
   - Monologue: once per round, +1 status bonus to Will saves and +2 to spell damage, growing by that much on each repeat (`escalates`), ending when it cannot act or speak.
   - Hobgoblin Phalanx: +2 circumstance bonus to AC until the start of its next turn.
3. **Executor.** Reuses #1743's `timedSelfState` family, its flagged effects (not `agentSelfEffect`) and its expiry handlers, in `scripts/npc-timed-self-state.mjs`.
4. **Vocabulary and audit.** Each entry's end condition and extras are described to the model. The rows move to modeled, and the table's audit fixture fails on a new unreviewed variant.

## Testing

Each new field with an entry that uses it: the move-action end and a creature that never moves, the vanish flag and GM note, condition reduction excluding Slowed, the Recalibrate choice and `strikeUsable`, `afterStrike`, Monologue's escalation and end, and the fixture.

## Not included (ticketed)

Group-target abilities (pointer comments); corpse code honoring the vanish flag: #1938; the abilities that cast a spell: #1748.

## Architecture impact

None beyond #1743's new file, which the #1743 plan already refreshes.

## Deployment impact

None.
