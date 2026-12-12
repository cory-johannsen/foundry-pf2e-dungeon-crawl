# Triangle Shot with Stunning Blows (#1754)

Refs #1754, stays open as the tracker. Follow-up from the #1751 design dialogue; #1751 is merged (PR #1767).

**Builds on:** #1718's Flurry of Blows (`docs/superpowers/specs/2026-12-07-flurry-of-blows-automation-design.md`, `scripts/flurry-of-blows.mjs`, `scripts/flurry-of-blows-logic.mjs`, `executeTwoUnarmedStrikes` in `scripts/dungeon-combat.mjs`) and #1751's Stunning Blows (`docs/superpowers/specs/2026-12-07-stunning-blows-automation-design.md`, `scripts/stunning-blows.mjs`). Stunning Blows is reused unchanged.

## Rules (pf2e 8.7.2, Triangle Shot, Monk 18)

Two actions, concentrate, fortune, monk. Requirements: you are in Monastic Archer Stance and wielding a bow usable with that stance. "Make three ranged Strikes against a single target with the required weapon, each using your current multiple attack penalty, and you take an additional -2 penalty. This counts as two attacks when calculating your multiple attack penalty, and you combine the attacks' damage for the purpose of resistances and weaknesses. Your Stunning Blows benefit applies to Triangle Shot, even though it isn't a Flurry of Blows. If all three Strikes hit, the target takes 3d6 persistent bleed damage." The feat's own rule elements give a toggleable `triangle-shot` roll option and a -2 flat modifier on ranged attack rolls when it is on; the system rolls nothing.

## Problem

Nothing automates Triangle Shot, so Stunning Blows cannot apply to it.

## Approaches

1. **Model both players and AI Monks with one shared resolver; stun when any Strike hits and deals damage (chosen).** Matches Flurry's "either Strike hits".
2. Players only now, AI Monks as a follow-up. Leaves the AI path unusable. Rejected.
3. Stun only when all three Strikes hit. The feat says only that the benefit applies. Rejected.

## Design

1. **Who and how.** Players: the Triangle Shot feat card drives it on the author's own client, as Flurry's card does. AI Monks: a new feat-action shape (three ranged Strikes) joins `twoUnarmedStrikes` in the shapes file and the allowlist. They share one pure logic file, with the Flurry combined-damage builder generalised from two hits to any number. Requirements: the actor is in Monastic Archer Stance (the plan confirms the stance effect's slug on a live actor) and has a ready ranged Strike with a bow usable with it; otherwise nothing rolls, a player sees a notice and an AI Monk spends nothing.
2. **The three Strikes.** One hostile target in line of effect (a player must have exactly one target, as Flurry requires). The best ready ranged bow Strike, range increments applied by the system. All three Strikes use the turn's current multiple attack penalty (the same step for each, not an escalating one) plus -2, the -2 from the feat's own `triangle-shot` roll option which the module sets on each roll, so no hand-built modifier. Afterwards the action counts as two attacks; the plan checks how the tracker counts attacks and charges two, as it does for Flurry. If the damage already held would defeat the target, the remaining Strikes are not made.
3. **Damage.** Each hit's damage is held, then applied once as a single combined roll with one instance per damage type, so resistances and weaknesses apply once. A hit reduced to nothing does not count as dealing damage.
4. **The bleed rider.** If all three Strikes hit, 3d6 persistent bleed, applied after the combined damage lands as the persistent damage condition through `applyConditionWithReactions` (bleed immunity and reactions apply). It is not doubled by a critical hit. A target defeated early gets no rider.
5. **Stunning Blows.** After the combined damage, the existing step runs once with the three outcomes: with the feat's toggle on (an AI Monk always tries), if any Strike hit and dealt damage the target rolls Fortitude against the Monk's class DC, Stunned 1 (Stunned 3 on a critical failure), an incapacitation effect. A player's client relays the save to the GM client through the existing socket message, keyed by the card id (#1720's plan changes the key to card id and target id; both are compatible).
6. **Left out.** Other Monastic Archer feats.

## Testing

Pure logic: the stance and bow gating, the -2 option and the equal MAP step for all three Strikes, combined damage across three hits, the early stop, the all-three-hit rider test (two hits and a miss: no rider). Stunning Blows: one save per Triangle Shot, none when no damage got through, none with the toggle off, an AI Monk always trying. AI path: the shape and allowlist entry, and a Monk with no bow spending nothing. Fixtures carry the live shape of the Strike variants and of the roll options (Set and Array), as for #1718. After merge the ticket goes to `verification`: a level 18 Monk in the stance with a bow rolls three Strikes at one creature, gets one combined damage message, the bleed on three hits, and a stun on a failed save.

## Architecture impact

A new pure logic file and edits to the Flurry and feat-action files; the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` and `lang/` changes, so a world reload after the update; no restart.
