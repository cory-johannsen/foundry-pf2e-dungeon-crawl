# Damage reactions for swallow damage and the resistance-bypass grab (#4263)

Refs #4263, #4236, #4189, #3546, #1421. Stays open as the tracker. Owner-approved design (2026-12-29).

## Problem

After #4236 (PR #4262) two damage sites still apply damage plainly, so an NPC or character reactor ("an enemy damages you", "an ally takes damage") is never offered a reaction: swallow damage (`rollSwallowDamage`, `scripts/combat-npc-abilities.mjs` ~241) and a grab's damage through the resistance bypass (`applyDamageWithResistanceBypass`, `scripts/iwr-bypass-damage.mjs`, called at `combat-npc-abilities.mjs` ~962).

## What was read

- `rollSwallowDamage(target, damage, flavor)` is `rollAndApplyDamage(target, swallowDamageFormula(damage), flavor)`. Callers in `combat-self-and-casts.mjs`: ~997 (first swallow; the swallower is the casting combatant) and ~924 (`swallowTurnEnd`; `swallowRecordOf` gives `swallowerId`). Both know the damager.
- In `applyNpcGrabSave` the Crush Chitin branch (`bypassResistance > 0`) calls `applyDamageWithResistanceBypass`; the other branch already goes through #4236's `offerEnemyDamageReactions`. The bypass puts its adjustments in the args (`pf2edcIwr`, when the #963 wrapper is up) or in an adjust-restore window.

## Rules (read)

- **Swallow Whole** (pf2e lang text): the swallowed creature "takes the listed amount of damage when first swallowed and at the end of each of its turns while it's swallowed". The swallower damages it. Nothing excludes reactions; the creature sits in the monster's space, and the monster cannot Strike it. The module's reaction triggers are "an enemy damages you" and "an ally takes damage", and swallow damage is the swallower's ability damage, so they apply. Nothing in the text keeps a reactor within reach from reacting to a swallowed ally.
- **Crush Chitin**: the text only reduces the resistance it ignores. Nothing turns reactions off, and the sibling grab branch already offers them. No rules basis for splitting the two branches.

## Design

1. **Swallow.** `rollSwallowDamage(target, damage, flavor, { combat, attacker })` passes the swallower and combat through `rollAndApplyDamage` to `offerEnemyDamageReactions`, as the other executors do. Both callers pass them. A missing swallower or combat falls back to today's plain damage; damage is never lost. Reactor reach is measured to the swallowed creature's token as it stands (the swallower's space).
2. **Bypass grab.** The bypass adjustments are passed into `offerEnemyDamageReactions` as an optional `iwrAdjustments` and applied in the same window as the reactor's resistance, so Crush Chitin's reduction and an ally's protection both count. Plan task 1 reads `applyDamageWithAllyResistance` to confirm the two adjustment sets can be merged. If they cannot, the bypass path keeps its plain behaviour and the limit is recorded on the ticket; nothing is shipped on a guess.
3. **Hardening.** One test per wired site drives the real executor with a fake combat and asserts the damage args are unchanged when no reaction applies. This replaces the source pins at those two sites; the #4236 plan's test list stays.
4. **Left out.** Persistent ticks, traps, hazards and environmental damage stay excluded, as in #4236.

## Tests

Live-shape fixtures: `swallowRecordOf`'s record, an unlinked token's actor, a `pf2edcIwr` adjustment list. Reactor offered on first swallow and on turn-end swallow damage; no combat or attacker gives plain damage; the bypass reduction and an ally's resistance both apply in one call; a failing reaction step still applies the damage. Live check: swallow damage with an NPC champion reactor in a scratch combat.

## Architecture impact

None expected: `damage-reactions.mjs` stays a leaf; the plan checks the import graph.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
