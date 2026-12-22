# NPC skill-rank source for the ChoiceSet rank predicate (#3348)

Refs #3348, #3214, #3360. Date 2026-12-21.

## Problem

`scripts/feat-effect-choices.mjs` reads a skill rank from the actor's roll options (`skill:<slug>:rank:<n>`, `numericOptionReader`). A character exposes it; an NPC's skills have `rank: null` and no `skill:*` option, so the reader throws and the whole ChoiceSet is dropped, including options that need no rank.

## What reads a rank in the pack (pf2e 8.7.2)

- **Effects with a ChoiceSet.** Memory of Skill: each skill choice carries `lte skill:{choice}:rank 2`. Sacred Defense: the DC 40 option carries `gte skill:religion:rank 4`; the DC 30 option has no predicate.
- **Rule predicates only**, which pf2e evaluates itself, not module ChoiceSets: Devil You Know, Regression.
- Inventive Offensive does not read a rank (its predicate is `item:hands-held`, #3360).

pf2e NPCs have no proficiency ranks, only a modifier. A rank derived from modifier, level and ability would be an invented rule, and there is no source data for a reviewed table.

## Design (owner approved 2026-12-21)

1. **An NPC has no rank, so a rank test is "not met".** The skill-rank reader returns `null` for an actor type with no skill ranks (an NPC or hazard); a character with an unreadable option still throws. A comparison against `null` is false for every operator (`gte`, `gt`, `lte`, `lt`): an unproven rank is not met.
2. **A `not` or `nor` wrapping a null comparison throws**, so a negated rank test can never read true by default; the ChoiceSet is then dropped as today.
3. **Unlocked for NPCs.** Sacred Defense is offered with the DC 30 option only. Memory of Skill still offers nothing (every skill choice is `lte`, none proven) and stays excluded. No other ChoiceSet in the pack reads a skill rank.
4. **Not silent.** A ChoiceSet left with no proven options logs one line ("dropped: NPC has no skill ranks") and goes to the audit list the module already keeps for excluded effects. The review record gains a row for each of the two effects.

## Tests (live-shaped)

An unlinked NPC whose skills have `rank: null` and no `skill:*` option, and a character with `skill:religion:rank:4`, read live:

- Sacred Defense for the NPC offers only the DC 30 option; the character gets both.
- Memory of Skill for the NPC yields no legal options and the audit line.
- A `not` over a rank test throws.
- A character with no readable rank still throws.

## Architecture impact

None.

## Deployment impact

World reload.
