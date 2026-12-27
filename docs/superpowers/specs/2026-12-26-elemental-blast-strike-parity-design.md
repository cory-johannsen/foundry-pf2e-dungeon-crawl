# Strike-path pieces missing from the AI Elemental Blast (#3011)

Refs #3011, #2919, #2494, #2288. Date 2026-12-26. Its parent #2919 is built (the AC-bonus reactions).

## The question

The Strike path (`scripts/dungeon-combat.mjs`) also runs `lightFlatCheckMisses`, `withCoverBonus`, `applyOtherTriggeredReactions`, `applyAllyAssistReactions` (with `preAttackAssist` before the roll) and `resolveShieldBlockForHit`. None runs for `executeElementalBlast`. For each, what does RAW (pf2e 8.7.2) say applies to an impulse attack (an attack-trait attack roll against AC, no Strike item)?

## Design (owner approved 2026-12-26)

| Piece | RAW | Decision |
|---|---|---|
| Concealed or hidden flat check (`lightFlatCheckMisses`) | Concealed: a flat DC 5 "when targeting you with an attack, spell, or other effect"; Hidden: DC 11; area effects exempt. A blast is an attack. | Build. Before the roll, as the Strike path does; a failed check makes the blast miss. |
| Cover (`withCoverBonus`) | Cover gives a circumstance bonus to AC against attacks (Take Cover: +2 standard, +4 greater). The blast is an attack roll against AC. | Build. The roll runs inside the same temporary cover effect. |
| Shield Block (`resolveShieldBlockForHit`) | Trigger: "you would take physical damage (bludgeoning, piercing, or slashing) from an attack": the damage must be physical, not the attack's kind. | Build, for physical blast types only. A fire, cold or electricity blast cannot be blocked; an earth or wood blast (bludgeoning or piercing) can. The collector already reads the damage types from the roll. |
| Attack-triggered counter-Strikes (`applyOtherTriggeredReactions`) | Each reaction's own trigger text decides. | Build per row. A row whose pinned text says "attack" applies; a row that says "Strike" does not. Plan Task 1 audits the table and adds a reviewed `onImpulseAttack` flag per row (default off). |
| Ally assists (`applyAllyAssistReactions`) | Instant Return needs "a ranged attack using ammunition"; Redirecting Shot needs "a thrown weapon or ammunition": neither fits a blast. Fake Out is "an ally is about to use an action that requires an attack roll", which fits. | Instant Return and Redirecting Shot: recorded not applicable. Fake Out: build through its pre-roll seam (`preAttackAssist`), not the post-roll function the ticket names. |

## Implementation

A new leaf `scripts/blast-attack-parity.mjs` holds the five wrappers. `executeElementalBlast` (`scripts/elemental-blast.mjs`) takes them through its existing `deps`, and `scripts/dungeon-combat.mjs` wires them with one-liners, as for the other cores (`OSTENTATIOUS_RELOAD_CORE`). The order mirrors the Strike path: flat check; Fake Out's pre-roll assist; the roll inside the cover wrap; counter-Strikes; the existing #2919 AC-bonus reactions; damage; Shield Block. New combat code stays out of `dungeon-combat.mjs` (#2388).

## Flagged for the owner

The Shield Block reading (any physical-damage attack, including an impulse) is mine, from the trigger's own words.

## Left out

Strike riders (settled in #2919: none applies); Instant Return and Redirecting Shot (recorded not applicable with the reason).

## Tests (live-shaped)

A live kineticist NPC, a live target with a raised shield and tokens on a real grid, through `executeElementalBlast`:

- a concealed target makes a flat-check miss on DC 5, a hidden one on DC 11;
- cover adds its bonus to the roll's AC;
- Shield Block is offered against an earth blast and not against a fire one;
- a counter-Strike row flagged `onImpulseAttack` fires and a Strike-only row does not;
- Fake Out adds its Aid modifier before the roll;
- Instant Return and Redirecting Shot are not offered;
- each reaction is spent once.

## Architecture impact

A new leaf `scripts/blast-attack-parity.mjs`, wired from `scripts/dungeon-combat.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code under `scripts/`).
