# Trigger-timed self effects: Guided by the Stars, Living Fortification, Recall Under Pressure (#3319)

Refs #3319, #3210, #3211, #3212, #2051. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-20-action-feat-choice-allowlists-design.md`.

## Texts and decisions (pf2e 8.7.2)

| Feat | Text | Seam | Decision |
|---|---|---|---|
| Guided by the Stars (lizardfolk 5, fortune, once per day) | "Trigger: You are about to attempt a skill check or saving throw. You roll twice and take the better result. If it's night and you can see the stars, you gain a +1 circumstance bonus." The effect is a `RollTwice` (keep higher) with `removeAfterRoll`; the system consumes it on the next roll of the chosen kind. | A pre-roll step in the module's own save funnel for AI-controlled characters. | Build, for saving throws only: apply the effect with the `saving-throw` choice immediately before a module-rolled save; removal is the system's. |
| Living Fortification (gunslinger, free) | "Trigger: You roll initiative. Interact to draw a firearm or crossbow. You then position that weapon defensively... +1 circumstance bonus to AC until the end of your first turn, or +2 if the chosen weapon has the parry trait." | The #2051 initiative-timing seam (`scripts/npc-initiative-actions.mjs`, `data/npc-initiative-actions.json`, run from `applyInitiativeReactions`). | Build: a new reviewed, hash-pinned row `livingFortification`. It draws a firearm or crossbow through the existing draw helper, then applies the effect with bonus 2 for a parry weapon, else 1. The effect already ends at the end of the turn. |
| Recall Under Pressure (background, fortune, once per day) | "Trigger: You attempt to Recall Knowledge during a combat... If the information you recall ends up being helpful and positive in an obvious way before your next turn, draw a random harrow card. +1 status to saves for the encounter, or +2 if from the suit of Books." | None. | Record as never offered: the benefit turns on a GM judgement the module cannot read, and the character AI has no combat Recall Knowledge action to attach the trigger to, so offering it would burn the daily use for nothing. |

## My calls (flagged for the owner)

- Guided by the Stars covers saves only: an AI character's skill checks are actions it chose itself, so there is no "about to attempt" moment worth a daily use; saves are the rolls that can hurt it.
- The +1 night bonus is never granted: the effect's predicate needs `night-time` and `can-see-stars`, which never exist underground. That is the correct RAW outcome, not a gap.
- Use policy: spent on the first module-rolled save against a hostile effect in the encounter, then the daily frequency is marked used through the module's existing frequency record.

## Left out

Other trigger-timed feats beyond these three; the reporter can be asked if more turn up.

## Plan Task 1

Confirm the save funnel for characters has a pre-roll point that can create an effect first (the system reads `RollTwice` from the actor at roll time), and that the #2051 table and `applyInitiativeReactions` handle a character combatant and not just an NPC.

## Tests (live-shaped)

A live lizardfolk character with the real feat item and effect, and a live gunslinger with a real firearm item, through the funnel and the initiative path:

- the save is rolled with the effect present, the effect is consumed after one roll, and the daily frequency is marked;
- a second save the same day does not re-apply it;
- Living Fortification draws the weapon and gives +2 with a parry weapon and +1 without;
- Recall Under Pressure is never offered;
- a changed description disables the new initiative row;
- the three ratchet rows move from `off` to their routes.

## Architecture impact

A new row and a small step in existing files; the plan checks `docs/architecture.md`.

## Deployment impact

World reload (code and `data/`).
