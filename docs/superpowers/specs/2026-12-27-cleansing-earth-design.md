# Cleansing Earth (Humanitarian Hermit): a difficult-terrain emanation and a temporary-HP grant (#3094)

Refs #3094, #1946, #2740, #984, #1702. Date 2026-12-27. Unblocked 2026-12-27: its dependency #2740 closed 2026-12-22 (28 of 28 maps annotated and merged).

## Text (pf2e 8.7.2)

Humanitarian Hermit (level 9, `pathfinder-npc-core`): Cleansing Earth, 3 actions, traits plant and primal, frequency once per hour (`{ max: 1, per: "PT1H" }` on the item): "Effect: The humanitarian blesses the land and their allies. In a 30-foot emanation, plants grow and become difficult terrain. Additionally, all allies in the emanation gain 20 temporary Hit Points and can ignore the difficult terrain. These effects last for 1 minute." The linked `Effect: Cleansing Earth` (bestiary-effects) is one rule, `TempHP 20`, lasting 1 minute.

## What already exists

- The terrain half is an existing step: `createZone` in `data/npc-prose-abilities.json` makes an emanation Region with a terrain kind and a duration in seconds (Belly Grease, Conjure Storm); `followsSource: false` leaves it fixed on the ground.
- "Allies ignore it" is the zone's `enemyOnly` option (#1702): in `buildMoverCellCost` (`scripts/combat-leaves-2.mjs`) `isEnemyOf` is `!sameSideAs(source)`, so the zone is skipped only for the source's own side and charges everyone else, neutrals included. That is exactly the text; no new field is needed.
- The frequency half is already read: the item carries a real hourly frequency, so the existing gate applies and no `oncePerHour` marker is needed.
- The missing piece is the temporary HP: the `applyEffect` step in `scripts/npc-prose-execute.mjs` applies a timed effect to the user only, and a zone effect would grant temp HP each time someone entered, which is wrong. It needs a once-at-activation grant to the allies in the emanation.

## Design (owner approved 2026-12-27)

1. One reviewed row `cleansing-earth|humanitarian-hermit` in `data/npc-prose-abilities.json`, hash-pinned to the real text, cost 3, with two steps: `createZone` (shape emanation, 30 feet, centred on the user, terrain `{ kind: "rubble", enemyOnly: true }`, duration 60 seconds, `followsSource: false`), and a new closed step `applyEffectToAllies` (`{ shape: "emanation", distanceFeet: 30, effectUuid: <bestiary Effect: Cleansing Earth> }`).
2. The new step copies the pack's own effect to each ally standing in the emanation at that moment (same side, standing, not the user), through the existing `createTimedEffectFromRules`-style helper; nothing is hand-built. It is validated in the table validator as a closed step kind.
3. Offer policy (my call): the table's usual gate plus at least one ally in the emanation, so the grant is not wasted; not offered while the hourly frequency is spent.
4. The row is added to the prose-ability audit and its fixture, as every row is.

My calls, flagged for the owner: the user is not its own ally (read as "all allies in the emanation" excluding the humanitarian, since a creature is not its own ally and an emanation does not affect its source unless stated; Plan Task 1 reads the Player Core text and the row follows it); `kind: rubble` is ground terrain: it affects walking and climbing movement, not flying, because "plants grow" is a ground effect (the plan reads `MODE_RULES` to confirm which modes `rubble` charges).

## Left out

Call Dancers (no ticket); a zone that follows the user.

## Plan Task 1 (live)

Read the live shape of the zone Region the step makes; how `sameSideAs` treats a neutral and a defeated creature; how an emanation's membership is computed for allies in a live scene; and the Player Core wording on allies and emanations.

## Tests (live-shaped)

A live Humanitarian Hermit with the real ability item, a live ally and a live foe:

- the use creates a 30-foot zone for 60 seconds, and the ally pays no difficult-terrain cost while the foe and a neutral do;
- the ally in the emanation gets Effect: Cleansing Earth (20 temporary HP, 1 minute) and one outside it does not;
- a second use within the hour is refused;
- a drifted text drops the row;
- the new step kind validates and a malformed one is rejected.

## Architecture impact

None expected (a new step kind in existing modules).

## Deployment impact

World reload (module code and data under `scripts/` and `data/`).
