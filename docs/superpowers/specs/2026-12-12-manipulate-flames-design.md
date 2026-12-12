# AI NPC abilities: take control of a magical fire or spell in play, Manipulate Flames (#1978)

Refs #1978, stays open as the tracker. Split from #1591. Tracker: #1590.

**Builds on:** `counteractFireSource` (`scripts/npc-prose-execute.mjs`) and `scripts/counteract.mjs`, #1078's fire and light source registry (`scripts/fire-sources.mjs`, `extinguish`), and #1956's counteracting-abilities design (`docs/superpowers/specs/2026-12-12-counteracting-abilities-design.md`). Texts are from pf2e 8.7.2.

## The ability

Manipulate Flames (Red Dragon, Ancient, both variants, 1 action): "The red dragon attempts to take control of a magical fire or a fire spell within 100 feet. If it succeeds at a counteract check (counteract rank 10, counteract modifier +32), the original caster loses control of the spell or magic fire, control is transferred to the dragon, and the dragon counts as having Sustained the Spell with this action (if applicable). The dragon can choose to end the spell instead of taking control, if it chooses." The Ravener's Manipulate Flames is a different ability (5d6 fire to foes taking persistent fire damage) and is not part of this ticket.

## Finding

The counteract roll exists (`counteractFireSource`, used by Drench and by #1956's design). #1078's fire sources record a source's position, rank and DC but not who controls it. The sustain model (`scripts/sustained-effects.mjs`, #1102) covers only the AI's own sustained save-ability effects; nothing models a spell in play created by a player or the scene, or what controlling one does each turn.

## Approaches

1. **Model the counteract fully with both outcomes: end the spell, and take control as a recorded controller with a GM note and no per-turn behaviour (chosen).**
2. Ship only "end the spell" and ticket the control half whole. Rejected: the text offers both outcomes.

## Design

1. **One reviewed entry** (Red Dragon, Ancient, both variants, pinned by `descriptionHash`). The counteract rank (10) and modifier (+32) are read from the item's text through `parseCounteractStats`, never typed by hand. The Ravener's text does not match.
2. **Targets.** A magical fire source or fire-spell Region within 100 feet from #1078's registry; both a hand-registered spell fire and a placed fire-spell area count. A source with no recorded DC or rank is "counteract by hand" and is not offered.
3. **The roll.** Rolled with `counteractFireSource`, as Drench's is. A failure changes nothing.
4. **On success, two outcomes.** End the spell: the source is extinguished through #1078's `extinguish`; the AI picks this for a fire an enemy controls, the only outcome with a mechanical effect. Take control: the source gets a recorded `controllerTokenId` (the dragon's token) and a GM note that the dragon now controls it and counts as Sustaining it; nothing models what a controlled fire does each turn, so it has no per-turn behaviour (**owner-review point**). Both outcomes are available on every success.
5. **When it is used.** Offered only when a resolvable magical fire source is in range and not already under the dragon's control.
6. **Left out, filed by the reporter.** A model of active spells in play and who controls them, so that control has per-turn effects.

## Testing

The entry matches both red dragon variants and not the Ravener's ability, and a changed text disables it. The rank 10 and +32 are parsed from the text and a failure changes nothing. A success on an enemy fire extinguishes it, and the take-control path records the controller and the note. A source with no recorded DC or rank is not offered. The audit rows move to offered. After merge the ticket goes to `verification`: a live Ancient Red Dragon counteracting a magical fire and putting it out.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
