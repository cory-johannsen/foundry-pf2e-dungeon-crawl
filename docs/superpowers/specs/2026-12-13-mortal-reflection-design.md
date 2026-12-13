# Mortal Reflection (#2372)

Refs #2372, #2023, #1684, stays open as the tracker. Left out of #2023 (`docs/superpowers/specs/2026-12-12-grab-save-drain-design.md`). Text is from pf2e 8.7.2 (Imperfect Automaton, level 6, 1 action, emotion trait).

**Builds on:** #2023's grab-save table, the module's recorded counteract ranks (#1105) and the timed-effect helpers the module uses for module-applied effects (`createTimedEffectFromRules`).

## Problem

Mortal Reflection: "Requirements The imperfect automaton has a creature Grabbed or Restrained. Effect The imperfect automaton draws upon the target's emotions to recall a semblance of mortal feeling, gaining a +5-foot status bonus to its Speed for 1 minute. If the grabbed or restrained creature has an ongoing emotion or mental effect with a counteract rank of 4 or lower, the imperfect automaton can gain a copy of that effect that lasts for 1 minute." The system ships `Effect: Mortal Reflection` for the Speed bonus. The module records counteract ranks only for effects its own abilities apply.

## Approaches

1. **Apply the Speed effect and copy an effect whose rank the module recorded (chosen).** Covers both halves of the text for every effect the module knows the rank of and leaves the rest to the GM instead of inventing a rank.
2. The Speed bonus only, with the copy as a GM note. Simpler, but drops half of the text. Rejected.

## Design

1. **One reviewed entry**, pinned by `descriptionHash`, in #2023's grab-save table; a changed text disables it.
2. **The Speed bonus.** The system's own `Effect: Mortal Reflection` is created on the automaton for 1 minute, with a world-time expiry, as other module-applied timed effects. It carries the +5-foot status bonus to Speed. If the automaton already has it from this ability the duration is refreshed, not stacked, since status bonuses do not stack.
3. **Which effect is copied.** Among the grabbed or restrained creature's effects carrying the `mental` or `emotion` trait with a counteract rank the module recorded (#1105) of 4 or lower, the automaton copies one, the highest rank. The module reads recorded ranks only and never invents one. The text says the automaton "can" gain a copy, so the AI always takes one when one exists.
4. **The copy.** A clone of that effect item is created on the automaton, with the original's rules and the automaton as holder, lasting 1 minute with a world-time expiry. The target keeps its own effect. The copy is flagged with its source so a second use does not copy a copy, and the automaton never holds two copies of the same effect.
5. **No recorded rank.** A mental or emotion effect with no recorded rank is not copied. The card says such an effect was present so the GM can rule on it. A target with no such effect still gives the Speed bonus.
6. **The AI.** Offered when the automaton has a creature Grabbed or Restrained; it prefers a target carrying a copyable effect.
7. **Display.** The card names the Speed bonus and the effect copied with its rank, or that nothing was copied and why.
8. **Left out.** Effects the module did not apply, whose rank the GM rules on.

## Owner-review points

Reading "can gain a copy" as the AI always taking one when it can, and preferring the highest-rank effect when there are several, are this spec's calls. Using only recorded ranks is the module's limit, not a reading of the text.

## Testing

The entry is offered only with a creature Grabbed or Restrained and a changed text disables it. The Speed effect is applied for 1 minute and refreshed, not stacked, on a second use. A mental or emotion effect with a recorded rank of 4 or lower is copied (the highest when several), one of rank 5 or higher or with no recorded rank is not, and the target keeps its own effect. A copy is not copied again and not duplicated. The card reports a present but unrecorded effect. The audit row moves to offered. Fixtures carry the live shape of effect items (traits as a Set on the item, the recorded rank flag, duration) as well as the compendium shape.

## Architecture impact

None expected: edits to existing files and data.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
