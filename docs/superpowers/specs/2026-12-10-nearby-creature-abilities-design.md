# NPC nearby-creature abilities (#1687)

Refs #1687, stays open as the tracker. Capability ticket split from #1586 (`docs/superpowers/specs/2026-12-04-requirement-predicate-screen-design.md`).

**Depends on:** `npcSelfRequirementHolds` and `enemyWithin` (`scripts/dungeon-combat.mjs`), the self-heal path, the save-outcome machinery.

## Scope

Seven abilities were grouped here as "a nearby creature is in some state"; each has a different effect. Five are built: Feed on Despair (Dread Wisp), Consume Essence (Spitting Sawfly), Drink Emotions (Unfeeling Empath), Blood in the Water (Ulat-Kini Scout) and Siphon Blood in Turkek's text.

## Approaches

1. **A shared `creatureNear` predicate and a reviewed table for the five that fit (chosen).**
2. Use only the existing predicates. Only Feed on Despair is close enough, so it adds little. Rejected.

## Design

1. **Predicate.** A new `creatureNear` in the closed set: `{ within, relation: "enemy" | "any", filter }`, scanning tokens footprint-aware like the other distance predicates. Filters: condition (any of a list of slugs, plus the existing fear-effect test), emotion effect (an effect carrying the emotion trait), persistent damage of a given type (bleed), trait or name (the wood trait, or "coiled conifer"), and aura membership (Turkek's "within its sanguine aura" read as within the aura's radius from its own token; the plan confirms the radius from the creature's aura item).
2. **Entries.** A reviewed `data/npc-nearby-creature-abilities.json`, one hash-pinned entry per text with its predicate, heal formula, rider and frequency.
   - Feed on Despair: an enemy within 15 ft under a fear effect, Drained or Dying; regains 2d8; the creature takes 3d8 void damage (basic Fortitude DC 25 save); once per round. The Gone Dark reignite clause keeps its existing "not automated" note.
   - Consume Essence: adjacent to a creature with the wood trait or a coiled conifer; regains 5d6; the target makes a Fortitude DC 29 save or becomes Drained (the critical-failure wording read by the plan); once per day.
   - Drink Emotions: an enemy within 20 ft under an emotion effect; regains 1d4 and gets the compendium effect for 3 rounds.
   - Blood in the Water: within 30 ft of a creature taking persistent bleed damage; 9 temporary HP and +4 status to Strike damage until its next turn. The text says "begins their turn", so the plan checks whether it can be offered at turn start; if not it is left out and listed.
   - Siphon Blood (Turkek): 2 actions; a creature in its sanguine aura is taking persistent bleed damage; regains 7 HP.
3. **Target choice.** For riders that affect the nearby creature (Feed on Despair, Consume Essence), the target is the nearest matching creature, ties broken by lowest HP then id. Abilities with no rider on the creature only need one to exist.
4. **Left out and listed.** Consume Confusion (extends another creature's Confused duration), Feed on Magic (a spell-cast interception, and "who can cast spells" has no definition), Junth Rundel's Siphon Blood (a blood siphon attached to a target, an item state the module lacks).
5. **Audit.** Modeled rows move to modeled; left-out rows stay listed with their reasons.

## Testing

Each predicate filter is true and false for the right setups (out of range, ally versus enemy, an expired bleed, footprint distance); each entry is offered only when a matching creature exists, applies the right heal and rider, and the frequency limits repeat use; the nearest-match tie-break is deterministic; the hash pins and audit fixture pass and an unreviewed variant fails the audit.

## Architecture impact

None expected: edits to existing files and one data table.

## Deployment impact

None.
