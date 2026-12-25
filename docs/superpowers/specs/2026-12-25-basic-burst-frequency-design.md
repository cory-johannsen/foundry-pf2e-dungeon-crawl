# Basic-save bursts with a use frequency (#3653)

Refs #3653, #3481, #3647, #3649, #3650, #3651, #3726, #2289. Date 2026-12-25.

## The frequencies the burst abilities carry (pf2e 8.7.2)

| Ability | Carrier | `system.frequency` | Text |
|---|---|---|---|
| Arrow Volley | Merztorlegon | `{ max: 1, per: "round" }` | once per round |
| Hail of Thorns | Fangwood Sentinel Corps | `{ max: 1, per: "round" }` | once per round |
| Fire Shortbows!, Firecracker Salvo | Watchmage Squadron, Bill-Band | round | once per round |
| Grem-a-pult | Gremlin Swarm | none on the item | "Frequency once per round" in the description only |
| Storm of Paper, Apocalyptic Roar | Willowshore Waldgeist, Executor Archdragon | `per: "day"` | once per day |
| Pistol Salvo | Black Powder Crew | `per: "PT10M"` | once per 10 minutes |

## What the module already has

- Once per round is the one-round recharge: the `abilityRecharge` store and `usesFlagRecharge` (the gated self family); the use counter is never touched.
- A use counter is gated by `isFrequencyAvailable` and spent by `frequencySpendUpdate` (`scripts/frequency-refill.mjs`, #2289). Only `PT1H` refills from the world clock today; the day counter is restored by rest as in pf2e.
- The burst family reads no frequency at all (`scripts/npc-basic-burst-execute.mjs` sets `frequencyLabel: null`).

## Design (owner approved 2026-12-25)

1. **The offer is gated on the frequency and the executor spends it.** Per round: not offered after a use in the same round, offered again the next round (the `abilityRecharge` store). Per day: gated by `isFrequencyAvailable`, spent by `frequencySpendUpdate`, restored by rest as in pf2e. Per 10 minutes: the same spend, with a refill stamp (item 3). Execution re-reads the frequency, so a stale offer costs nothing. The gate is a small module, `scripts/burst-frequency.mjs`, wrapping the existing helpers with no new rules of its own.
2. **A row `frequency` for an item that has none.** Grem-a-pult's item carries no `system.frequency`, only the sentence in its description. A row may carry `frequency: { max, per }`, used only when the item has none; a test asserts that every other shipped row's `frequency` matches its item's own. The text is hash-pinned, so a changed description disables the row.
3. **A larger refill table.** `perSeconds` in `frequency-refill.mjs` gains `PT10M` (600 s) and `PT1M` (60 s), the ISO durations the module already labels. Weeks and months are not combat time and stay unrefilled. The hourly behaviour is unchanged.
4. **Rows now (2 texts):** Arrow Volley (Merztorlegon) and Hail of Thorns (Fangwood Sentinel Corps), the ticket's own list.
5. **What this unblocks (planner sequencing):** Firecracker Salvo, Grem-a-pult and Storm of Paper (#3649); Apocalyptic Roar (#3651); Fire Shortbows! (#3650 and #3651). Pistol Salvo also needs #3726. Each row is added when its remaining dependency lands.

## Tests (live-shaped)

An unlinked Merztorlegon, Gremlin Swarm and Executor Archdragon from the real pack items:

- Per round: a second use in the same round is not offered; it is offered in the next round.
- Per day: after one use the counter is 0 and the ability is not offered.
- A `PT10M` use stamps a refill 600 s ahead; it is available again once the world clock passes it.
- Grem-a-pult takes the row's frequency; a changed pack text disables the row.

## Architecture impact

New `scripts/burst-frequency.mjs` importing `scripts/frequency-refill.mjs`, `scripts/npc-gated-self.mjs` and the `abilityRecharge` helpers, plus a small table change in `frequency-refill.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
