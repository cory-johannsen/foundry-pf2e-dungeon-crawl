# Allies Who Hear and Understand a Command (#1772)

**Issue:** #1772 — Bellowing Command and Tactician of Cocytus. Capability ticket from the #1194 sense screen. Related: #981 (ally-buff targets), #978 (restricted extra actions), #1758 (Bark Orders and other area buffs).

**Builds on:** `docs/superpowers/specs/2026-12-08-sense-communication-screen-design.md`, `resolveAllyBuffTargets` and `allyMatchesBuffFilter` in `scripts/dungeon-combat.mjs`, `extraActions` with `restrictTo` in `scripts/agent-candidates.mjs`, and the ambush Quickened in `scripts/npc-ambush.mjs`.

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose: the mechanical "hear and understand" model; 60 feet for Bellowing Command; an immediate Stride for Tactician.

## Summary

Two commands affect "allies who hear and understand": Bellowing Command gives each qualifying ogre ally a restricted Quickened, and Tactician of Cocytus gives each commanded or allied evil creature in telepathy range a free Stride. This adds a "hears and understands" ally filter and the two effects.

## Intent and why

The abilities are not offered today. The rules text defines who is affected by hearing and understanding, which the module can test from data it already has (distance, Deafened, language), so the AI can use them well and players are not buffed-by-accident or ignored.

## Goals, non-goals, anti-goals

- **Goals:** one reusable filter; Bellowing Command's restricted Quickened; Tactician's immediate free Stride; both offered only when at least one ally would benefit.
- **Non-goals:** Bark Orders (stays #1758, may reuse the filter later); a GM prompt per use; any change to #981's other filters.
- **Anti-goals:** buffing a Deafened or foreign-language ally; requiring line of sight for sound or telepathy; moving a creature that would not be commanded.

## Findings

Texts read from the pf2e compendium:

- **Bellowing Command** (one action; auditory, emotion, fear, linguistic, mental): "Each ogre ally who hears and understands this command becomes Quickened until the end of that ally's next turn but can use the extra action only to Step or Stride." No range is stated.
- **Tactician of Cocytus** (one action; concentrate): the Gelugon "can telepathically send a tactical repositioning to its allies, allowing all commanded or allied evil creatures in the range of its telepathy to immediately Stride (or Burrow, Climb, Fly, or Swim, if the creature has the corresponding Speed)." It is a free Stride, not a Step.

#981's `resolveAllyBuffTargets` already picks standing allies by side, distance, line of sight and trait filters, and skips allies already carrying the effect. #978's restricted extra action (`restrictTo`) already expresses "Quickened, the extra action only for X". The module has no out-of-turn movement call today.

## Approaches

1. **Mechanical model (chosen).** An ally qualifies on distance, not Deafened (and the user not silenced), and a shared language; telepathy needs only the range.
2. Range only. Simpler, but ignores "understand". Rejected by the owner.
3. GM confirms each time. Most faithful but a prompt on every AI turn. Rejected.

Tactician's Stride: immediate (chosen), with a next-turn grant as the fallback; next-turn only was rejected as departing from the text.

## Design

1. **Filter.** A new `hearsAndUnderstands` filter beside `allyMatchesBuffFilter`'s existing types. An ally qualifies if it is a standing ally of the user (the same checks `resolveAllyBuffTargets` makes) and: it is within range (60 feet for Bellowing Command, the specifier's call because the text states none; the user's telepathy range for Tactician), it is not Deafened, the user is not silenced, and it shares a language with the user (`system.details.languages`). Tactician skips the language check. No line of sight is required.
2. **Bellowing Command.** Each qualifying ogre ally (a trait filter, "ogre") gets Quickened until the end of its next turn with the extra action restricted to Step or Stride through #978's `extraActions` and `restrictTo`. An ally already carrying the effect is skipped. The AI offers the command when at least one ally would benefit.
3. **Tactician of Cocytus.** Each commanded or allied evil creature in the Gelugon's telepathy range takes one free Stride immediately, chosen by the same movement planner it uses on its own turn, using Burrow, Climb, Fly or Swim if that is the ally's Speed. No actions are spent. **Fallback:** if the builder finds out-of-turn movement cannot run safely, the ally gets a one-shot free Stride on its next turn with a GM note about the deviation.
4. **Bark Orders.** Stays under #1758; it can reuse the filter once it lands.

## Error handling and edge cases

- A missing language list, or unreadable Deafened state, excludes that ally rather than guessing.
- A user with no telepathy range makes Tactician not offered.
- A Stride that no legal destination serves is skipped for that ally.

## Testing

The filter's range, Deafened, silenced and shared-language cases, and Tactician's telepathy-only case; Bellowing Command's ogre-only filter and the Step-or-Stride restriction; the immediate-Stride path and its fallback; not offered when no ally qualifies.

## Architecture impact

None, unless the builder adds a file.

## Deployment impact

None.

## Left to the builder

Where the telepathy range is read from the user's senses; whether out-of-turn movement can run as designed or the fallback applies; whether the evil-creature check uses the trait or the alignment field.
