# Distracting Halfling: a Tumble Through step and a defender-side effect (#3610)

Refs #3610, #3599, #909, #947. Date 2026-12-21.

## What the pack and code say (pf2e 8.7.2)

- **Distracting Halfling** (Krell, level 2, 1 action): "Requirements: Krell has taken 2 actions. Effect: Krell scuttles around underfoot and behind a foe to leave them open to an attack by an ally. He attempts to Tumble Through a single creature's space. If he's successful, that creature is Off-Guard to the next attack made against them before Krell's next turn." No pack effect exists (the ally-buff audit says "no linked effect item (prose-only)").
- **pf2e ships the action**: `game.pf2e.actions.tumbleThrough` (Acrobatics against Reflex DC, `action:tumble-through` roll option), and the module already drives system skill actions that way for trip, shove and grapple (#909). The module has no Tumble Through support: no `tumble` appears anywhere in `scripts/`.
- **The module lacks a "has taken 2 actions" requirement.** The event-history predicates are `lastActionWas`, `dealtDamageSince` and `heldCreatureTookDamage` only.
- **The shape is shared.** Eight pack abilities pair a Tumble Through with an Off-Guard rider: Distracting Halfling, Tumble Behind (Romi Bracken, both Drandle Drengs), Unexpected Angle (Leaping Thief), Disorienting Tumble (two Shino Hakusa levels), Shadowplay (Wayang Whisperblade). Most are attacker-side (Off-Guard against the actor's own next attack, the #947 mark shape); only Distracting Halfling is defender-side.
- **#3599's lifecycle** supplies the defender-side end ("next attack made against them"); its table row for Distracting Halfling is inert without an applied effect.

## Design (owner approved 2026-12-21)

1. **A reusable Tumble Through step.** New `scripts/tumble-through.mjs` with `tumbleThroughStep(combat, combatant, target)`. It calls the system's own `game.pf2e.actions.tumbleThrough` against the chosen creature (the #909 pattern, so roll options and notes apply), reads the degree through the action's callback and returns `{ degree, success }`. Other abilities can reuse it; this spec wires only Krell's.
2. **Movement (a specifier call).** On success Krell is placed in the nearest free square on the far side of the target within his Speed, through the existing movement seam. If no such square is free, the check still resolves, the effect still applies and a GM line says "the GM places Krell". On failure the text says nothing about movement, so none is applied here.
3. **A "taken N actions" requirement.** New predicate `{ type: "actionsTaken", atLeast: 2 }` in `scripts/creature-events.mjs` (with `predicateProblems`), counting executed actions in the creature's current-turn log.
4. **The effect is built by the module.** `Effect: Distracting Halfling` is built on the target: a `GrantItem` of pf2e's Off-Guard condition, so it affects every attacker, and the condition is removed with the effect. It carries the #3599 stamp (`endsOnIncomingAttack`, any attack, any attacker) and expires at the start of Krell's next turn. The #3599 row is keyed by this module effect's slug, and its hash pins the module's own fixed description text, not a pack text.
5. **The row.** A `distracting-halfling` entry in `data/npc-event-history-abilities.json`, hash-pinned to Krell's text, with requirement `actionsTaken >= 2`, cost 1, and a rider `tumbleThenEffect`. It leaves the ally-buff audit's prose-only list.
6. **Left out.** The seven attacker-side relatives and Unexpected Angle's alternative trigger (a Leap above a foe). They are listed in the audit as sharing `tumbleThroughStep`; the reporter is asked to ticket them if the owner wants.

## Tests (live-shaped)

An unlinked Krell with the real action item and a target token:

- The ability is not offered before 2 actions and is offered at 2.
- A successful Tumble Through applies the effect to the target; a failed one does not.
- The first attack against the target (any attacker) ends the effect, and Off-Guard goes with it, with the AC penalty applying to that attack.
- An unused effect lapses at the start of Krell's next turn.
- With no free far-side square, the effect still applies and a GM line posts.
- A changed pack text disables the row.

## Architecture impact

New `scripts/tumble-through.mjs`, imported by the event-history executor in `scripts/combat-leaves-4.mjs`; `scripts/creature-events.mjs` gains a predicate. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
