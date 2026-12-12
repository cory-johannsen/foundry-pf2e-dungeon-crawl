# Shadow Rapier and Bully the Departed (#1588)

Refs #1588, stays open as the tracker. The `multiStep` screen (`docs/superpowers/specs/2026-12-07-multi-step-screen-design.md`) and the `selfEffectOutsideGrammar` screen (`docs/superpowers/specs/2026-12-07-self-effect-outside-grammar-screen-design.md`, group D "owned elsewhere") pointed Shadow Rapier at #1700, Bully the Departed at #1671 and #1700, and All Are One at #1672. All three tickets closed without modelling them or recording a reason, so these three are orphaned. Every other not-offered ability in the screen has a live owner (#1743, #1946, #1949, #1685, #1701) or a never-offered reason.

**Builds on:** #1700's next-action and until-end-of-turn riders, #1671's regeneration model (active or deactivated) and the reviewed own-effect tables. Texts are from pf2e 8.7.2.

## The abilities

- **Shadow Rapier** (Cadaverous Rake, 3 actions): "The rake shrouds their sword in void energy, changing the damage type to void. This shadow-shrouded rapier has a reach of 30 feet. The effect lasts until the end of the rake's turn." It links "Effect: Shadow Rapier".
- **Bully the Departed** (Soul Skelm, Transformed Bremix, 3 actions): "Until the end of his next turn, the soul skelm gains regeneration 15 (deactivated by force or holy), and he deals an extra 1d8 spirit damage on his Strikes."
- **All Are One** (Warden of Oceans and Rivers, 3 actions, once per turn): "The area of bioluminescent maelstrom and the reach of their tentacle Strike increase by 10 feet for 1 minute, to a maximum of an additional 30 feet."

## Approaches

1. **Shadow Rapier and Bully the Departed; All Are One ticketed (chosen).**
2. All three. All Are One would need the module to rewrite another ability's area, which is its own design. Rejected.

## Design

1. **Shadow Rapier.** One reviewed entry pinned by `descriptionHash`. It grants the linked effect and, until the end of the rake's turn, the rapier's damage type is void and its reach is 30 feet. The plan confirms how the module reads a Strike's reach and damage type from the linked effect's rule elements. If either cannot be applied the entry is not offered and the audit says why, since half the effect would make the AI choose targets by a reach it does not have (**owner-review point**).
2. **Bully the Departed.** One reviewed entry (one description hash, two creatures). Until the end of his next turn the creature has regeneration 15, deactivated by force or holy damage, and its Strikes deal an extra 1d8 spirit damage. The regeneration uses #1671's model and the extra damage uses #1700's rider. The duration ends at the end of his next turn, not this one, as other #1700 riders do. Whole or nothing: both halves apply or the entry is off.
3. **Left out, filed by the reporter.** All Are One, which widens another ability's area (bioluminescent maelstrom) and a Strike's reach by 10 ft each use, to a maximum of 30 ft, for a minute; the module has no stacking modifier on another ability's numbers. The audit annotation points All Are One at the new ticket.

## Testing

Shadow Rapier applies the linked effect; the Strike's damage type is void and its reach 30 ft during the rake's turn; both end at the end of the turn; with reach or damage type unreadable the entry is not offered. Bully the Departed: regeneration 15 starts and runs through the next turn; force or holy damage deactivates it; Strikes deal +1d8 spirit damage; both end at the end of his next turn, not this one. A changed text disables an entry; All Are One stays not offered with its owner; the audit golden moves Shadow Rapier and Bully the Departed (3 rows) to offered and `MIN_OFFERED_COUNT` rises. The ticket stays open as the tracker; a live check has a Cadaverous Rake use Shadow Rapier and strike from 30 feet, and a Soul Skelm use Bully the Departed and regenerate.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
