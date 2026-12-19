# Until-healed conditions: Gnaw and Shadow's Displeasure (#2730)

Refs #2730, #2367, #2023, #1574. Builds on #2367's `scripts/until-healed.mjs` (`applyUntilHealed`, the `preUpdateActor`/`updateActor` HP-rise removal, `docs/superpowers/specs/2026-12-13-blood-drain-until-healed-design.md`), the grab-ability machinery (`data/npc-grab-save-abilities.json`, `scripts/npc-blood-drain-apply.mjs`).

## Problem

Two texts (pf2e 8.7.2) share the "until healed" idea but need a different condition or end. The ticket described the Unshadowed ability incorrectly ("Stupefied 1 until healed to 150 HP"); the real text is below.

## Part A: Gnaw (Bergworm, Bergworm Tyrant)

"Requirements: the bergworm has a creature Grabbed from its jaws Strike. ... This deals 1d10 piercing damage and 1d6 cold damage [1d8 cold for the Tyrant]. A creature that takes cold damage in this way is Clumsy 1 until it receives any kind or amount of healing."

1. Two reviewed entries (Bergworm 1d6 cold, Tyrant 1d8 cold), pinned by `descriptionHash` and action cost.
2. Offered only against a creature Grabbed by this bergworm's jaws Strike (existing grab requirement check).
3. No save: damage goes through the normal damage path.
4. The target is Clumsy 1 until healed only if it actually took cold damage after immunity and resistance: a flagged `untilHealed` effect with `conditionSlug: "clumsy"`, ended by any HP rise (not temporary HP). A second Gnaw does not raise it.

## Part B: Shadow's Displeasure (Unshadowed Anchor Root, Haibram, Koride, Okoro)

"When [the creature] has fewer than 150 Hit Points, ... becomes Clumsy 1 and Stupefied 1 until healed to 150 Hit Points or more. These conditions increase to 2 when below 100 Hit Points. When below 50 Hit Points, [the creature] falls Unconscious."

A passive state tied to the creature's own HP, not a grab ability. A module-managed effect on the creature is recomputed on every change to its HP (the #2367 `updateActor` hook):

| HP | State |
|---|---|
| 150 or more | none |
| 100 to 149 | Clumsy 1, Stupefied 1 |
| 50 to 99 | Clumsy 2, Stupefied 2 |
| below 50 | Clumsy 2, Stupefied 2, Unconscious |

Four reviewed entries, one per creature, pinned by `descriptionHash`; the thresholds are read from the text and checked by the validator. Reaching 150 or more removes everything. Other sources' Clumsy, Stupefied and Unconscious are untouched. The AI sees the conditions as any others; nothing is offered or withheld.

## Left out

Other until-healed wordings and HP-tier abilities not in these entries (reporter ticket if wanted).

## Owner-review points

Unconscious below 50 HP is removed when HP rises to 50 or more (the text states no other recovery). The ticket's description of Part B is corrected here to the real text.

## Testing

Gnaw offered only against a jaws-Grabbed creature; cold fully resisted or immune applies no Clumsy; a second Gnaw does not raise it; any HP rise ends it and temporary HP do not. Each tier at 149, 99 and 49; crossing 150 removes everything; moving between tiers updates in place; another source's conditions untouched; a changed text disables its entry. Fixtures carry the live shape of the effect item and the actor's HP as well as the compendium shape.

## Architecture impact

None expected (reuses `until-healed.mjs`).

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
