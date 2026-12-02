# NPC Proximity-Triggered Reactions

**Issue:** #1344 — the proximity-trigger slice of the other-triggered NPC reactions deferred from #961 (re-scoped to proximity only; the rest is split into #1402 and #1403).

**Builds on:** `scripts/npc-reaction-triggers.mjs` (`parseReactionTrigger`, which already returns `proximityApproach`, `proximityEndTurn` and `proximityStartTurn`), `scripts/npc-reactions.mjs` (`REACTION_TRIGGERS`, `REACTION_DEFS`, `moveTriggerIndex`, `decideReaction`), `scripts/dungeon-combat.mjs` (`resolveReactions`, `walkWithMoveReactions`, `collectStrikeReactionOptions`, `getReactionUsed`), `scripts/module.mjs` (`updateCombat` hook), `tests/fixtures/npc-other-reaction-audit.json`, `tests/npc-reaction-other-coverage.test.mjs`, and the #961 spec/plan (`docs/superpowers/specs/2026-10-09-ai-npc-other-triggered-reactions-design.md`, `docs/superpowers/plans/2026-10-09-ai-npc-other-triggered-reactions.md`).

**Status:** Draft for owner approval. The scope and split were decided in a foreground session with the owner on 2026-12-02. Items marked *(my call)* are the specifier's choices and were not discussed.

## Summary

#961's first slice (PR #1326, v0.104.0) made the attack-triggered counter-Strikes executable (15 items). The trigger parser already recognizes the three proximity triggers, but nothing fires them, so no proximity reaction is ever offered. This spec adds the three event sources (approach, end of turn, start of turn) on top of the existing `resolveReactions` dispatcher and offers the proximity items whose effect is the already-built counter-Strike shape.

## Goals

