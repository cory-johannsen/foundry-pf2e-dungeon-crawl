# Battle Medicine (#2588)

Refs #2588, #2569, stays open as the tracker. From the #2569 audit (`docs/superpowers/specs/2026-12-13-monday-night-abominations-feat-audit-design.md`). Text is from pf2e 8.7.2 (`feats/skill/level-1/battle-medicine.json`, general and skill feat, 1 action, healing and manipulate, prerequisite trained in Medicine, no rule elements; `Effect: Battle Medicine Immunity` in feat-effects, 1 day). Characters: Griffith VanMercer, Father Threepwood.

**Builds on:** the system's Treat Wounds macro (`treatWoundsMacroCallback`: the Medicine check, the DC ladder, the healing roll, Magic Hands and Risky Surgery), the module's feat-card hook pattern (Defensive Advance, #1278) and the AI candidate vocabulary (`scripts/agent-candidates.mjs`).

## Problem

Battle Medicine: "Requirements: you're holding or wearing a healer's toolkit. You can patch up wounds, even in combat. Attempt a Medicine check with the same DC as for Treat Wounds and restore the corresponding amount of HP; this doesn't remove the wounded condition. As with Treat Wounds, you can attempt checks against higher DCs if you have the minimum proficiency rank. The target is then immune to your Battle Medicine for 1 day. This does not make them immune to, or otherwise count as, Treat Wounds."

The feat card carries the `/act treat-wounds` link, and the system's macro does the roll (DC 15, or 20, 30, 40 by proficiency; 2d8 on a success, 4d8 on a critical success, plus 10, 30 or 50 at the higher DCs; 1d8 damage on a critical failure). Nothing applies the Battle Medicine immunity, nothing checks the toolkit, and the module has no AI use of the feat.

## Approaches

1. **Lean on the system's roll for a human and add what it leaves out; an AI candidate of its own (chosen).**
2. Model the whole action in the module for human and AI. Duplicates the system's macro, including Magic Hands and Risky Surgery. Rejected.
3. An AI candidate only. The human side would lose the immunity, the rule players forget. Rejected.

## Design

1. **The entry.** A reviewed feat action pinned by name and description hash; a changed text disables it. A general and skill feat, so the registry lookup uses the per-feat-item flag. The cost is read from `system.actions.value` (1 action); the prerequisite is trained in Medicine.
2. **The requirement.** A healer's toolkit worn or held, read from the actor's inventory. The target must be a living creature in reach and not carrying the Battle Medicine immunity from this healer.
3. **Human player.** The player still runs the system's Treat Wounds roll from the feat card. The module adds, before the roll, a check that the toolkit is on the actor and the target is not immune to this healer (a card message if either fails; the player decides), and, after the roll, the pack's `Effect: Battle Medicine Immunity` (1 day) on the target, flagged with the healer's id, so the target is immune to that healer's Battle Medicine only. The text says the feat does not remove the wounded condition, so a card note warns the player if the system's result card offers to; the plan checks what the card does.
4. **AI-controlled character.** A candidate for a character with the feat, the toolkit and training in Medicine, offered against the most-hurt adjacent ally below half HP who is not immune. It picks the highest DC its proficiency allows (15; 20 for expert; 30 for master; 40 for legendary), rolls the Medicine check and applies the result by degree: a success restores 2d8 and a critical success 4d8, plus 10, 30 or 50 at the higher DCs; a critical failure deals 1d8 untyped damage to the target; a failure does nothing; the wounded condition is never removed. It then applies the immunity effect as above. It is not offered when no such ally exists.
5. **Separate from Treat Wounds.** The effect is `Effect: Battle Medicine Immunity` and never `Effect: Treat Wounds Immunity`; Treat Wounds immunity does not block Battle Medicine and the reverse.
6. **Display.** The card names the healer, the target, the DC, the result, the HP restored and the immunity applied.
7. **Left out.** The 10-minute Treat Wounds and Risky Surgery for the AI, and choosing the DC for a player, which the system's dialog handles.

## Owner-review points

The AI's target rule (most-hurt adjacent ally below half HP) is this spec's call. The plan confirms what the system's result card does about the wounded condition.

## Testing

A player's card warns when the toolkit is missing or the target is immune to that healer; after the roll the target has the 1-day immunity effect flagged with the healer's id; a second Battle Medicine by the same healer is refused and by another healer is allowed; Treat Wounds immunity does not block it. The AI candidate heals the most-hurt adjacent non-immune ally below half HP at the highest DC the proficiency allows, with the healing by degree, 1d8 damage on a critical failure and wounded never removed, and is not offered with no toolkit, no training or no eligible ally. A changed text disables the entry. Fixtures carry the live shape of the toolkit item, effect flags and proficiency as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
