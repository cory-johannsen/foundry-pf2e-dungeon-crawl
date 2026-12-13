# Panic the Dead (#2590)

Refs #2590, #2569, stays open as the tracker. From the #2569 audit (`docs/superpowers/specs/2026-12-13-monday-night-abominations-feat-audit-design.md`). Text is from pf2e 8.7.2 (`feats/class/cleric/level-2/panic-the-dead.json`, Cleric class feat, level 2, passive; cleric, emotion, fear, mental; rule elements: a `Note` only). Character: Father Threepwood.

**Builds on:** the save-roll chat hook (`handleSaveRollForReactions` in `scripts/module.mjs`, which sees each save result with its origin), the per-feat-item flag for class feats, and the module's timed-effect pattern.

## Problem

Panic the Dead: "Vitality strikes terror in the undead. When you use a Heal spell to damage undead, any undead that fails its saving throw is also Frightened 1. If it critically failed, the creature also gains the Fleeing condition until the start of your next turn. Mindless undead are not immune to this effect due to being mindless." The feat's only rule element is a `Note`, so pf2e prints a reminder and applies nothing.

## Approaches

One sensible way: a rider on the save result of the Heal spell, applied at the module's existing save seam for human and AI casts alike. A rule element on the feat cannot see the target's save result.

## Design

1. **The entry.** A reviewed passive feat pinned by name and description hash; a changed text disables it. A class feat, so the registry lookup uses the per-feat-item flag. A rider, not an action, so it has no cost.
2. **The seam.** The existing save-roll chat hook sees every save result with its origin. When the origin is a Heal spell cast by an actor with the feat and the saving creature is undead, the module applies the rider by degree. The same seam covers a player's cast from the sheet and an AI-controlled cast, since both post the target's save card.
3. **The rider, by degree.** A failed save applies Frightened 1; a critically failed save applies Frightened 1 and Fleeing until the start of the Cleric's next turn; a success or critical success applies nothing. Frightened 1 uses the system's own condition, which reduces at the end of the creature's turns as normal. Fleeing is the condition with an expiry at the start of the Cleric's next turn, as a timed effect from the Cleric.
4. **Mindless undead.** The text says they are not immune due to being mindless, so the module applies the condition by a direct effect that does not go through the immunity check. The plan confirms how the system treats a mental condition applied to a creature with the mindless trait; any other immunity (such as a specific fear immunity) still applies.
5. **Only Heal.** The rider applies only to the Heal spell (its vitality damage to undead with a basic Fortitude save), matched by the spell's slug or compendium source, not to other vitality spells.
6. **Display.** The card names the undead, the save result, and the Frightened and Fleeing applied.
7. **Left out.** Other spells that damage undead, and creatures that are not undead, which the text excludes.

## Owner-review points

How mindless immunity is bypassed depends on how the system treats a directly created condition, which the plan checks live. The AI side depends on the AI's Heal cast posting the target's save card, which the plan confirms.

## Testing

A failed Fortitude save by an undead against the Cleric's Heal applies Frightened 1; a critical failure also applies Fleeing until the start of the Cleric's next turn; a success or critical success applies nothing. A mindless undead is affected; a living creature is not; a non-Heal spell, or a Heal cast by an actor without the feat, applies nothing. The AI's Heal cast and a player's sheet cast both trigger it. A changed text disables the entry. Fixtures carry the live shape of the save message context, the condition items and the actor's feat as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
