# Hypnosis: Track the Naga's Movement by Event

**Issue:** #1626 — Hypnosis compels only after the naga has moved; handle the compulsion trigger per the ability text. Follow-up from #1102 (owner-approved descope, PR #1615).

**Builds on:** #1102 (`docs/superpowers/specs/2026-10-09-sustained-save-effects-design.md`; `scripts/sustained-effects.mjs`: `compulsionOf`, `recordSustaining`, `compulsionRangeEnds`; `scripts/npc-sustained-abilities.mjs`: Hypnosis `compulsion`; `scripts/dungeon-combat.mjs`: `sustainSourceMoved`, `runSustainedTurnStart`), #87 (resnap and drift correction).

**Status:** Approved by the owner on 2026-12-04 (design reviewed in the foreground session; movement tracked by event).

## Summary

Hypnosis (Lunar Naga): "If the naga moves, affected creatures are compelled to remain within 30 feet of the naga and must spend each of its actions moving closer to the naga as expediently as possible on its next turn." Today "the naga moved" is a comparison of its current position with a `sourcePos` snapshot taken when the ability was used or last Sustained. That comparison misses real moves. It becomes an event: when the source's token actually moves, the record remembers it.

## Investigation findings

- `compulsionOf` binds a target only when `sustainSourceMoved(entry, source)` is true: the source token's `x`/`y` differs from `entry.sourcePos`.
- **Gap 1, move then Sustain.** A Sustain refreshes `sourcePos` to the naga's new square (`sourcePos: deps.sourcePos()`), so a move made before the Sustain is forgotten and no one is compelled.
- **Gap 2, move away and back.** If the naga steps off its square and returns before the targets act, the squares match and no move is seen.
- **Not a gap.** If the naga never moves, targets are only fascinated, which matches the text. The ticket's "pre-move" wording refers to this case; no change is needed for it.

## Goals, non-goals, anti-goals

- **Goals:** a real move is remembered whatever the naga does afterwards; targets are compelled exactly when the record says the naga moved.
- **Non-goals:** changes to fascination, the Sustain cap, the AI's compelled stride candidates, or the range-end and attack-end rules.
- **Anti-goals:** the module's own resnap writes counting as movement; a second `updateToken` listener if an existing token-move path can carry it.

## Approaches

- **A. Track the move by event (chosen).** A flag on the record set when the source token moves. Fixes both gaps.
- **B. Keep the snapshot and stop Sustain refreshing it.** Fixes gap 1 only. Rejected by the owner.

## Design

1. **State.** A compulsion record gains `sourceMoved: boolean`, false when Hypnosis is used. `sourcePos` and `sustainSourceMoved` are removed.
2. **Setting the mark.** A handler on the source token's position change, active GM client only. When the token has a live `sustaining` record whose `compulsion` is marked `onlyIfSourceMoved` and `sourceMoved` is not yet true, it writes `sourceMoved: true` through `recordSustaining`. It reuses the module's existing token-move hook path if the plan finds one, rather than adding a second listener. It ignores the module's own resnap and drift-correction writes (#87) so only real movement counts. Forced movement counts, because the naga did move. Later moves write nothing.
3. **Sustain.** It no longer touches `sourceMoved`, so a move followed by a Sustain stays remembered.
4. **Binding.** `compulsionOf` binds a target at its turn start when `entry.sourceMoved` is true, replacing the `sourceMoved` callback parameter. Once bound it stays bound while the effect lasts, as today.
5. **Ending.** Unchanged: range-end (#1102) and attacks end it per creature; the record is cleared at combat end.

## Specifier's calls (marked for owner review)

- The mark persists for the life of the effect rather than needing a fresh move each round; this matches today's behavior once bound.
- Forced movement counts as the naga moving.

## Testing

- A move marks the record once; a turn with no move leaves targets only fascinated.
- Move then Sustain keeps the mark and compels.
- Move away and back still marks the record.
- A resnap or drift-correction write does not mark it.
- A token move for a source with no compulsion record writes nothing.
- `compulsionOf` binds exactly when `sourceMoved` is true.
- Existing #1102 tests pass, with the snapshot-based ones updated.

## Architecture impact

None expected. If a new import edge appears, run the `update-architecture-docs` skill in the same PR.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

Which existing token-move hook carries the handler; how resnap writes are recognized; wording of any GM-facing note.
