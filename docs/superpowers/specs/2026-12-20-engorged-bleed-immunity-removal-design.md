# Blood Engorged: remove the bleed immunity for every damage path (#3237)

Refs #3237 and #2746, which stay open as trackers. On the #1574 list.

## Intent

pf2e 8.7.2 text (Strangleroot, `vaultlines-bestiary/adventure-toolbox/strangleroot`, Blood
Engorged): "When the strangleroot uses Drain Blood, it becomes blood engorged for 1 hour or
until it uses Blood Spray, whichever comes first. While blood engorged, the strangleroot
turns red and loses its immunity to bleed damage." The Strangleroot's own immunities are
bleed, unconscious and visual.

Today `scripts/blood-engorged.mjs` applies one module effect carrying
`flags[MODULE].iwrAdjustments` (an `immunityIgnore` for bleed, `ENGORGED_ADJUSTMENT`), which
`scripts/iwr-adjustments.mjs` reads only inside the module's own `applyDamage` path. pf2e
checks immunity when a persistent-bleed condition is added, so a player's bleed or a spell
still meets the actor's bleed immunity.

## Goals

- The bleed immunity is actually absent while the Strangleroot is engorged, on every path.
- It returns by itself when the effect ends, with nothing to restore.

## Non-goals

- No change to how the state starts or ends (Drain Blood, Blood Spray, the 1-hour expiry).

## Approaches

1. Keep the module-path bypass and widen it to more call sites. Rejected: pf2e's condition
   add runs outside any module path.
2. Edit the actor's source immunities and restore them on every exit. Rejected: fragile
   (expiry, Blood Spray, deletion, combat reset each need a restore).
3. pf2e's own `Immunity` rule element with `mode: "remove"`. **Chosen.** In pf2e.mjs
   (`IWRRuleElement`, around line 43635), `afterPrepareData` removes the listed types from
   `system.attributes.immunities` when the mode is `remove`. Every check (a damage
   application, a condition add, a spell) then sees the derived data, and the immunity
   returns when the effect is gone.

## Design

1. `bloodEngorgedEffect` adds `{ "key": "Immunity", "mode": "remove", "type": ["bleed"] }` to
   the effect's rules. Duration (1 hour of world time), the expiry stamp and the end on
   Blood Spray are unchanged.
2. `ENGORGED_ADJUSTMENT` (the `iwrAdjustments` bypass for this effect) is removed, so there
   is one mechanism.
3. A ready-time sweep adds the rule to any existing Blood Engorged effect on a live actor
   that lacks it (one embedded-item update), so an engorged Strangleroot mid-hour is not left
   with neither mechanism. Such effects expire within the hour.
4. Live check first, read-only: a module-created effect's `Immunity` rule runs in
   `afterPrepareData`, and the derived `actor.attributes.immunities` loses bleed.

## Live data shape

Source immunities on an NPC are `{ type, exceptions }`; derived immunities are `Immunity`
objects with `.type`. Tests give a live Strangleroot with an engorged effect: a persistent
bleed added by a player or a spell now applies, and after the effect is removed it is blocked
again, alongside the compendium shape.

## Left to the builder

The sweep's hook placement; how `iwr-adjustments.mjs` drops the engorged adjustment.

## Architecture impact

None expected (rules in an effect, a removal and a sweep; no new imports).

## Deployment impact

World reload; no containers or hosts.
