# Trick Shot (#2251)

Refs #2251, stays open as the tracker. Left out of #1876 (`docs/superpowers/specs/2026-12-12-gunslinger-misfire-feats-design.md`). Texts are from pf2e 8.7.2 (Gunslinger feats).

**Builds on:** `scripts/firearm-state.mjs`, the destructible cover items of #96 (`scripts/cover-items.mjs`), #1935's Scene Marker Regions and the module's basic-save damage path.

## Problem

Trick Shot (Gunslinger, level 10, 2 actions): "Requirements: you're wielding a loaded crossbow or firearm. You shoot not at your foe but at an object nearby. Make a Strike with your firearm against an AC equal to an easy DC for your level. On a success, instead of hitting your foe, your attack hits an object behind or to the side of your target, creating one of the following effects. The GM might determine that a different AC is appropriate or that a particular effect isn't a valid option, such as using the explosive barrel option when there's no such object on the battlefield." The effects are **Dislodge Object** (an unattended object of no more than 2 Bulk is knocked up to 10 feet) and **Explosive Barrel** (the object explodes in a 20-foot burst; creatures take (6 + floor((level - 10) / 2))d6 damage, basic Reflex save against the Gunslinger's class DC; the damage type is chosen by the GM).

## Approaches

1. **Model Explosive Barrel only, against module barrels and `explosive` Scene Marker Regions (chosen).**
2. Leave the feat out. It has one clean combat effect. Rejected.
3. Let the model name any object it sees. The module cannot tell a barrel from a crate. Rejected.

## Design

1. **The entry.** A reviewed entry pinned by name and description hash; a changed text disables it. The cost is read from `system.actions.value`. Requirement: a loaded crossbow or firearm, read through the existing firearm state.
2. **The objects.** A barrel placed by the cover items or a Scene Marker Region labelled `explosive`, in sight and within the weapon's range. With none, nothing is offered. The model picks a foe it could Strike and an object together, the object sitting behind or beside that foe.
3. **The Strike.** A firearm Strike against an AC equal to an easy DC for the Gunslinger's level (the level DC table minus 2), using the Strike's normal attack roll, multiple attack penalty and ammunition spend, so a misfire follows the same rules as any firearm Strike.
4. **On a success.** The Strike hits the object instead of the foe. The object is destroyed and a 20-foot burst centred on it deals (6 + floor((level - 10) / 2))d6 damage; creatures in the burst make a basic Reflex save against the Gunslinger's class DC through the basic-save damage path. The damage type is read from a flag on the object, defaulting to fire.
5. **On a failure.** Nothing is hit or destroyed; the Strike's ammunition is still spent.
6. **Dislodge Object.** Left out: moving an unattended object of up to 2 Bulk has no combat result the module can track, so the GM rules it by hand.
7. **Display.** The card names the object, the burst's targets, their saves and the damage each took.

## Owner-review points

The object must be near the foe, and the Strike's range is used rather than a distance from the foe because the text gives none. The default damage type is fire, which the GM can change per object with the flag.

## Testing

Offered only with a loaded firearm and a module barrel or `explosive` Region in sight and range; not offered with none. The Strike uses the easy DC for the Gunslinger's level; a success destroys the object and bursts at 20 feet with the damage formula at level 10 and above, basic Reflex save against the class DC; a failure destroys nothing and spends the ammunition; a misfire follows the normal rules. The damage type follows the object's flag, fire by default. A changed text disables the entry. Fixtures carry the live shape of cover-item actors, Regions and firearm state as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
