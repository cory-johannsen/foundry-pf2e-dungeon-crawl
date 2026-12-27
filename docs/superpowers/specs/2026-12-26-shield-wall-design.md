# Shield Wall: the trigger and the watcher (#3983)

Refs #3983, #3339, #2586. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-26-take-cover-derived-level-design.md` (Shield Wall recorded never offered there).

## Text (pf2e 8.7.2)

Shield Wall (champion or fighter 6, reaction, no rule elements): "Trigger: Your shield is raised and an adjacent ally Raises a Shield. Both you and the triggering creature have Standard Cover as long as you remain adjacent to each other and you both have your shields raised; when this is no longer the case, the effect ends. You and your ally can't use this cover to Hide, ... but can use it to Take Cover. Normally, if you and your ally don't move, Shield Wall lasts until the beginning of your next turn."

## What exists

`scripts/devoted-guardian.mjs` (#2586) is a close sibling: "as long as your shield is raised and the creature remains adjacent", a module-managed ward effect with no duration, and a `recheckWards` watcher run from shield, token and combat events (`onWardItemChange`, `onWardTokenUpdated`, `onWardTokenDeleted`, `onWardCombatantDeleted`, `onWardCombatDeleted`), a hash-pinned feat and a player relay over the socket. It reads PF2e's own `raise-a-shield` effect as the shield-raised signal. It lacks a reaction trigger and a two-sided effect.

## Design (owner approved 2026-12-26)

A new sibling `scripts/shield-wall.mjs` on the same pattern, importing the shared helpers (`tokensAdjacentDocs`, arrival bookkeeping) and not editing `scripts/devoted-guardian.mjs`:

1. The trigger: the creation of a `raise-a-shield` effect on an adjacent ally, seen by the same item-created hook on the active GM client. The reactor must hold a hash-pinned Shield Wall feat, have its own Raise a Shield effect, have an unused reaction and be adjacent to the ally. It goes through the existing reaction resolver (`resolveReactions`, like Shield Block) with a new trigger kind `allyRaisesShield`, so players decide as for other reactions.
2. The cover is a module-built effect on both creatures, not the system's shared "Effect: Cover". It carries standard cover's +2 circumstance to AC, +2 to Reflex saves against area effects, and +2 to Stealth for Sneak and avoiding detection but not Hide (the text forbids Hide only). It also carries the roll options `self:cover-bonus:2` and `self:cover-level:standard`, so cover-calc and #3339's Take Cover see standard cover and step it up to greater, as the text allows.
3. The watcher removes the effect from both creatures when they stop being adjacent, when either Raise a Shield effect ends (the "until the beginning of your next turn" case), when a token moves away or is deleted, when a combatant is removed, or when the combat ends. It reuses `recheckWards`'s event wiring.
4. One reaction per round, spent when the effect is created.

My calls, flagged for the owner: Stealth to Sneak stays because the text names only Hide (it can be tightened); circumstance bonuses do not stack, so the map's cover-calc bonus and this effect resolve to the higher one.

## Left out

An ally that is a hazard or a non-token creature; a reactor whose shield is raised through a non-standard route (no `raise-a-shield` effect).

## Plan Task 1

Read the live shape of the Raise a Shield effect (`system.slug`, the actor's `attributes.shield.raised`), how `recheckWards` identifies a ward effect (to give the Shield Wall effect its own slug and flag), and how cover-calc recognises an existing cover effect so #3339's step-up sees this one.

## Tests (live-shaped)

Live fighter and ally tokens adjacent on a real grid with real shield items and Raise a Shield effects:

- the ally raising a shield while the reactor's is raised creates the effect on both;
- a non-adjacent ally, a reactor with a lowered shield and a spent reaction each create nothing;
- moving apart removes both, and lowering a shield removes both;
- the effect gives AC +2 and excludes Hide;
- Take Cover with Shield Wall derives `greater`;
- a drifted feat text is ignored.

## Architecture impact

A new module `scripts/shield-wall.mjs` and its hook registration; the plan refreshes `docs/architecture.md`.

## Deployment impact

World reload (module code under `scripts/`).
