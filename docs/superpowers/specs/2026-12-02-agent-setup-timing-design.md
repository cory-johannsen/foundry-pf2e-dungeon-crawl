# Measure AI Turn Setup Time (`getPendingAgentTurn`)

**Issue:** #1207 — measure first-turn `getPendingAgentTurn` setup time for a monster on a cold combat.

**Builds on:** `scripts/dungeon-combat.mjs` (`getPendingAgentTurn`, `runAgentDecisionLoop`, `applyAgentDecision`), #1009 / `docs/superpowers/specs/2026-10-09-ai-actor-candidate-stage-details-design.md` (the per-turn `candidateStage` block copied onto the turn's first record), #952 (`decisionInfo.meta`). Related: #1204 (20 s cap on the candidates call), #1205 (fallback timer budget per phase), #1206 (service-side request log).

**Status:** Approved. Scope decided in a foreground session with the owner on 2026-12-02 (see "Resolved decisions").

## Summary

On 2026-10-10 an AI actor's first turn of a combat fell back to the heuristic. The hypothesis is that `getPendingAgentTurn` spent 10 s or more building its vocabularies (compendium lookups, cold caches) before the candidates call began. Nothing measures that today. This spec adds **per-builder timing** inside `getPendingAgentTurn`, **records it on real turns**, and adds an **on-demand benchmark** (`module.api.measureAgentSetup`) so the cost can be read right after the change merges. It deliberately **optimizes nothing**: the data decides what to cache or lazy-load, in a follow-up ticket.

## Investigation findings

Confirmed against the repo.

- **One large function.** `getPendingAgentTurn(combat)` starts at about `dungeon-combat.mjs:10003` and runs to about `:10867`. It builds the opponent and ally lists, the maneuver vocabulary, the feat vocabulary (self-effect, composite, targeted self-effect, targeted action), the NPC vocabularies (ability, move, strike, self, prose, summon) and several `computeAreaPlacements` passes.
- **Nine awaited calls:** `computeSelfEffectVocabularyEntries`, `computeTargetedSelfEffectVocabularyEntries`, `computeNpcAbilityVocabulary`, `computeNpcSelfEntries`, `computeNpcProseEntries`, `computeNpcSummonEntries` and three `computeAreaPlacements` calls.
- **Lookups are scattered.** About 21 `fromUuid`, pack-index or `getDocument` calls appear in `dungeon-combat.mjs`, so a cold compendium cache is plausible, but nothing shows which builder pays for it.
- **No timing exists.** The only `performance.now` calls in the file wrap the candidates and decision calls in `runAgentDecisionLoop`.
- **It runs more than once per turn.** It runs at turn start and again after every applied action, so cold and warm costs both matter.
- **The cost is unknown**, so a cache or lazy-load cannot be specified for a particular builder yet.

## Resolved decisions

1. **Deliverable (owner):** measurement plus an on-demand benchmark. No caching or lazy-loading in this ticket.
2. **Cold versus warm (proposed, approved):** Foundry's own compendium caches cannot be cleared cleanly, so a truly cold number comes from reloading the world and running the benchmark on the first NPC turn. If the module owns lookup caches, the plan adds a reset hook and an optional `{ resetCaches: true }`.
3. **Always-on recording (proposed, approved):** the cost is about a dozen `performance.now` pairs per call, so timing is recorded on real turns, not only under the benchmark.
4. **Acceptance (proposed, approved):** the ticket moves to `verification` after merge; the live measurement is the acceptance step, and a separate optimization ticket follows from its numbers.

## Approaches considered

- **Measurement only, then a follow-up.** Smallest, but the numbers wait for a live fallback to happen.
- **Measurement and a fix in one spec.** Rejected: the fix would be guesswork without data.
- **Measurement plus an on-demand benchmark (chosen).** Includes the first, and gives the numbers immediately after merge on any combat the GM sets up.

## Design

### Timer helper (`scripts/setup-timing.mjs`, pure)

```js
createSetupTimer(now = performance.now)  → { time(name, fn), report() }
```

- `time(name, fn)` runs `fn` (sync or async), records `{ name, ms }`, and returns or rethrows exactly what `fn` did. It never adds failure modes of its own.
- `report()` returns `{ totalMs, entries: [{ name, ms }] }` with entries sorted slowest first and times rounded to whole milliseconds.
- A no-op timer (the default) runs `fn` and records nothing.

### Instrumentation (`getPendingAgentTurn`)

- Signature: `getPendingAgentTurn(combat, { timer } = {})`.
- Each builder is wrapped: the maneuver vocabulary, each feat vocabulary part, each NPC vocabulary part and each `computeAreaPlacements` pass. Returned values are unchanged, so behavior is identical with and without a timer.
- A `total` entry covers the whole function.

### Recording on real turns

- `runAgentDecisionLoop` passes a timer on the turn's first `getPending` call only.
- The report is stored on the first record of the turn as `decisionInfo.meta.setup` (`totalMs` plus the top entries), the same way #1009 carries `candidateStage`.
- When setup exceeds 2 s, a one-line console summary names the total and the three slowest builders, for example `pf2e-dungeon-crawl: agent setup 11234 ms (npcAbility 7810, selfEffect 2290, areaPlacements 604)`.
- Whether the GM details renderer shows `setup` is left to the plan.

### On-demand benchmark (`module.api.measureAgentSetup`)

- `measureAgentSetup(combat, { runs = 3, resetCaches = false })`, GM only.
- It calls `getPendingAgentTurn` for the **current combatant** `runs` times, each with its own timer, prints one `console.table` per run, and returns the same data. Run 1 is labelled "first", the rest "warm".
- It measures whoever's turn it is, so the GM advances to an NPC turn first. It never applies a decision and never changes turn state.
- For a truly cold number: reload the world, start the combat, and run it on the first NPC turn. This is documented in the README or developer notes.
- `resetCaches` is wired only if the plan finds module-owned lookup caches to reset.

## Error handling

- A timer that throws internally is swallowed; the wrapped call still returns its normal result.
- With no timer, or an unconfigured service, behavior is unchanged.
- `measureAgentSetup` with no current NPC combatant returns an explanatory message and no data; for a non-GM it does nothing.

## Testing

- **Timer (pure):** sync and async timing; sort order; rounding; `fn` errors propagate unchanged; the no-op default records nothing.
- **Behavior:** `getPendingAgentTurn` returns the same result with and without a timer.
- **Recording:** the report lands on the turn's first record only, and later `getPending` calls add none.
- **Benchmark:** `measureAgentSetup` makes no state changes, labels run 1 "first", and refuses non-GM use.
- **Live verification (acceptance):** run the benchmark on a cold combat and on a warm one, post both tables on the ticket, and name the dominant builder.

## Architecture impact

Adds `scripts/setup-timing.mjs`, imported by `scripts/dungeon-combat.mjs`. The plan runs the `update-architecture-docs` skill in the same PR.

## Deployment impact

None. Foundry module code only (`scripts/`); no agent-service container, image or host changes. Installed copies pick it up through the `module.json` version bump.

## Out of scope

- Any caching, lazy-loading or other optimization (filed from the measured result).
- Clearing Foundry's own compendium caches.
- Timing outside `getPendingAgentTurn` (the candidates and decision calls are already timed; the service side is #1206).
- A setup-phase cap or budget (#1205).

## Left to the plan

The exact builder names and the wrapping points; whether module-owned lookup caches exist and need a reset hook; the details-renderer treatment of `setup`; where the benchmark's usage is documented.
