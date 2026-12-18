# Recording kineticist impulse uses (#2490)

Refs #2490, #2166, #1857, stays open as the tracker. Found by the planner while planning #2166 (PR #2489). Texts are from pf2e 8.7.2.

**Builds on:** #1102's sustained effects (`scripts/sustained-effects.mjs`: `readSustaining`, `recordSustaining`, `buildSustainCandidates`, `executeSustain`), #2166's `turnStart` trigger and Effortless Impulse option (`scripts/turn-start-feat-trigger.mjs`), and the kinetic state (`scripts/kinetic-state.mjs`).

## Problem

The `sustaining` record holds only NPC save-ability uses, and sustained effects are excluded from module-run self effects (`isUnsafeSelfEffectForNpc`), so no kineticist impulse is ever recorded as sustainable. Effortless Impulse (free, "Your turn begins": Sustain one of your active impulses that can be sustained) is therefore never offered for a kineticist in play. Each Sustain candidate also needs an affected enemy.

## What the pack says

Of the three impulses named as unblocked, only Clear as Air (2 actions) has a Sustain clause: Invisible until the end of your next turn, you can Sustain the impulse, a hostile action ends it (the level 10 and 16 versions soften that), and using it again within 10 minutes makes you Concealed instead. Walk Through the Conflagration (a teleport) and Fresh Produce (a heal) have no Sustain; the plan re-checks how they depend on this record.

## Design

1. **The record.** When the AI uses an impulse in the reviewed table, a record is written into the existing `sustaining` flag (`recordSustaining`): the impulse, the effect it applied (item id), the round it was used, a round cap, `roundsSustained` and the world time of the use. Combat end clears it, as for the NPC records.
2. **A self variant of the Sustain candidate.** A record flagged `self: true` counts as sustainable while its own effect is still on the actor, so the cost-1 candidate carries the impulse's name. Executing it moves the effect's expiry to the end of the kineticist's next turn and adds 1 to `roundsSustained`. It ends the record at the cap, if the effect is gone, or if the kineticist is defeated.
3. **Effortless Impulse.** #2166's option already builds one option per Sustain candidate from these records; it runs the same execution as a free action at turn start. No change there.
4. **The reviewed table.** `data/kineticist-sustained-impulses.json`, entries pinned by `descriptionHash` (a changed text disables the row; a duplicate name plus hash is refused), each giving the impulse name, the cap in rounds (from the text, or null), the effect it applies and what ends it early. It starts with Clear as Air (Invisible until the end of your next turn; a hostile action ends it at the base level; a use within 10 minutes, read from the stored world time, grants Concealed in place of Invisible). Other impulses with a Sustain clause are added by their own tickets as they are modelled.
5. **Module-run self effects.** The exclusion of `duration.sustained` effects is kept for everything else; a table row names its effect explicitly, so it is applied without being treated as a generic sustained effect.
6. **Display.** The card names the impulse, the round count and the cap.
7. **Left out.** The other impulses with a Sustain clause (their own tickets), the level 10 and 16 hostile-action softening of Clear as Air (a limitation until #2167's plan decides), and player-controlled kineticists.

## Dependencies

#1102 (merged) and #2166 (at verification).

## Owner-review points

A self-flagged record counting as sustainable while its effect stands, and starting the table with Clear as Air only.

## Testing

Using a table impulse writes the record; the Sustain candidate appears for a self record with its effect still on the actor and not otherwise; executing it extends the effect and counts the round; the cap, a missing effect and defeat all end it; Effortless Impulse's option appears and runs it free at turn start; a changed text disables the row; a reuse within 10 minutes yields Concealed. Fixtures carry the live shape of the `sustaining` flag, the effect item (`duration`, `slug`) and `_stats.compendiumSource` as well as the compendium shape.

## Architecture impact

A new data table: the plan checks `docs/architecture.md`.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
