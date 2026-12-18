# Coupled and trait-conditional conditions (#2390)

Refs #2390, #1613, stays open as the tracker. Class K of #1613 (`docs/superpowers/specs/2026-12-12-save-remainder-umbrella-design.md`). Texts are from pf2e 8.7.2.

**Builds on:** #915's save and degree engine (`applyNpcAbilityDegree`) and #933's `whileCondition` expiry (`whileConditionEnded` in `scripts/combat-primitives.mjs`).

## Problem

Seven abilities fail on one shape: a condition that lasts only "as long as" another condition, a delayed condition, or a trait-conditional one.

## Design

1. **Scope.** Seven abilities, 15 reviewed entries pinned by `descriptionHash`, one per distinct text; a changed text disables its entry. Piercing Shriek 4 texts (Will DC 23 Germinated Mandragora, 20 Bruorsivi, 40 Mandragora Swarm, 23 Mandragora); Regal Shriek 2 (Alce, Griffon); Sickening Display 2 (Cythnigot DC 17, Vlorian Cythnigot DC 20); Trumpet Blast, the Trumpet Archon only (Fortitude DC 34; the Oppali's Trumpet Blast is area damage and not this class); Frighten 4 (Saggorak and Watchtower Poltergeist DC 33, Erissa/Pathfinder Sentinel and Poltergeist (Holy Hand) DC 21); Fascinating Display (Shoggti) and Radiant Wings (Quetz Coatl). All run through #915's engine.
2. **One new rider, "while".** Each entry gets a list of coupled and delayed riders on top of its degree outcomes. A rider names the condition it grants and what keeps it alive.
   - *While another condition lasts* (#933's `whileCondition`). Piercing Shriek: a critical failure is Sickened 2 and Slowed 1 while it stays sickened; the floor ("can't be reduced below 1") is a GM note. Sickening Display: a failure is Sickened 1 and Off-Guard while sickened (a critical failure Sickened 2; the Vlorian text is Off-Guard likewise); a success is Off-Guard until its next turn. Regal Shriek: animals are Slowed 1 (a critical failure Paralyzed) while Frightened. Trumpet Archon: a failure is Stunned 1 and Off-Guard while stunned. Frighten: a critical failure is also Fleeing for as long as it is Frightened.
   - *After another condition ends* (a delayed rider). Fascinating Display: a failure is Fascinated for 1 minute, then Sickened 1 once the fascination ends; a critical failure also cannot use reactions while fascinated and is Sickened 2 afterwards; a success is Sickened 1 at once.
3. **Trait conditions.** A rider carries a requirement on the target, checked against the creature's traits (live shape: a Set on the actor): animals for Regal Shriek, non-mandragoras for Piercing Shriek, non-archons for the Trumpet Archon, and an unholy creature taking Stunned 3 on Radiant Wings' critical failure. Radiant Wings is otherwise Dazzled 1 round on a success and 1 minute on a failure, 24-hour immunity on a critical success, against each enemy in a 30-foot emanation.
4. **Immunities.** Each entry carries its stated immunity: Regal Shriek 10 minutes to all griffons' Regal Shrieks regardless of result, Sickening Display and Fascinating Display 1 minute once the save is attempted, Trumpet Archon 10 minutes, Frighten 1 minute on a success.
5. **Frighten's visibility.** The four poltergeist texts require the poltergeist to be Invisible; it becomes visible for the use and invisible again at the start of its next turn, reusing the invisibility the module tracks. A poltergeist that is not invisible does not offer Frighten.
6. **AI.** Each entry is offered when its requirement holds and an enemy is in the area; the displays prefer the larger group.
7. **Display.** The card names the save, the outcome and the coupled or delayed rider.
8. **Left out.** The Slowed floor (a GM note) and the Oppali's Trumpet Blast.

## Dependencies

#915 and #933, both merged.

## Owner-review points

Reading Frighten's "becomes visible" as the module toggling the poltergeist's invisibility, and the Slowed floor as a GM note, are this spec's calls.

## Testing

Each entry is offered only when its requirement holds; a changed text disables it. Degree outcomes grant the listed conditions; a "while" rider ends when its governing condition ends (also when it is removed early); a delayed rider fires when the fascination ends; trait conditions apply only to matching creatures; immunities are recorded; Frighten requires and then restores invisibility. Fixtures carry the live shape (traits Set, condition slugs, effect flags) as well as the compendium shape.

## Architecture impact

A new data table: the plan updates the architecture docs if imports change.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
