# Petrifying Glance (#1646)

**Issue:** #1646 — automate Petrifying Glance (a reaction) and tag its Slowed for Petrifying Gaze. Follow-up from #1607.

**Builds on:** `docs/superpowers/specs/2026-12-04-petrifying-gaze-history-design.md` (#1607), `scripts/npc-aura-linked-abilities.mjs` (the Petrifying Gaze entry, `GAZE_FAMILY` and `sourceFamily`), `scripts/npc-reaction-overrides.mjs`, `scripts/npc-reaction-triggers.mjs` (`proximityStartTurn`), `resolveProximityTurnReactions` and `collectProximityReactionOptions` in `scripts/dungeon-combat.mjs`.

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose: follow the `visual` trait on each item for the sight rule.

## Summary

Petrifying Glance (Basilisk, its variants and five Dracolisks) is a reaction: when a creature the reactor can see within 30 feet starts its turn, the target attempts a Fortitude save or is Slowed 1 for 1 minute. It is not automated today, so its Slowed is untagged and Petrifying Gaze cannot count it as "already slowed by Glance"; the Gaze result card carries a GM note instead. This automates Glance and tags its Slowed with the Gaze's own source family, which removes the note.

## Intent and why

The two abilities are one mechanism in the rules (a Glance Slowed plus a failed Gaze save petrifies). Automating only the Gaze left half of it to the GM.

## Goals, non-goals, anti-goals

- **Goals:** Glance as a start-of-turn reaction against opponents; a tagged Slowed; the Gaze's untagged-Slowed note removed.
- **Non-goals:** changes to the Gaze's own outcomes or the Dracolisk blood-restoration note; other reaction shapes; Glance against allies.
- **Anti-goals:** a spell's Slowed ever petrifying; a blinded target saving against a visual Glance.

## Findings

Ten creatures carry Petrifying Glance: the Basilisk (Bestiary and Monster Core, DC 20), the Freshly Bloomed Basilisk (DC 25), the Stonemaker (DC 20), Eylthia's Basilisk (DC 23) and the Black, Blue, Green, Red and White Dracolisks (DC 26). Each has its own inline Fortitude check. The newer texts carry the `visual` trait; the oldest Basilisk text does not. The wording varies ("it gains the Slowed 1 condition", "it's Slowed 1", "it becomes Slowed 1"). `proximityStartTurn` is registered and wired; the only executable reaction shape today is `counterStrike`. The Gaze entry already applies Slowed 1 for 60 seconds tagged `petrifyingGaze` and refuses a blinded target through `requiresSight`.

## Approaches

1. **A generic `saveCondition` shape registered through the reviewed override table (chosen).** Hand-reviewed, text-guarded, reuses the Gaze's tag.
2. A hard-coded Glance special case. Smaller but leaves nothing reusable. Not chosen.

Sight rule: follow the `visual` trait on each item (chosen) over always or never requiring sight.

## Design

1. **Trigger.** `proximityStartTurn` at 30 feet. The reactor must see the target. Offered only against opponents (the AI never glances its own allies). The normal one-reaction-per-round economy applies.
2. **Shape and entry.** A new `saveCondition` effect shape ("the target saves; a failure applies a tagged condition"), registered in `npc-reaction-overrides.mjs` under `petrifying glance` with guard strings for each text variant. A changed text disables the entry. The save and DC come from each item's inline `@Check`. A failure or critical failure applies Slowed 1 for 60 seconds with `sourceFamily: petrifyingGaze`; a success does nothing.
3. **Sight rule.** If the item has the `visual` trait, a blinded target gets no save and nothing happens. The oldest Basilisk text has no visual trait, so sight is not required there.
4. **Closing the loop.** A Glance Slowed now carries the tag, so the Gaze's "already slowed by this ability or Glance" check works. The Gaze's `untaggedPriorNote` is removed: an untagged Slowed is simply from another source and never petrifies.
5. **Player targets.** A player character's save goes through the same path as other aura-linked saves; the tag lands on the created condition.

## Error handling and edge cases

- A target already carrying a tagged Slowed is not made Slowed again by Glance (Slowed does not stack); the Gaze's own check still sees the tag.
- An unreadable sight state counts as not seeing: no Glance.
- A changed compendium text disables the entry and fails its guard test.

## Testing

Each text variant matches and is disabled when changed; the trigger fires only for opponents within 30 feet that the reactor can see; the DC comes from each item; the tag is applied on failure; the visual-trait sight rule; the Gaze petrifies after a tagged Glance Slowed but not after a spell Slowed; the golden reaction audit counts update.

## Architecture impact

None, unless the builder adds a file.

## Deployment impact

None.

## Left to the builder

Whether guard strings are one entry with a list or several keyed entries; the exact audit counts; wording of the result card.
