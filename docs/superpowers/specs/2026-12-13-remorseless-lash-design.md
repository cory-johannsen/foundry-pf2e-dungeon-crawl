# Remorseless Lash (#2591)

Refs #2591, #2569, stays open as the tracker. From the #2569 audit (`docs/superpowers/specs/2026-12-13-monday-night-abominations-feat-audit-design.md`). Text is from pf2e 8.7.2 (`feats/ancestry/hobgoblin/level-1/remorseless-lash.json`, Hobgoblin ancestry feat, level 1, passive; rule elements: a `Note` only). Character: Griffith VanMercer (Hobgoblin through Adopted Ancestry).

**Builds on:** the Antagonize floor (#920: `scripts/antagonize.mjs` `frightenedFloorFor`, enforced at the end of the creature's turn in `scripts/dungeon-combat.mjs`), the hostility check (`scripts/force-hostility.mjs`) and the per-feat-item flag for feats.

## Problem

Remorseless Lash: "You're skilled at beating an enemy when their morale is already breaking. When you succeed at a melee weapon Strike against a Frightened enemy, that enemy can't reduce their frightened condition below 1 until the beginning of your next turn." The feat's only rule element is a `Note`, so pf2e prints a reminder and applies nothing.

## Approaches

One sensible way: reuse the Antagonize floor with a second marker kind that has its own expiry. A new floor mechanism would duplicate #920.

## Design

1. **The entry.** A reviewed passive feat pinned by name and description hash; a changed text disables it. An ancestry feat, so the registry lookup uses the per-feat-item flag. A rider, so it has no cost.
2. **The trigger.** A melee weapon Strike by an actor with the feat that succeeds (a hit or a critical hit) against an enemy that is Frightened. The module reads the Strike result from the attack card for a player's sheet roll and an AI Strike alike. A ranged or spell attack never triggers it, and neither does a miss.
3. **The effect.** Remorseless Lash adds a second kind of marker beside Antagonize's on the frightened creature: a floor of 1 on the frightened value at the end of the creature's turn, expiring at the start of the Lash user's next turn, whatever the creature does (no hostile-action or sensing condition). Antagonize's own entries keep their rules, and the floor is the larger of the two, so several sources still floor at 1. A marker is removed at the start of the Lash user's next turn on the module's existing turn hook.
4. **Enemy only.** The text says "enemy", so the target must be hostile to the Lash user, as the existing hostility check decides.
5. **Display.** The card names the target, the floor applied and its expiry.
6. **Left out.** Ally targets, and a Frightened value above 1, which the floor does not touch (it only prevents dropping below 1).

## Owner-review points

The plan confirms the end-of-turn decay code reads a second marker kind without touching Antagonize's own. A Strike's success is read from the attack card's outcome.

## Testing

A hit or critical hit with a melee weapon Strike against a Frightened enemy by an actor with the feat places the floor; a miss, a ranged Strike, a spell attack, an ally target, or a target that is not Frightened does not. At the end of the target's turn its frightened value does not drop below 1 until the start of the Lash user's next turn, then decays normally; Antagonize's floor still works alongside and the larger floor holds. A changed text disables the entry. Fixtures carry the live shape of the marker flags and the attack card outcome as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
