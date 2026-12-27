# The actual cover level as a derived choice value: Take Cover and the Cover feats (#3339)

Refs #3339, #3214, #1441, #991, #3359. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-20-choice-effect-code-groups-design.md` (group 3).

## What was found

`other-effects/effect-cover` is one `ChoiceSet` whose values are objects `{bonus, level}`: lesser +1, standard +2, greater +4, greater-prone +4 (prone only). `scripts/cover-calc.mjs` (#1441) already computes the actual cover between two combatants. Of the four feats the ticket names, only Take Cover needs the derived level; the other three have a fixed level and need different gates (pf2e 8.7.2).

| Feat | Text | Level | Decision |
|---|---|---|---|
| Take Cover (basic action, 1 action) | "Requirements: You are benefiting from standard cover, are near a feature that allows you to take cover, or are prone. If you would have standard cover, you instead gain greater cover (+4). Otherwise, you gain standard cover (+2). If you're prone, you gain greater cover against ranged attacks. Take Cover lasts until you move from your current space, use an attack action, become unconscious, or end it as a free action." | Derived from cover-calc | Build. The AI does not offer Take Cover today. |
| Shield Wall (champion, fighter 6, reaction) | "Trigger: Your shield is raised and an adjacent ally Raises a Shield. Both you and the triggering creature have Standard Cover as long as you remain adjacent and both have your shields raised." | Fixed: standard | Never offered for now: it needs a "Raise a Shield" trigger event and a watcher that ends the cover when adjacency or either shield is lost; neither exists. |
| Barrier Shield (Spell Trickster, spellshape) | "When you cast [a barrier spell], you can modify it to create a solid barrier you can use for Cover... you can spend an action to Take Cover to gain standard cover from it." | Fixed: standard | Never offered: the cover calculator cannot represent a spell-created barrier object. |
| We Are One (mythic Beast Lord, passive) | "You and your united companion... provide Lesser Cover to one another" when sharing spaces. | Fixed: lesser | Never offered: a passive state; the module has no united-companion or shared-space model. |

## Design for Take Cover (owner approved 2026-12-26)

1. The derived level: a pure `takeCoverLevel(actor, combat)` in a new leaf `scripts/take-cover-level.mjs`. It computes `coverBetween` from each opposing combatant to the actor and takes the best level: prone gives `greater-prone`; existing standard gives `greater`; otherwise `standard`. The choice is baked in with `applyChoice` (#991, #3359) as one allowed value, so the AI never picks a level it has not earned.
2. Requirement gate: offered only when the actor currently has standard cover against some opponent, or is prone, or is adjacent to a feature that gives cover.
3. Ending: the effect is removed when the actor changes space, makes an attack action or becomes unconscious (the module's move and attack hooks; Plan Task 1 finds the existing "ends on move" watch); combat end also removes it.

My calls, flagged for the owner: "a feature that allows you to take cover" is read as an adjacent wall segment or cover item (the cover-items data cover-calc uses), because the text does not define it; the level is the best against any opponent (cover is attacker-relative and the effect is a single level), not the nearest.

## Left out

Shield Wall's trigger and watcher, Barrier Shield's barrier object and We Are One's shared-space model: each stays a recorded "never offered" row with its reason, and the reporter is asked for tickets.

## Plan Task 1

Confirm the `coverBetween` input shape for a live combatant pair, which watch ends a self effect on movement, and how Take Cover is added as a basic-action candidate.

## Tests (live-shaped)

Live tokens on a real grid with a wall segment and an obstacle:

- a creature with standard cover gets `greater`, one with none beside a wall gets `standard`, a prone one gets `greater-prone`;
- a creature in the open and not prone is not offered it;
- the effect is removed after a move or an attack;
- the three never-offered rows are in the ratchet record with their reasons.

## Architecture impact

A new leaf `scripts/take-cover-level.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

World reload (module code under `scripts/`).
