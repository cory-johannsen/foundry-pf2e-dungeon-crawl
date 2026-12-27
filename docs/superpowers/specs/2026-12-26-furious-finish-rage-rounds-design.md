# Rounds remaining in Rage, and Furious Finish (#3318)

Refs #3318, #3210, #3211, #3212, #3163. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-20-action-feat-choice-allowlists-design.md`.

## Text (pf2e 8.7.2)

Furious Finish (barbarian 2, 1 action, rage): "Make a Strike. If it hits, you gain a circumstance bonus to damage equal to the number of rounds remaining in your Rage (maximum 10). After this Strike, your Rage immediately ends, and you are fatigued until you rest for at least 10 minutes." Rage lasts 1 minute, until you fall unconscious, or until the encounter ends. The pack's `effect-furious-finish` is a ChoiceSet of 1 to 10 plus a circumstance `FlatModifier` on `strike-damage` predicated on `self:effect:rage`, with an unlimited duration; it has no rule that ends Rage or applies Fatigued.

## Premise change

The module need not track rounds remaining. `effect-rage` is a real effect item (1 minute, expires at turn start) and the system exposes `effect.remainingDuration.remaining` in seconds, which the module already reads (`scripts/npc-dispel.mjs`, `scripts/npc-suspended-effects.mjs`). A round is 6 seconds, so the value is `clamp(ceil(remaining / 6), 1, 10)`, read from the live Rage effect when the feat is offered. No new store.

## Design (owner approved 2026-12-26)

1. **Value from the Rage effect:** a pure `rageRoundsRemaining(actor)` in a new leaf `scripts/rage-rounds.mjs`. No Rage effect, or an unlimited or unreadable duration, gives `null` and the feat is not offered.
2. **The choice is narrowed to that one value at offer time** (the list is 1 to 10; only the live value is right, as with #3317's Null Field).
3. **A strike sequence, not just a self effect** (the text says "after this Strike"): a one-action sequence on the existing feat-action machinery (`scripts/feat-action-sequences.mjs`): apply the effect with the computed value; make the Strike; two closed after-steps: remove the Rage effect and apply Fatigued until rest. The bonus applies only on a hit because the damage roll happens only on a hit; Rage ends and the fatigue lands whether or not the Strike hits ("after this Strike").
4. **The Furious Finish effect is removed after the Strike**, since its unlimited duration would otherwise be live again at the next Rage.
5. **Gates:** the Rage effect present (`requiresRaging`), a usable Strike, and a readable remaining time.
6. **Fatigued until rest:** applied with the module's existing "until rest" handling.

My call, flagged for the owner: "rounds remaining" is `ceil(remaining seconds / 6)`, counting the current round.

## Left out

Rage ending early (unconsciousness, encounter end) needs no handling here: the module ends the Rage effect itself and this spec only reads it.

## Plan Task 1

Check that `remainingDuration` is live for a turn-start-expiring effect inside a combat (the `remaining` value in seconds in a real combat), and which "until rest" mechanism the module already has for Fatigued.

## Tests (live-shaped)

A live barbarian with a real Rage effect item and `remainingDuration` in a live combat:

- 60 s left gives 10, 25 s gives 5, 6 s gives 1, and 0 or no Rage gives `null`;
- the row is offered only while raging and its choice narrows to the live value;
- after the Strike, Rage and the Furious Finish effect are gone and Fatigued is present, on a hit and on a miss;
- the ratchet row moves from `off` to the new route.

## Architecture impact

A new leaf `scripts/rage-rounds.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

World reload (module code under `scripts/`).
