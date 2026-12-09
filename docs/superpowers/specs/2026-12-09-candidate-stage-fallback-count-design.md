# Candidate-Stage Fallback Count in the AI Action Log Header (#1233)

**Issue:** #1233 — show a running count of candidate-stage fallbacks in the AI Action Log header. Deferred from #1148.

**Builds on:** `docs/superpowers/specs/2026-10-10-candidate-stage-failure-details-design.md` (#1148), #1009's `candidateStage` record, #1234's failure-run whisper, `scripts/ui/ai-action-log-core.mjs` (`buildAiLogContext`, `buildAiLogView`), `templates/ai-action-log.hbs`.

**Status:** Approved by the owner on 2026-12-09 (design reviewed in the foreground session). Owner chose: "N of M turns", shown only when N is at least 1.

## Summary

A GM-only header line, "Candidate stage fell back on N of M turns", in the AI Action Log window and sidebar tab, shown only when at least one turn fell back.

## Intent and why

#1234 whispers the GM after a run of consecutive failures. The GM also needs the running total for the combat, to judge how often the reasoning stage is failing, without opening every turn.

## Goals, non-goals, anti-goals

- **Goals:** a clear count with its total; hidden when healthy; GM-only.
- **Non-goals:** a per-round breakdown; a link to the failing turns; changes to #1234's whisper or threshold.
- **Anti-goals:** a permanent "0 of 40" line cluttering a healthy log; showing GM-only data to players.

## Approaches

1. **"N of M", only when N is at least 1 (chosen).** The total makes the number readable; a healthy combat shows nothing.
2. Always show it, including "0 of 40". Adds permanent clutter. Rejected.
3. The bare "fell back N times". Hard to judge without the total. Rejected.

## Design

1. **Counter.** Pure `countCandidateStageFallbacks(records)` returns `{ fallbacks, turns }`. `turns` counts records carrying a `candidateStage` block with a recorded status (only a turn's first record carries it, so each turn counts once); `fallbacks` counts those with `fallback === true`. Records with no classification (before #1148) are ignored.
2. **View context.** `buildAiLogView` adds `candidateStageSummary`, computed over the whole combat log, so round and combatant filters do not change it. It is set only for the GM and only when `fallbacks >= 1`; otherwise null.
3. **Header line.** `ai-action-log.hbs` renders one notice line above the filters from a localized string with `{n}` and `{m}`. The window and the sidebar tab both show it, since they share `buildAiLogContext`.
4. **History view.** The same counter runs over a stored run's records. A run with no structured data shows nothing, like the other notices.
5. **Live updates.** The line re-renders with the log; no new hooks.
6. **Privacy.** Never in the player context, because `candidateStage` is GM-only.

## Error handling and edge cases

- No records, or none classified: no line.
- `ok-empty` counts as a turn and not as a fallback.
- Malformed records are skipped.

## Testing

The counter (no records, mixed ok and fallback, `ok-empty`, unclassified records, first record per turn only); the view context (hidden at 0, shown at 1 or more, hidden for players, unaffected by filters); a render check of the localized line.

## Architecture impact

None.

## Deployment impact

None.

## Left to the builder

The exact wording and CSS of the notice, and where the pure counter lives.
