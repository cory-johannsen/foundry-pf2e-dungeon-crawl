# Per-feat allow-list review: the several-free-picks group (#3334)

Refs #3334, #3214, #3359, #3360, #3320, #3164. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-20-choice-effect-code-groups-design.md` (group 1).

## Correction to the ticket

Its five feats are four. Inventive Offensive shipped under #3360 (`scripts/inventive-offensive.mjs`, a reviewed entry and a ratchet row); the review record only notes it as done. The #3359 code is merged (`applyChoice` takes an ordered pick list; `allowedChoices` may be keyed by the rule's flag). All four texts and effects were read (pf2e 8.7.2).

## Decisions (owner approved 2026-12-26)

| Feat | Text and effect | Decision |
|---|---|---|
| Mineral Deposits (dragonblood, 1 action, once per hour) | "Choose cold iron or silver and a claw, jaws, or tail unarmed attack that you have. Until the end of your turn, your Strikes with the chosen unarmed attack count as being made of the chosen metal. At 17th level, you can choose adamantine." Two ChoiceSets (material, attack); unlimited-duration effect. | Build. Material: `cold-iron`, `silver` (adamantine at 17+ is the pack's own `self:level` predicate). Attack: `claw`, `jaws`, `tail`, filtered to the unarmed attacks the actor owns (a choice with no matching Strike does nothing). Ends at the end of the turn through the Inventive Offensive ending path. |
| Mutate Weapon (fleshwarp 5, 1 action) | "Select one unarmed attack you gained with Living Weapon. The damage die increases by one step until the end of your turn. In addition, choose either reach 10 feet or a +1 status bonus to attack rolls." Target options gated by `living-weapon:<attack>` roll options; bonus `reach` or `accuracy`; expires at turn end. | Build. Target: all five, narrowed by the system's `living-weapon:*` roll options. Bonus: `reach` and `accuracy`. |
| Shielding Wave (merfolk, 1 action, water) | "The first time you take acid or fire damage, you gain resistance equal to half your level (minimum 1), or your level if you are submerged in water, already Cast a Spell with the water trait, or used another water-trait ability this turn." ChoiceSets: type (`acid`, `fire`) and divisor (`2` dry, `1` wet). | Build. Type: both. The divisor is computed from live facts: `1` when the actor is in a `submerged` terrain region or has used a water-trait action this turn, else `2`, through the #3320 `choiceFrom` mechanism. |
| Exploding Bullet (magus 4, 1 action) | "Requirements: You're wielding an unloaded firearm. Interact to reload your firearm, creating an arcane round of fire or sonic energy. The Strike gains the arcane trait and the energy trait; scatter 5 feet (or +1 splash). The bullet disappears if not fired by the end of your next turn. If the firearm takes more than 1 action to reload, you need to use Exploding Bullet for all the actions." ChoiceSets: energy; the firearm (owned weapons in the firearm group). | Build as a reload feat on #3164's reload-feat machinery: requires a wielded unloaded firearm, performs the reload, then applies the effect. Energy: both. Firearm: the wielded unloaded one, picked automatically. |

## My calls (flagged for the owner)

- Shielding Wave at level 1: the text says "minimum 1" but the pack's rule is `floor(level / divisor)`, giving 0. The system is followed; the discrepancy is a named limit.
- Shielding Wave "the first time": the pack's `Resistance` applies to every hit until the effect ends. System behaviour; noted, not patched.
- Exploding Bullet: only firearms that reload in one action are offered; multi-action reloads (every action spent on the feat) are a named limit.

## Left out

Exploding Bullet's volatile spark special; Inventive Offensive (done).

## Plan Task 1

Confirm the system's `living-weapon:*` roll options are readable on a live actor for the predicate; how Mineral Deposits' unlimited effect is removed at turn end (Inventive Offensive's ending is the model); which turn-state field records a water-trait action this turn.

## Tests (live-shaped)

Live characters with real unarmed Strike items (claw only; claw and jaws), real firearm items and a submerged region:

- Mineral Deposits offers only the owned attacks and the metals, and removes the effect at turn end;
- Mutate Weapon offers only the Living Weapon targets and both bonuses;
- Shielding Wave picks divisor 1 while submerged or after a water action, else 2;
- Exploding Bullet is offered only with an unloaded one-action firearm, reloads it and applies the effect;
- the ratchet record (`tests/fixtures/stance-choice-review.json`) has a row for each feat.

## Architecture impact

None expected (entries and flags in existing modules; the plan checks).

## Deployment impact

World reload (module code under `scripts/`).
