# Devoted Guardian (#2586)

Refs #2586, #2569, stays open as the tracker. From the #2569 audit (`docs/superpowers/specs/2026-12-13-monday-night-abominations-feat-audit-design.md`). Text is from pf2e 8.7.2 (`feats/class/shared-class-feats/level-2/devoted-guardian.json`; Champion or Fighter class feat, level 2, 1 action, no rule elements). Character: Herman Brightshield.

**Builds on:** Defensive Advance (#1278, `scripts/defensive-advance.mjs`: the feat card hooked on the acting player's own client, `actor.heldShield.isRaised`), the event log (#1688, `scripts/creature-events.mjs`), the module's token-move hook and its per-actor effect pattern for linked bonuses.

## Problem

Devoted Guardian: "Requirements: your last action was to Raise a Shield. You adopt a wide stance, ready to defend both yourself and your chosen ward. Select one adjacent creature. As long as your shield is raised and the creature remains adjacent to you, the creature gains a +1 circumstance bonus to AC, or a +2 circumstance bonus if the shield you raised was a tower shield." The feat has no rule elements, so pf2e applies nothing, and the bonus depends on the guardian's shield staying raised and the ward staying adjacent, which a rule element on the ward cannot see.

## Approaches

1. **A module-managed effect on the ward, applied on use and re-checked on the events that can break it (chosen).**
2. Apply it once with a fixed duration. Invents a duration the text does not give and leaves the bonus on after the shield drops. Rejected.
3. An aura on the guardian. The ward is one chosen creature, so an aura over-applies. Rejected.

## Design

1. **The entry.** A reviewed feat action pinned by name and description hash; a changed text disables it. A class feat shared by two classes, so the registry lookup uses the per-feat-item flag. The cost is read from `system.actions.value` (1 action).
2. **The requirement.** "Your last action was to Raise a Shield", read from the event log where it records the actor's last action; if it cannot be read, the feat is offered with a card note, since a player can see their own last action. The shield must be currently raised (`actor.heldShield.isRaised`).
3. **Choosing the ward.** The Champion selects one adjacent creature. A player gets a prompt listing adjacent creatures. The AI picks the adjacent ally with the lowest AC, then the lowest current HP, and does not offer the feat with no adjacent ally; it never picks an enemy. A ward that is not adjacent at the moment of use is refused.
4. **The effect.** A module-managed circumstance effect on the ward, flagged with the guardian's id, giving +1 AC, or +2 if the shield is a tower shield (`system.baseItem` is `tower-shield`). It has no duration, because the text sets none; it lasts only while its conditions hold.
5. **Keeping it in step.** The module removes the effect when the guardian's shield is no longer raised (on the shield's raised-state update and on its being broken or unequipped), when the ward is no longer adjacent (on either token's move), and when the guardian or the ward leaves the scene or the combat. A new use replaces the old ward's effect, so a guardian protects one creature at a time.
6. **Human and AI play.** For a player, the feat card hooks as Defensive Advance does, on the acting client, with the prompt in point 3. For an AI-controlled Champion it is a candidate weighted by the AC difference and the ward's exposure.
7. **Display.** The card names the guardian, the ward, the bonus and whether it is a tower shield; a removal posts a short card naming the reason.
8. **Left out.** A second guardian on the same ward stacks as a separate circumstance source, which pf2e collapses to the highest bonus; nothing else is modelled.

## Owner-review points

The "last action" read depends on what the event log records for Raise a Shield; the plan confirms it, and the fallback card note stands if not. The AI ward choice is this spec's call.

## Testing

The feat is offered with a raised shield and one adjacent creature, with the last action read as Raise a Shield or unreadable (then with the note); not offered with a lowered shield or no adjacent creature. The ward gains +1 AC, or +2 for a tower shield; the effect is removed when the shield is lowered or broken, when the ward moves out of adjacency, and when either leaves the scene; a second use moves the effect to the new ward. The AI picks the lowest-AC adjacent ally and never an enemy. A changed text disables the entry. Fixtures carry the live shape of the held shield, the effect flags and the event log as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
