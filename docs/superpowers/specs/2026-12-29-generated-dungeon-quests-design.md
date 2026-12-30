# Generated quests for each dungeon (#4270)

Refs #4270, #615, #4147, #163. Stays open as the tracker. Milestone 1.1 (Narrative expansion). Owner-approved design (2026-12-29).

## Intent

Each generated dungeon gets a main quest that ties its narrative and puzzle rooms into one story, gives the dungeon a reason to exist and the run an end goal, and pays an extra reward in the final room after the boss falls. It also gets optional side quests: goals related to the story but not required, unrelated to the boss, each paid the moment the goal is met.

## Decided with the owner

- Completing the main quest earns an extra reward in the final room after the boss is defeated. It has story beats carried by the narrative and puzzle rooms; the reward needs the beats gathered and the boss defeated.
- **Missed beats scale the reward** (not all-or-nothing, not recoverable): the reward grows with the fraction of beats gathered and is full when all are gathered.
- **Side quests:** the four goal types defeat a named foe, rescue or find an ally, solve a specific puzzle or disarm a specific trap, and recover an item. The count scales with the dungeon's size. A hidden or optional-room goal is left out.
- **Display:** the dungeon app panel plus chat cards; no journal.

## What exists (read)

`buildRoomSequence` (`scripts/dungeon-deck.mjs` ~298) is seeded and ends in a combat room flagged `isGoal: true`; `lootGpForTreasureRoom` / `depthBiasFor` scale treasure by depth, with the goal room at the maximum. `setObjective` (`scripts/dungeon-runner.mjs` ~932) writes a run-wide free-text `objective`; the narrative `goal` archetype pre-fills it (`scripts/narrative-mechanics.mjs`). The agent's customization prompt says "Never invent mechanics" (#615 on that tension). No quest model exists.

## Design

1. **The quest plan.** A new pure leaf `scripts/quests.mjs` builds a plan from the seed and the room sequence, from its own seeded stream so existing seeds' room layouts do not change. Main quest: title, giver, story line, 3 or 4 beats, each bound to one narrative or puzzle room. Side quests: one per four rooms and at least one in a dungeon of eight rooms or more (my call), each with one goal of one of the four types, bound to a non-boss room. The plan lives in the run state beside `objective` and is never regenerated mid-run.
2. **Detection.** Beat gathered: its room resolves successfully (narrative Continue; puzzle solved). Named foe: one creature of a combat room is marked, done when defeated. Ally: done when an `ally` narrative room resolves. Puzzle or trap: done on its successful resolution. Item: a quest item in one room's loot or behind its puzzle, done when taken. Every hook reuses events the module already emits; a throwing hook never blocks the room.
3. **Rewards (module-controlled).** From the existing depth-scaled treasure tables through the existing loot path. Main: paid in the boss room after the boss falls, full with all beats gathered, scaled by the fraction gathered, nothing extra at none. Side: paid on completion, smaller than the main reward at the same depth (my call), never reduced. Paid once, recorded in run state.
4. **Display.** The panel shows the main quest, each beat gathered or not, and each side quest open or done; the main quest title becomes the objective line. Chat cards: quest given, beat gathered, side quest complete, main reward paid. Players see only what they have found; a side quest's goal room is not revealed ahead of time.
5. **Text (my call).** Structure and rewards are deterministic and never come from the model. With the agent service on, the model may write the title, giver and story from the structure, within the "never invent mechanics" guardrail; with it off, reviewed templates supply the text. The text is only flavour.
6. **The named foe (my call).** One creature the room already has, made elite, so the room's encounter budget does not grow. The plan checks the elite adjustment against the pf2e rules before building it.

## Left out

A hidden or optional side branch, journal entries, quest persistence between dungeons, player-authored quests. Real-play scenes only: scratch scenes get no quests.

## Tests

A plan is deterministic for a seed and leaves the room sequence unchanged; beat and goal detection per type; scaled-reward arithmetic; a reward is paid once; chat cards are public-safe; the plan survives a reload. Live check: a scratch dungeon run to the boss.

## Approaches considered

(a) A seeded plan in run state with module-controlled rewards and detection (chosen). (b) A model-authored quest with model-set rewards (rejected: breaks the "never invent mechanics" guardrail). (c) Extending the free-text `objective` only (rejected: no detection or rewards).

## Architecture impact

A new leaf `scripts/quests.mjs`; the plan runs `update-architecture-docs`.

## Deployment impact

`scripts/`, `data/` and templates change, so a world reload after the update; no restart.
