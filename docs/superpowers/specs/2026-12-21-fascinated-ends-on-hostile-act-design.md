# Fascinated ends on a hostile act (#3297)

Refs #3297, #2765, #2764, #1102. Date 2026-12-21.

## Real text and what pf2e automates

pf2e `conditions/fascinated.json` (8.7.2): a -2 status penalty to Perception and skill checks, and "This condition ends if a creature uses hostile actions against you or any of your allies." The condition item carries only the `FlatModifier`; the ending is prose and pf2e automates nothing of it. The GM Screen journal and Sanctuary use "hostile action" undefined, so no pack text defines it.

The module today: `onAttackedByAnyone` (#2764, `scripts/ongoing-schedule.mjs:273`) frees a carrier of one of the module's own ongoing records when anyone attacks it or an ally; `onDamaged` (#2765) reacts to damage; #1102's `handleAttackEndsCompulsion` ends Fascinated only for a creature fascinated by a sustained effect and only when it is the one attacked. A Fascinated condition from any other source is never ended.

## Design (owner approved 2026-12-21)

**"Hostile action" for this rule** is exactly what the module can see:
1. an attack roll (a Strike or a spell attack) by a creature against the Fascinated creature or one of its allies (today's signal);
2. damage dealt to them by a creature's action (the `damageTaken` update with a known origin creature). Persistent damage, falling and hazards have no origin creature and do not count.

Anything else (a save-based ability, a non-damaging condition) is the GM's call; the Fascinated card says so in one line.

**Allies** are `alliesOf` (which respects a controlled creature's side). A creature never hostile-acts on itself. The text is followed literally: a creature attacking an ally of the Fascinated creature counts even if the attacker is also one of its allies.

1. **`scripts/fascinated-ends.mjs` (new).** `endFascinatedOnHostile(combat, victim, actorId, deps)`, run from the attack-roll message seam and the `updateActor` damage seam. For every combatant carrying the native Fascinated condition (any source) that is the victim or has the victim as an ally, it removes the condition; if a module record granted it, the record ends through `endOngoing`.
2. **Luring Cry is a specific rule over the general one.** Its text: when the leucrotta attacks, Fascinated "ends only for the creature that is attacked". The leucrotta's own attacks therefore follow that entry's `attacked` rule (only the attacked creature), not the general rule. Every other creature's hostile acts use the general rule.
3. **#1102 is folded in.** The general rule covers the sustained-effect case, so `handleAttackEndsCompulsion` and the new handler become one path and nothing is processed twice. The #1102 effect widens (attacks on allies now end it), matching the text.
4. Combat only; out of combat the GM adjudicates.

## Tests (live-shaped)

An unlinked synthetic actor with the native Fascinated condition read live. An attack on the creature ends it; an attack on an ally ends it; damage from a creature ends it and persistent damage does not; the leucrotta's attack on a different Luring Cry victim leaves this one Fascinated; another creature's attack on that victim ends it; a GM-applied Fascinated is covered; a sustained-effect Fascinated is processed once.

## Architecture impact

New `scripts/fascinated-ends.mjs`, imported by `scripts/combat-leaves-4.mjs` and `scripts/module.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
