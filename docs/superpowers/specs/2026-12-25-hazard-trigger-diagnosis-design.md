# Hazard action triggers: say why a joined hazard did not fire (#3708)

Refs #3708, #3446, #3678. Date 2026-12-25.

## What I found

- The gates are in `fireActionFinished` and `barrageSources` (`scripts/hazard-action-trigger.mjs`). The first returns early when this is not the active GM's client or the action was not performed. The second skips a hazard combatant with no token, a disabled or destroyed hazard (`hazardActive`), no matching `actionFinished` entry, or no room area holding the creature.
- **Not every skip is a problem.** A creature outside the hazard's room, a hazard not yet joined, a hazard's own action and an unperformed action are the normal state of an encounter; whispering for them would be noise at every action.
- **Real setup problems** are: no token on the combatant, a hazard disabled or at 0 HP while still in the combat, a renamed actor, a changed text, and a hazard with no module room under its centre. The changed-text case already has a memoed drift whisper.
- Only the active GM's client runs the trigger; a client that is not the active GM cannot report anything, and with no GM online nothing in the module runs at all.

## Design (owner approved 2026-12-25): diagnose only real setup problems, once per session per cause, from the active GM only

1. **A pure diagnosis function** `whyBarrageSkipped(combat, combatant, deps)` in a new leaf `scripts/hazard-trigger-diagnosis.mjs`. For each hazard combatant in the combat that is the module's own gallery by exact name or by `system.slug`, it returns a cause only when a setup problem blocks it: `no-token` (the combatant has no token on the scene), `disabled` (`trapDisabled` set), `destroyed` (HP 0 or below), `renamed` (the actor's slug matches an entry's hazard but its name does not: the "name miss"), `no-room` (`hazardAreaFor` returns null: no module room under the hazard's centre). The changed-text case keeps its existing whisper, the only report for that cause.
2. **Plain wording:** each cause is one sentence naming the hazard and the fix, e.g. "Poisoned Dart Gallery is joined to the combat but its token is not on this scene" or "... is named 'Dart Gallery' but the module only recognises its compendium name".
3. **Once per session per cause:** a module-scope set keyed `hazardActorId|cause` suppresses repeats until the page reloads.
4. **Only the active GM's client reports.** The call sits after the existing `isGM` gate in `fireActionFinished`, and in `onActionMessage` for a player's action. A client that is not the active GM stays silent by design; the README says so and nothing claims the module can explain "no active GM".
5. **Silent by design:** a creature outside the room, an unjoined hazard, an unperformed action, a hazard's own action and the re-entrancy guard.
6. **Left out:** a settings toggle for the whispers, and other hazards' triggers (this file's `actionFinished` kind only).

## Tests (live-shaped)

An unlinked Poisoned Dart Gallery with its real pack items, combatants as live documents:

- Each of the five causes produces one whisper naming the hazard.
- The same cause twice in a session produces one whisper.
- A creature outside the room, an unjoined hazard and an unperformed action produce none.
- A client that is not the active GM produces none.
- A renamed actor with the right slug is reported; a different hazard entirely is not.

## Architecture impact

New leaf `scripts/hazard-trigger-diagnosis.mjs`, imported by `scripts/hazard-action-trigger.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
