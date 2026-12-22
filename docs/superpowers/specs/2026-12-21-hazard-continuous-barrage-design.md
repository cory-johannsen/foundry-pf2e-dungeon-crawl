# Hazard capability C: Continuous Barrage and the Poisoned Dart Gallery (#3446)

Refs #3446, #3251, #3028, #2311. Builds on capabilities A and B (#3390). Date 2026-12-21.

## The capability, corrected

The ticket words capability C as "a free action at the start of each creature's turn". The pf2e 8.7.2 text of the Poisoned Dart Gallery says otherwise:

- **Routine (1 action):** "The trap launches one dart against every creature in the gallery." This is capabilities A and B (`runRoutine`, a `hazardArea` step).
- **Continuous Barrage (free action):** "Trigger: A creature within the active gallery finishes an action. Effect: The trap makes a poisoned dart Strike against the triggering creature." It fires on every action a creature finishes, not at a turn start.
- **Poisoned Dart:** Strike +21, 3d4 piercing, no multiple attack penalty, attack effect `flesset-poison`.
- **Flesset Poison:** Fortitude DC 22, maximum 6 rounds; Stage 1 1d6 poison and Clumsy 1, Stage 2 2d6 and Clumsy 2, Stage 3 3d6 and Clumsy 3, each for 1 round.
- **Dart Volley (reaction):** a Strike on a creature that enters or ends its turn in the hallway, then rolls initiative. It stays with the GM (the row's reviewer note records it), like Unmask in #3251's rows.

The module has the `hazard-reactions.json` machinery (a trigger kind and a `strike` resolve kind), but no "creature finished an action" seam, and `data/npc-afflictions.json` has no Flesset Poison row.

## Design (owner approved 2026-12-21)

1. **A new `actionFinished` trigger kind** joins `HAZARD_TRIGGER_KINDS`, resolved by the existing `strike` kind with no multiple attack penalty. The Continuous Barrage entry goes in `data/hazard-reactions.json`, hash-pinned to its text, as a free action (it does not use the reaction budget).
2. **New `scripts/hazard-action-trigger.mjs`** fires it when the hazard is active (a joined complex hazard, not disabled or destroyed) and the acting creature stands in the hazard's area (`hazardAreaFor`, capability A). The hazard's own actions and darts never trigger it, so there is no loop.
3. **The seam, by creature type.**
   - **AI creatures:** one fire after each applied agent action, from the existing action-record call in `combat-leaves*.mjs`.
   - **Player characters:** the module cannot see action boundaries reliably, so it never auto-fires on a PC. Each action-use chat message (an attack roll, a spell cast, a skill check or an action card; never a damage or save roll) whispers the GM a one-click "Continuous Barrage" button for that message. The PC count stays the GM's call. This is a specifier call, to avoid inventing a rule.
4. **The routine row.** `data/hazard-routines.json` gains one reviewed row for the Poisoned Dart Gallery: a `strike` step at `hazardArea`, hash-pinned. Dart Volley stays with the GM, recorded in the reviewer note.
5. **Flesset Poison** is a reviewed affliction row in `data/npc-afflictions.json`, from the pack text and hash-pinned. The plan checks that a hazard Strike's `attackEffects` reaches the afflictions table; if it does not, that wiring is part of the plan.
6. **The audit.** The Poisoned Dart Gallery row of `tests/fixtures/hazard-routine-audit.json` flips from unsupported to modelled, with its reason.

## Tests (live-shaped)

A live-shaped hazard actor (`type: "hazard"`, `isComplex`, `routine` an HTML string) and tokens inside a module room:

- A creature in the gallery finishing an action draws one dart; one outside draws none.
- A disabled gallery draws none.
- A PC action message whispers the button and does not fire.
- The hazard's own dart does not re-trigger it.
- A changed text disables the entry.
- The Flesset stage applies on a failed save.

## Architecture impact

New `scripts/hazard-action-trigger.mjs`, imported by `scripts/module.mjs` and the combat-leaves seam. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
