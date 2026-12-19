# The Pleroma's spheres of creation and oblivion (#2981)

Refs #2981, #2766, #1613, #1574. Builds on the spell-region Regions and sweep (`scripts/spell-region.mjs`, #2115), the zone Region behaviours (`scripts/prose-zones.mjs`), the #915 save engine and the module's instant-death path.

## Problem

Texts (pf2e 8.7.2, Pleroma, level 20, Monster Core):

- **Generate Sphere** (2 actions; concentrate, divine; vitality for creation, void for oblivion): "The pleroma manifests a 2-foot-diameter sphere of energy: either a white sphere of creation that hovers above their left hand or a black sphere of oblivion above their right. A sphere vanishes after 1 minute, when it is more than 300 feet from the pleroma, or when the pleroma Generates a Sphere of that type again. A sphere of oblivion winks out of existence when it vanishes, but a sphere of creation explodes in blinding light: each creature in a 30-foot emanation must succeed at a Fortitude save (DC 43) or be permanently Blinded. This is a light effect."
- **Propel Sphere** (1 action; concentrate, divine): "Requirements: the pleroma has a sphere active. The pleroma makes one of its spheres fly 10 feet in any direction, ignoring difficult terrain and greater difficult terrain. A sphere of creation creates new matter in its path, which the pleroma can have manifest as normal, difficult or greater difficult terrain, or a cube of solid matter. A sphere of oblivion destroys unattended objects it touches, though larger objects are destroyed at a rate of one 10-foot cube per round of contact. The sphere can enter the space of a creature; when it does, the creature takes 20d6 damage with a Fortitude save (DC 43). This is an incapacitation effect. Success: no damage, and the creature is pushed out of the sphere to the nearest open space of the GM's choice. Failure: full damage (vitality for creation, void for oblivion, damaging any type of creature regardless of its normal immunities), then pushed out. Critical failure: as failure, but double damage. A creature reduced to 0 HP is slain instead of being pushed out, merged with new matter or completely destroyed; it can be restored only through a Wish ritual or similarly powerful effect. This is a death effect."

The module has no mobile marker, so Generate Sphere alone would leave a sphere with no use. The Pleroma's other items are passives and Reality Twist, a separate reaction; none involves a sphere.

## Design

1. **The sphere is a Region.** A one-square Region (the module's smallest unit) flagged `pleromaSphere` with the owner's combatant id, the kind (creation or oblivion) and the creation time, labelled and coloured white or black, following the spell-region precedent. The pleroma may hold one sphere of each kind.
2. **Generate Sphere.** One reviewed entry pinned by `descriptionHash` (2 actions), two candidates, one per kind. The sphere is placed in an open square adjacent to the pleroma, toward the nearest enemy. The AI offers a kind only when none of that kind is active, so it never regenerates and never explodes one that way.
3. **Lifetime.** A sphere vanishes after 1 minute of world time, when more than 300 feet from the pleroma (checked whenever the sphere or the pleroma moves), or when a sphere of that type is generated again; the existing spell-region sweep carries the timing, and the sphere is removed when the combat ends (without exploding). A sphere of oblivion simply disappears. A vanishing sphere of creation explodes: each creature within 30 feet of the sphere's square, with line of effect, rolls Fortitude DC 43, and a failure or critical failure makes it permanently Blinded (the pleroma and its allies included, as the text says): the native condition, flagged permanent, a light effect.
4. **Propel Sphere.** One reviewed entry (1 action), offered when a sphere is active. The sphere moves up to 10 feet (2 squares) in a straight line toward the chosen enemy, ignoring terrain, and the Region moves to the new square. Each creature whose space the sphere enters, the end square included, rolls Fortitude DC 43. Success (and critical success, treated as success) takes no damage and is pushed to the nearest open square, chosen deterministically. Failure takes 20d6 vitality (creation) or void (oblivion) damage, ignoring the creature's immunities, then is pushed out; critical failure takes double. A creature reduced to 0 HP is slain, not pushed, through the module's existing instant-death path; the card notes that only a Wish ritual restores it. Incapacitation: a creature of higher level than the pleroma improves its save result by one degree through the engine's existing handling. A sphere ending more than 300 feet from the pleroma vanishes by rule 3.
5. **Not modelled.** Matter created by a sphere of creation (a GM note; the AI never manifests terrain), the destruction of unattended objects by a sphere of oblivion (a GM note; the module does not track objects), and Reality Twist.
6. **The AI.** Propel Sphere is offered when a sphere is active, preferring the destination that crosses the most enemies and no allies, and oblivion's path over creation's when both are active. Generate Sphere is preferred early in the fight when no sphere is active.
7. **Display.** The cards name the sphere kind, the save, the damage and the push; the explosion lists each creature blinded.

## Owner-review points

A critical success on Propel Sphere is treated as a success (the text lists success, failure and critical failure only). A sphere is removed when the combat ends without exploding (the text's "vanishes" conditions do not include combat ending, so this is the module's lifetime rule, as for spell regions). A creature at 0 HP is slain and the card notes only a Wish ritual restores it.

## Testing

Generate Sphere places a Region of each kind; a kind already active is not offered; the lifetime ends a sphere after 1 minute, beyond 300 feet, or on regeneration. A vanishing sphere of creation blinds creatures within 30 feet that fail or critically fail and spares those that succeed; oblivion vanishes without effect. Propel Sphere moves the Region up to 10 feet; a creature in its path rolls the save and each degree gives the stated result; damage ignores immunities, doubles on a critical failure, a creature at 0 HP is slain, a successful creature is pushed to an open square; the incapacitation shift applies; a changed text disables the entry. Fixtures carry the live shape of the Region (shapes, flags) and the actor's saves and immunities as well as the compendium shape.

## Architecture impact

A new module for the sphere; the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
