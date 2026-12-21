# Troop: check-kind offer filter and the remaining effect creators (#3489, #3491)

Refs #3489, #3491, #3488, #3479, #3445, #3480, #3266, #3268, #3272. Date 2026-12-21.

## #3491: the check kind on the candidate

Troop Defenses (NPC Core pg 231): troops are typically immune to non-damaging effects that target a single creature; Demoralize is the book's own example. #3488 (`scripts/troop-segments.mjs`, `singleCreatureNonDamaging`) left `checkVsDc` out because the candidate does not say what the check does.

The reviewed rows (`data/npc-check-abilities.json`, 12 entries) split:
- **Demoralize check** (Pyre's Mercy): effect on the target, dropped.
- **A `condition` outcome** (Call to Halt: Paralyzed, Frightened; Unbelievable Connection: Stupefied 1): effect on the target. A single-creature row is dropped; Call to Halt is an area and stays, because the existing rule treats an ability reaching 5 or more creatures (`SEGMENT_TARGET_COUNT`) as not "a single creature".
- **Mark, step or Recall Knowledge only** (Sage's Analysis, Accelerating Inquest, and the mark-only rows Conduct the Experiment and Medical Malpractice): nothing is placed on the target. Sage's Analysis is one TokenMark on the sage (the bonuses are the sage's); a step moves the caster. RAW allows them against a troop, so they stay offered. **Decision on the ticket's open question:** a Recall Knowledge based mark is not an effect on the creature and stays legal against a troop.
- **A `grantEffect` outcome** (Remember, You're Under Oath, Goblin Song, the stances, Call to Halt's effect): the row does not say who receives it today.

### Design (owner approved 2026-12-21)

1. Each reviewed row gets one hash-pinned field `effectOnTarget` (true/false), set by the plan from the row's real text: `demoralize` is always true, any `condition` outcome is true, `mark`/`step`/`recallKnowledge` alone is false, a `grantEffect` outcome is reviewed per row (stances are self effects, so false). A row without the field is offered (today's behaviour) and the completeness test flags it.
2. `checkAbilityEntry` (`scripts/combat-leaves-2.mjs:2026`) copies `checkKind` and `effectOnTarget` onto the candidate.
3. `singleCreatureNonDamaging` gains a `family === "checkVsDc"` line: `effectOnTarget === true` and reach under `SEGMENT_TARGET_COUNT`.

## #3489: which effect creators need every segment

A troop is one creature (#3495), so a persistent effect belongs to the whole troop (dispatcher ruling, #3480). Two families were read:

- **`withCoverBonus` (`scripts/dungeon-combat.mjs:6870`) and `withSwallowOffGuard` (`scripts/combat-leaves-3.mjs:2222`)**: create an effect on the target's actor, run ONE roll, delete it in a `finally`. The roll reads the attacked segment's own actor, so the one-actor shape is correct and stays. Wiring them to every segment would only multiply the creates and deletes.
- **Persistent families** (read later from whichever segment is asked): `castBuffSpellAndApply`, `applyBaseManeuverOutcome`, `applyNpcCheckHeal`, `executeGunslingerFeat`, `applyRevealingLight`, `applyIronCommandExtraDamage`, `afflictions.mjs` `createMarker`, the #1210 immunity mirror, and the record effects of `npc-ended-by`, `sound-mimicry`, `false-foe` and `until-healed`. Provisionally these need the #3272 funnel (`createOnEachSegment`, `scripts/linked-effect.mjs`); **the plan confirms each by reading its code** and records a verdict per family (wire, or one-actor is correct, with the reason) before wiring.
- Left out as in #3487: Don Mask's boon (its carrier is not a troop), Fresh Produce (a held item), PC-feat user effects.

## Tests (live-shaped)

A troop's unlinked synthetic actors, `flags.pf2e.troop` an object, the token-less combatant of #3495. Cases: Pyre's Mercy and Unbelievable Connection dropped against a troop; Sage's Analysis and Accelerating Inquest offered; Call to Halt (area) offered; a row without `effectOnTarget` offered; each wired persistent effect lands on every segment; a transient wrapper still creates its effect exactly once. Beside the pack shape.

## Architecture impact

None.

## Deployment impact

World reload.
