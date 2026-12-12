# Close Ranks and Chant of Dominance (#1590)

Refs #1590, stays open as the tracker. The `unmodeledTarget` screen (`docs/superpowers/specs/2026-12-07-unmodeled-target-screen-design.md`) left six abilities pointed at #1762 by pointer comments from #1747 and #1759; #1762's spec (`docs/superpowers/specs/2026-12-10-npc-zone-and-area-abilities-design.md`) covers none of them and recorded no reason, so they are orphaned: Asp Stance, Chant of Dominance, Close Ranks, Commanding Shout, Raise Defenses and Spotlight. Every other not-offered ability in the screen has a live owner (#1685, #1762, #1945, #1946, #1949, #1950, #1956, #1965 to #1967, #2149) or a never-offered reason.

**Builds on:** #1700's until-end-of-turn riders and the reviewed own-effect tables. Texts are from pf2e 8.7.2.

## The abilities

- **Close Ranks** (Oprak Firestorm Battalion, 1 action): "The battalion raises a perfect guard against explosions and enemy attacks. It gains a +2 circumstance bonus to AC and Reflex saves until the start of its next turn."
- **Chant of Dominance** (Orc Skullcrushers, 1 action): "Any creature damaged by the skullcrushers this turn also takes 1d6 persistent spirit damage."
- **Asp Stance** (Irabel of Eiseth): a stance with piercing fist Strikes, +1 circumstance to AC and Sickened 1 when two Flurry of Blows Strikes both hit the same target.
- **Commanding Shout** (Vofnir): raises the Gorumite infantry's save DCs to 33 and gives it a +2 status bonus to saves.
- **Raise Defenses** (Clockwork Infantry; Splinter Officer): +2 AC to itself or an adjacent creature while adjacent; +1 AC for 1 round to undead sharing the officer's splintered soul.
- **Spotlight** (Blindheim; Theater Phantasm; Clockwork Handler, a passive): the Blindheim's 30 ft emanation of light with a Fortitude save and 1-hour immunity and a toggle; the Phantasm's designated creature gets +2 to Performance and resistance 10 to mental damage for 1 minute.

## Approaches

1. **Model Close Ranks and Chant of Dominance; ticket the rest (chosen).**
2. Close Ranks only. Safest, but Chant of Dominance uses machinery already merged. Rejected.

## Design

1. **Close Ranks.** One reviewed entry pinned by `descriptionHash`. It grants +2 circumstance to AC and Reflex saves until the start of its next turn. The troop subject is the creature itself, so it is a plain self buff; the audit's `unmodeledTarget` class was only the wording.
2. **Chant of Dominance.** One reviewed entry for the until-end-of-turn rider: any creature the creature damages this turn also takes 1d6 persistent spirit damage, following #1700's Strike-rider pattern. The plan confirms that the rider can apply persistent damage and that "damaged this turn" is read from the event log's damaged targets; if either cannot be done as the text reads, the entry stays off and the audit says why (**owner-review point**).
3. **Left out, three tickets filed by the reporter.** Troop and other-creature buffs (Commanding Shout and both Raise Defenses); Spotlight (the Blindheim's emanation, save and toggle, and the Phantasm's designation; the Clockwork Handler's passive stays never offered); Asp Stance (a stance with a conditional rider on two Flurry Strikes). The audit annotations re-point these abilities from #1762, #1747 and #1759 to the new tickets. Living Shield stays never offered as a passive.

## Testing

Close Ranks grants +2 to AC and Reflex saves, ends at the start of its next turn, and is not offered while active. Chant of Dominance: a creature damaged this turn takes 1d6 persistent spirit damage; a creature missed or undamaged does not; the rider ends at the end of the turn; with persistent damage unappliable the entry is not offered. A changed text disables an entry; the left-out abilities stay not offered with their new owners; the audit golden moves Close Ranks and Chant of Dominance to offered and `MIN_OFFERED_COUNT` rises. The ticket stays open as the tracker; a live check has an Oprak Firestorm Battalion use Close Ranks and an Orc Skullcrushers use Chant of Dominance and then Strike.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
