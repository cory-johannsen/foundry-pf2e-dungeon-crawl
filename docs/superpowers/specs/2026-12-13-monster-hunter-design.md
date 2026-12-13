# Monster Hunter (#2593)

Refs #2593, #2569, stays open as the tracker. From the #2569 audit (`docs/superpowers/specs/2026-12-13-monday-night-abominations-feat-audit-design.md`). Text is from pf2e 8.7.2 (`feats/class/ranger/level-1/monster-hunter.json`, Ranger class feat, level 1, passive; no rule elements; `Effect: Monster Hunter` and `Effect: Legendary Monster Hunter` in feat-effects). Character: Renjiro.

**Builds on:** Hunt Prey (the targeted-feat family, `scripts/targeted-feat-actions.mjs`, `scripts/npc-marked-target.mjs`, one prey at a time) and #1874's helper that rolls the system's own Recall Knowledge action (`scripts/dungeon-combat.mjs`).

## Problem

Monster Hunter: "You quickly assess your prey and apply what you know. As part of the action used to Hunt your Prey, you can attempt a check to Recall Knowledge about your prey. When you critically succeed at identifying your hunted prey with Recall Knowledge, you note a weakness in the creature's defenses in addition to any other benefits. You gain a +1 circumstance bonus to your next attack roll against that prey, and any ally you tell gains the same benefit. You can give bonuses from Monster Hunter only once per day against a particular creature." The pack's `Effect: Monster Hunter` marks the token (`TokenMark`) and gives +1 circumstance to the next attack roll against it, removed after the roll, upgraded to +2 with Legendary Monster Hunter. The feat has no self effect, so nothing grants it, and nothing links Hunt Prey to Recall Knowledge.

## Approaches

1. **A player chooses which allies are told; the AI tells every active ally (chosen).**
2. Allies within a fixed range such as 30 feet. Invents a range the text does not give. Rejected.
3. The Ranger alone. Drops the ally half of the feat. Rejected.

## Design

1. **The entry.** A reviewed passive feat pinned by name and description hash; a changed text disables it. A class feat, so the registry lookup uses the per-feat-item flag. A rider on Hunt Prey, so it has no cost.
2. **The free check.** When the Ranger uses Hunt Prey, the module rolls the system's own Recall Knowledge action against the designated prey through #1874's helper, with no extra action spent. For a player it is offered on the Hunt Prey card as a one-click check the player can decline. For an AI Ranger the Hunt Prey candidate includes it.
3. **The trigger.** A critical success identifying the hunted prey. Any other result applies nothing. A later Recall Knowledge critical success against the same prey also counts, since the text is not restricted to the Hunt Prey action, subject to the once-per-day rule.
4. **The effect.** The pack's `Effect: Monster Hunter`, giving +1 circumstance to the next attack roll against the marked creature, removed after the roll; +2 through `Effect: Legendary Monster Hunter` for a Ranger who has Legendary Monster Hunter. The module creates it from the pack on the Ranger and on each ally told, with the Ranger as origin.
5. **Telling allies.** A player gets a prompt listing the Ranger's allies in the combat and picks who to tell; the Ranger always gains the effect; a card note lets the GM veto an ally who could not hear. An AI Ranger gives the effect to itself and every active ally on its side.
6. **Once per day.** The module records on the Ranger, per target creature, the world time of the last use, and refuses a second within 24 hours of world time. The check can still be rolled, but no effect is created.
7. **Display.** The card names the Ranger, the prey, the Recall Knowledge result, who receives the bonus and its size, and says when the once-per-day rule blocked it.
8. **Left out.** Telling allies who are not in the combat.

## Owner-review points

The once-per-day record is on the Ranger per target, as the text says "against a particular creature". The plan confirms the Recall Knowledge helper can be called as a free part of the Hunt Prey action.

## Testing

Hunt Prey offers the free Recall Knowledge check at no extra action and the player can decline it; a critical success creates `Effect: Monster Hunter` on the Ranger (and, for a player, the chosen allies; for the AI, every active ally), +1 circumstance to the next attack roll against the prey only and removed after that roll; +2 with Legendary Monster Hunter; a success, failure or critical failure applies nothing. A second critical success against the same prey within a day creates no effect and one a day later does. A changed text disables the entry. Fixtures carry the live shape of the Recall Knowledge result, the mark flags and the effect origin as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
