# End an active stance when its requirement is later violated (#3129)

Refs #3129, #3124, #2587. Builds on `docs/superpowers/specs/2026-12-19-stance-requirements-design.md` (the per-stance table and evaluator, `scripts/stance-requirements.mjs`) and PR #3123 (`scripts/stance-guard.mjs`, `isStanceEffect`); neither is built when this was written.

## Problem

#3124 and the #2587 guard enforce a stance's Requirements only when the stance is entered. An active stance is never ended when its requirement is later violated (armor donned for an unarmored stance, a required weapon or free hand lost).

## The rule (pf2e 8.7.2 Stance trait text)

"A stance lasts until you get knocked out, until its requirements (if any) are violated, until the encounter ends, or until you enter a new stance, whichever comes first." Only Rough Terrain Stance says its requirement is needed "only to enter the stance", so it never ends this way. The seven stances #3124 cannot read (Anchor, Forest's Heart, Jester's Gambol, Intensified Element, Rough Terrain, Spear of Doom, Unified Stance) never end this way either, because nothing can be read.

## Design

1. **What triggers a check.** The requirement inputs in #3124's vocabulary are worn armor, held weapons and shields, hands, the Fatigued and Encumbered conditions, and the actor's traits. The module re-checks an actor's active stance on: `updateItem`, `createItem` and `deleteItem` for `weapon`, `armor`, `shield` and `equipment` items when the change touches `system.equipped` (carry type, hands held, slot) or removes the item; `createItem` and `deleteItem` for the `fatigued` and `encumbered` condition items; and an `updateActor` that changes traits. A new `scripts/stance-requirement-watch.mjs` holds the pure decisions; `module.mjs` registers the hooks.
2. **What a check does.** It finds the actor's active stance effect (`isStanceEffect`), maps it to the feat and its table entry (hash-pinned, so a drifted text turns it off), and calls #3124's evaluator. Only `ok === false` ends the stance. `ok === null` (unreadable) and a stance with no table entry never end it.
3. **Who acts.** Only the client of the user who made the change (the hook's `userId`), as the guard does, so it runs once and may delete the actor's items.
4. **The settle.** The check runs on the actor's state after a short settle (one animation frame, then re-read), so a weapon swap that stows and draws in two updates does not end the stance on the middle state. This is the specifier's own usability call; the rule itself looks at the state once the action is done.
5. **What the player sees.** The stance effect is deleted and a whisper to the GM and the owner says, in the guard's form: "Crane Stance ended: it needs you unarmored, but you are now wearing armor." It names the feat's own requirement and the failed fact, using #3124's message builder.
6. **Scope.** Players' and the module's own stance effects both, since the rule applies to any creature. The AI's own stance offers are unchanged.

## Left out

Re-entering a stance automatically when the requirement holds again (RAW: it must be entered again by an action), and the unreadable seven.

## Owner-review points

None that change the build. The settle in point 4 is a usability call; the alternative, checking on every single update, can end a stance mid-swap.

## Testing

Donning armor ends Crane Stance and not a stance with no armor requirement; stowing the required weapon ends Dueling Dance; gaining Fatigued ends Duelist's Form; becoming Encumbered ends Stellar Dance; a stance whose requirement still holds is untouched; an unreadable state and the unreadable seven never end; Rough Terrain Stance never ends; a two-update swap that ends in a valid state keeps the stance; only the changing user's client acts; one whisper per ended stance. Fixtures carry live shapes (an `equipped` object with `carryType` and `handsHeld`, a live `wornArmor`, a condition item) next to the compendium shape.

## Architecture impact

New `scripts/stance-requirement-watch.mjs`, imported by `module.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` change: a world reload after the update. The plan waits for #3123 and #3124 to be built.
