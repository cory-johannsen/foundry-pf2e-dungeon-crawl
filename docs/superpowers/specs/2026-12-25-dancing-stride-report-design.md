# Dance of Death: report each dancing Stride's result (#3701)

Refs #3701, #3450, #3710. Date 2026-12-25.

## What I found (on `origin/main`)

- `stepToward` (`scripts/dungeon-combat.mjs`) returns one string per call: `"moved"` or `"disrupted"` (a reaction stopped it) after a real walk, or `"already-there"`, `"no-speed"`, `"no-route"` or `"blocked"` when it refuses (`"no-closer"` exists but the dancing call never asks for it).
- `spendDancingActions` (`scripts/forced-actions.mjs`) discards that string. It also skips silently when `maxFeet` is 0 (no land Speed) and when there is no opponent to Stride toward.
- A player's dancing turn already gets a GM card (`DancingCard`); an AI creature's turn gets nothing.
- The action is spent either way, which is right: dancing is a move action that allows a Stride, so a refused Stride still costs the action.

## Design (owner approved 2026-12-25): one GM whisper per dancing creature per turn

1. **Collect results.** The loop records a result for every action it spends: `moved`, `disrupted`, `already-there`, `no-speed`, `no-route`, `blocked`, `failed` (the call threw), plus the two silent skips as `no-land-speed` and `no-opponent`. Spending is unchanged: `spent` and the action count are untouched.
2. **One report, in words,** for an AI creature only (a player already gets its card). Example: "Goblin Warrior is dancing (3 actions): Stride 1 moved; Stride 2 already adjacent to Orc Brute; Stride 3 no route to Orc Brute." Identical consecutive results are folded ("Strides 2 and 3: blocked").
3. **Naming the foe:** the line names the nearest opponent the loop chose.
4. **Per-turn idempotence** comes from the existing `rec.spent.stamp` guard; no new latch.
5. **Words in `lang/en.json`:** a new key `PF2EDC.Dungeon.Trap.Reaction.DancingReport` takes `{name}`, `{count}` and `{results}`, with one key per result word. The player card stays as it is.
6. **Left out:** retrying a refused Stride, or changing how a refused Stride is charged. Whether the AI loses a whole action on a refused Stride is #3710's question in a different path (`applyAgentDecision`); this spec does not touch it.

## Tests (live-shaped)

`stepToward` stubbed to return each real string; actors with prepared `system.movement.speeds.land`:

- Each of the seven results produces its words in the report.
- A creature with count 4 and a foe 2 squares away: the report says "already adjacent" for the actions that refused (the live case in the ticket).
- No land Speed and no opponent each produce their own line.
- A player character gets only the existing card, no report.
- A second call in the same turn posts nothing (stamp guard).
- `spent` and `actionsRemaining` are unchanged from today in every case.

## Architecture impact

None beyond `scripts/forced-actions.mjs` and `lang/en.json`.

## Deployment impact

World reload.
