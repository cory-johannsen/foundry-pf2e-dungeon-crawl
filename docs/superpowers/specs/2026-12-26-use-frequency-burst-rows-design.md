# Three basic-burst rows that waited on use frequency: Grem-a-pult, Firecracker Salvo, Storm of Paper (#3797)

Refs #3797, #3649, #3650, #3653, #2833. Date 2026-12-26.

## What exists today

Specced capability the rows use: failure and critical-failure riders with a duration, and `selfHpLoss` as a validated rider field (#3649); a row-level `frequency` for an item that has none, with per-round and per-day gates (#3653); `size: [{ feet, whenSegmentsAtMost }]` for a shrink at 2 segments (#3650). `scripts/npc-basic-burst-execute.mjs` calls `core.applyHpLoss(combat, combatant, amount)` for `selfHpLoss`, but nothing wires it: the executor falls back to a GM note.

## HP loss: what the rules say and what the module does

Archives of Nethys (Player Core "Hit Points", ID 2320): "When you take damage, you reduce your current Hit Points by a number equal to the damage dealt", and "when you take damage, reduce your temporary Hit Points first". The book has no sentence on "Hit Point loss" and none on resistances against it. Grem-a-pult's wording is "loses 1d4 Hit Points", not "takes damage", so the loss follows the text's wording: it reduces current HP only, and temporary HP and resistances play no part. This is my reading where the book is silent, recorded as my call. The module already treats HP loss this way: the corpselight wisp's "loses 1 Hit Point" (`scripts/corpselight-hooks.mjs`) is a direct write that `tests/damage-taken-direct-writes.test.mjs` classifies `hp-loss` ("RAW: not damage").

## Design (owner approved 2026-12-26)

1. **`applyHpLoss` follows that precedent, not `applyDamage` with `final: true`.** A new leaf `scripts/hp-loss.mjs` exports `applyHpLoss(actor, amount, { applyDefeat })`: it writes `system.attributes.hp.value` to `max(0, hp - amount)` and calls the injected defeat when that reaches 0. It rolls nothing and posts no damage card. Its write is one new `hp-loss` row in the direct-writes guard's table.
2. **Answers to the dispatcher's two checks (worker-2's read of pf2e's `applyDamage`).** The libWrapper wrapper on `applyDamage` (#1052) does not arise, because the call never goes through `applyDamage`; that route would also still count as damage (damage-taken hooks and the #2833 record, an applied-damage card, damage reactions), which "loses" does not describe. The guard is met by classifying the one new write. The `applyDamage` `final: true` route stays the fallback only if Task 1 shows a direct write is impossible for a swarm's actor; it would then record as damage, a deviation to flag to the owner.
3. **`core.applyHpLoss(combat, combatant, amount)`** is wired in the combat core's existing injected core by one line, calling the leaf with the core's defeat function.
4. **The three rows,** each hash-pinned to its item text (the plan reads each item):
   - **Grem-a-pult** (Gremlin Swarm, 2 actions): 5-ft burst within 30 ft, 3d6 bludgeoning, Reflex DC 21 basic; a critical failure gives Clumsy 1 for 1 round; then `selfHpLoss` of `1d4`. The frequency is once per round, from the row, because the item's own frequency is null.
   - **Firecracker Salvo** (Bill-Band, 2 actions): 10-ft burst within 60 ft, 1d12 sonic, Reflex DC 19 basic; a failure or critical failure gives Dazzled for 1 round; 5-ft burst at 2 or fewer segments. Once per round, structured on the item.
   - **Storm of Paper** (Willowshore Waldgeist, 2 actions): 20-ft burst within 90 ft, 8d6 slashing, Reflex DC 24 basic; a critical failure gives Slowed 1 for 1 round. Once per day, structured on the item (the counter is restored by rest).
5. **Plan Task 1 (worker-2's live read):** what happens when `hp.value` is written on an unlinked swarm or troop actor, and what the defeat call needs; it also checks each row's `reviewed` hash against the live item and states the durations in the riders vocabulary.
6. **Left out:** other creatures' HP-loss text (each needs its own `selfHpLoss` row) and any temporary-HP interaction beyond the plain reading above.

## Tests (live-shaped)

The real Gremlin Swarm, Bill-Band and Willowshore Waldgeist items on unlinked actors.

- Grem-a-pult: current HP drops by the 1d4, temporary HP and resistances are untouched, a loss past 0 stops at 0 and calls the defeat once, and no damage card posts.
- A second use in the same round is not offered; it is offered again next round.
- Firecracker Salvo: a 5-ft burst at 2 segments and 10-ft at 3; Dazzled on failure and critical failure.
- Storm of Paper: not offered a second time the same day; offered again after a rest.
- Changed pack text disables the row.
- The direct-writes guard passes with the new classified row.

## Architecture impact

New leaf `scripts/hp-loss.mjs` and a one-line core wiring. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