- A creature approaching within a reactor's range, ending its turn adjacent to a reactor, or starting its turn within a reactor's range and sight fires the matching reaction trigger.
- Proximity reactions whose effect is a Strike with a named limb against the triggering creature become executable: Biting Snakes (3 items) and Telekinetic Defense (1 item). The audit's offered count rises from 15 to 19.
- The three event sources exist, so the follow-up (#1402) adds only effect shapes, not event plumbing.

## Non-goals

- Gaze saves (Petrifying Glance, Draining Glance; 7 `proximityStartTurn` items): they need the save effect shape, in #1402.
- Slink (`proximityEndTurn`, effect is a Stride): movement effects belong with #1027 / #1403.
- Damage-seam triggers, grabs, skill-check triggers: #1402 and #1403.
- New effect shapes. Only the existing counter-Strike shape is offered.
- Player-controlled reactors (see #1386); the reactors here are AI-controlled, as for the rest of #961.

## Anti-goals

- A reaction firing for a creature already inside the range at the start of its move (approach means crossing from beyond range to within it).
- More than one reaction per reactor per round (the reaction-used economy stays authoritative).
- A reactor that cannot see the triggering creature reacting to a start-of-turn trigger that requires sight.
- An offered item whose effect text does not fit the counter-Strike shape.

## Resolved decisions (owner)

1. **Split by shape:** #1344 is proximity triggers only; #1402 is the damage-seam family (including the gaze saves); #1403 is grabs plus skill-check triggers.
2. **Proximity first**, as the smallest slice with the fewest dependencies.
3. **Offered items** are the Strike-shaped proximity items only; Slink and the gaze saves stay not offered.
4. **All three event sources are built here** *(confirmed in the design approved by the owner)*, even though no start-of-turn item is offered until #1402.

## Approaches

1. **Three emitters feeding the existing `resolveReactions` dispatcher (chosen).** Each trigger kind gets one event source; options are collected with the same gates (agent-controlled, sees the creature, reaction unused, range) and resolved through the unchanged dispatcher, economy, and decision logic.
2. **Poll all proximity reactors on every token move and turn change.** Rejected: re-evaluates every reactor constantly and does not distinguish "crossed into range" from "already in range".
3. **Build only the approach and end-of-turn sources now.** Rejected: leaves #1402 to add event plumbing as well as save shapes; the start-of-turn source is small and testable from fixtures.

## Design

### Event sources

All three collect options with a new collector in `dungeon-combat.mjs` (beside `collectStrikeReactionOptions`) that, for a triggering creature and event, returns `[{ reactor, def, ctx }]` for every agent-controlled reactor that has a parsed proximity trigger of the matching kind, passes the shared gates, and satisfies the kind's geometry. They are then resolved by `resolveReactions(combat, { trigger, mover|subject, options }, execute)`.

- **Approach (`proximityApproach`)**: when a creature moves, evaluate the path with the same `moveTriggerIndex`-style crossing test #931 uses: the first square along the path that is within `rangeFeet` of the reactor, firing only if the starting square was beyond `rangeFeet`. Hooked into the move-path seam `walkWithMoveReactions`, so it fires at the square it triggers on, in path order, and a reaction that disrupts the move (none of the offered items do) is handled by the existing disruption logic.
- **End of turn (`proximityEndTurn`)**: in the `updateCombat` handler in `module.mjs`, when `turn` or `round` changes, the combatant whose turn just ended is the triggering creature; reactors adjacent to it (within one square, including diagonals and the grid's reach convention used elsewhere) are collected. The "ends its movement adjacent" phrasing the parser maps to the same kind is fired from the existing end-of-Stride seam (`strideEnd`) *(my call: the parser lumps "ends its turn" and "ends its movement" into one kind, so both seams emit it; the builder confirms no double-fire when a turn's last action is a Stride, firing once per turn-end/stride-end event per reactor and reactor-round via the economy)*.
- **Start of turn (`proximityStartTurn`)**: in the same `updateCombat` handler, the combatant whose turn just began is the triggering creature; reactors within `rangeFeet` that can see it (the parser's `senses` param; sight via the existing line-of-sight helper) are collected.
- The `updateCombat` handler runs on the active GM client only (the existing guard), so each event fires once.

### Offering items (`npc-reaction-triggers.mjs` / registry derivation)

- Per #961's design, offered reactions are derived per actor from its reaction items: trigger parsed to a proximity kind, effect accepted only if it fits the counter-Strike shape (`parseReactionEffect` as already built for attack counters). Slink (effect is a Stride) and the Glance saves (save effect) do not fit and stay not offered.
- No new effect shape and no registry rows are hand-enumerated.

### Unchanged

- The reaction-used economy, initiative ordering, the hybrid decision (`decideReaction`), AI-controlled-reactor gating, the GM-confirm versus automatic rule from #931, and announcements.

## Edge cases

- A creature already within range at the start of its move does not fire approach; leaving and re-entering in one move fires once, at the first crossing.
- A reactor reduced to 0 HP, defeated, or without a token is skipped by the dispatcher's existing checks.
- A reactor that already used its reaction this round is skipped (economy).
- The triggering creature is itself defeated by an earlier reactor in the same event: the dispatcher's mover-still-in-the-fight check ends the event.
- Two reactors adjacent to the same creature at turn end: both resolve, in initiative order, one reaction each.
- Start-of-turn with no line of sight: not collected.

## Testing

- `tests/npc-reaction-other-coverage.test.mjs` and the audit fixture `tests/fixtures/npc-other-reaction-audit.json` are regenerated: `offered` goes from 15 to 19; the four newly offered items are Biting Snakes (3) and Telekinetic Defense (1); Slink and the seven Glance items stay not offered.
- Unit tests (pure-function style): the approach crossing (starts beyond range and ends within fires; starts within does not; leaves and re-enters fires once); turn-end adjacency (adjacent fires, two squares away does not, diagonal counts); turn-start range and sight (in range and seen fires; in range but unseen does not; out of range does not); the economy blocks a second reaction in the same round; two reactors both resolve in initiative order; no double-fire when a turn ends with a Stride.
- The proximity trigger parsing tests already exist and stay green.

Live check (verification ticket after merge): an AI creature ends its turn adjacent to a medusa and Biting Snakes fires once; a creature approaches within 10 feet of a poltergeist and Telekinetic Defense fires once; a creature that starts the move already in range does not trigger it; a second trigger in the same round is blocked by the economy.

## Architecture impact

None expected: the change extends `dungeon-combat.mjs`, `module.mjs` and `npc-reaction-triggers.mjs` within existing import relationships. If the builder adds a new `scripts/` module or rewires imports, it updates `docs/architecture.md` in the same PR via `update-architecture-docs`.

## Deployment impact

None. Client-side module code only; no container or host needs a rebuild or restart. A world reload picks up the new module version. `module.json` needs a version bump on merge (per CLAUDE.md).
