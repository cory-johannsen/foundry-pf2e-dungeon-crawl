# Curses and ongoing effects, groups A to C (#2381)

Refs #2381, #1613, stays open as the tracker. Left out of #1613 (`docs/superpowers/specs/2026-12-12-save-remainder-umbrella-design.md`, appendix class E). Texts are from pf2e 8.7.2.

**Builds on:** #1096's curse effects (`docs/superpowers/specs/2026-10-09-curse-suppression-and-removal-design.md`), #1102's sustained save effects (`docs/superpowers/specs/2026-10-09-sustained-save-effects-design.md`), the timed-effect helpers (`createTimedEffectFromRules`) and the compulsion seam in `scripts/sustained-effects.mjs` (`compelledCandidates`).

## Problem

Class E of #1613 is 23 abilities whose effect has an unlimited duration, a stacking value, a repeat save, or an extension on reuse. The module has curses with unlimited duration, sustained save effects and timed effects, but not the repeat-save schedule, the decaying stack or the per-creature extension.

## Approaches

The 23 do not share one mechanism. Groups A (a repeat save ends it), B (a stacking, decaying value) and C (extends on reuse) share one set of effect machinery and go in this spec (chosen). Group D (about nine abilities each with its own mechanism, several not really ongoing effects) is left to follow-up tickets. One spec per group was rejected: the three groups share the same timed-effect and save-schedule machinery.

## Design

1. **Scope.** 14 abilities, as reviewed entries pinned by `descriptionHash` per distinct text; a changed text disables its entry. The group D abilities (Suspend Soul, Generate Sphere, Death Grip, Devour Life, Bore into Brain, Brand of the Impenitent, Compel Condemned, False Foe, Luring Cry and Spray Pollen) are left out.
2. **One record.** An ongoing effect is a module-managed effect on the target holding the source ability, the conditions and values it grants, an optional expiry in world time (none for unlimited), an optional next-save time with its save and DC, an optional decay step (reduce by 1 every 24 hours), a maximum value and an optional extension counter. It builds on #1096's curse effects, #1102's sustained save effects and the timed-effect helpers.
3. **Group A: a repeat save ends it.** Braincloud (Shoggti): Will DC 25 or Stupefied 2, unlimited, a new save once per day. Dancer's Curse (Caligni Dancer): Will DC 18 or Clumsy 1 and Stupefied 1 until removed, 24-hour immunity, a new save once per hour. Dreadful Prediction (Moon Hag, once per round): Will DC 29, Stupefied 2 (3 on a critical failure) until the curse is removed, 24-hour immunity whatever the result; the -2 circumstance penalty to the save if it can see the moon is a GM note. Vanth's Curse (Vanth DC 25, Vanth Warrior DC 34, three times per day): a critical success is unaffected with 24-hour immunity, a success is Stupefied 1 (2 for the Warrior) for 1 minute, a failure is Stupefied 2 (3) for 1 hour and rises by 1 each time the target gains the dying condition up to a maximum of 4 (6), and a critical failure is the same but permanent. All Becomes Flame (Cinder Archdragon DC 39, Ravener DC 42, 1-day immunity regardless): a success curses for 1 round, a failure for 1 hour and a critical failure for 1 day; the curse is recorded with its duration and suppress action as #1096's curses are, but converting damage to fire is a GM note, because the module has no way to rewrite a creature's damage type. Isolating Words (Seraptis, Will DC 37): cut off for 1 minute, permanent on a critical failure, 24-hour immunity regardless; treating no one as an ally is a GM note. Hurtful Critique (Aphorite Sharpshooter, Will DC 18): the system's own `Effect: Hurtful Critique`, -1 circumstance to attack rolls (-2 on a critical failure) for 1 minute or until the target makes a successful Strike against the sharpshooter; a critical success or such a Strike gives 1-hour immunity. Wrath of Fate (Theletos, 60-foot cone, recharge 1d4 rounds): Will DC 26 or Slowed 1 indefinitely through the system's `Effect: Wrath of Fate`; the roll-twice choice that ends it is a GM note.
4. **Group B: a value that stacks and decays.** Lamia's Caress (Lamia, Will DC 23): failure gives Stupefied 1, each further failure raises it by 1 to a maximum of 4. Matriarch's Caress (Ishti, Will DC 40): Stupefied 1 (2 on a critical failure), further failures +1 (+2), maximum 4. The Lamia Matriarch (Will DC 28): Stupefied 2 (4 on a critical failure), further failures +1 (+2), maximum 4. All decrease by 1 every 24 hours, tracked by a decay time on the record and a world-time hook that steps it down and removes it at 0.
5. **Group C: extends on reuse.** Beckoning Call (Rusalka, DC 27 and 29; 300-foot emanation, non-fey): Fascinated for 1 round and a use on a later round extends it by 1 round for all affected; a success gives 24-hour immunity; a failure must spend each action moving closer, applied through the compulsion seam (`compelledCandidates`); a critical failure allows a new save if attacked. Worm Trill (Frost Worm DC 32, Pakano; 100 feet): Fascinated for 1 round, extending by 1 round on reuse, 24-hour immunity on a success, and on a critical failure hostile actions do not end it. Fiddle (Grig, Will DC 18; 30-foot emanation): success gives 10-minute immunity, failure Off-Guard and a -10-foot status penalty to Speeds, critical failure also Slowed 1, through the system's `Effect: Fiddle`, with no extra saves while it keeps fiddling each round.
6. **Saves and schedule.** An AI-controlled creature's due save is rolled automatically at the start of its turn through the module's save path. For a player character the module whispers the GM that a save is due and the GM rolls it.
7. **The AI.** Each active entry is offered when a legal target is in range; it prefers a target not already carrying its effect or immunity.
8. **Display.** Each card names the save, the effect and its duration; each decay or extension is posted as a line.
9. **Left out.** The nine group D abilities, which the reporter is asked to ticket in clusters, and the GM notes above.

## Owner-review points

The repeat-save schedule is world time, not rounds. The player-character save is a GM whisper, not an automatic roll. Modelling All Becomes Flame, Isolating Words and Wrath of Fate as recorded curses with GM notes is this spec's call.

## Testing

Each entry is offered only against a legal target and a changed text disables it. Save outcomes by degree: the listed conditions, values, durations and immunities. A repeat save ends Braincloud, Dancer's Curse and the other group A effects only when due and passed; Vanth's value rises on gaining dying up to the cap and a critical failure is permanent. The stacking values rise by 1 (2 on a critical failure) to 4, and decay by 1 every 24 hours of world time and end at 0. A reuse extends Beckoning Call and Worm Trill by 1 round for creatures already affected, and a success grants immunity. A due save for a player character posts a GM whisper. The audit rows move to offered. Fixtures carry the live shape of effect items (flags, duration, badge value) and of the dying condition as well as the compendium shape.

## Architecture impact

A new data table and an effect-record module: the plan updates the architecture docs.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
