# Troop segment geometry (#2530)

Refs #2530, #1574. Depends on #2231 (troop HP and immunity, merged), #2229 and #2230 (closed).

## Intent

A troop is several tokens (segments) sharing one actor's HP. The Troop Defenses text says flanking, cover and the like are measured "using the center of any segment", and that an area ability affects "all segments in range (make any checks or saves separately for each segment)". The module reads `combatant.token` (the first segment) almost everywhere, so a troop's geometry is that of one segment. This spec makes areas and cover read every segment.

## Goals

- Areas from a troop reach from every segment (Mandible Frenzy's 5-foot emanation, #2230).
- Areas against a troop hit each segment inside separately, each with its own save and damage result.
- Flanking and cover are measured from any segment's centre.
- A non-troop combatant behaves exactly as before.

## Non-goals

- Troop Movement grouping, targeting a whole segment, and a non-damaging effect removing a segment: GM calls.
- The module placing or moving segment tokens (the system does it).
- Reading every one of the ~270 `combatant.token` sites: only the seams below change.

## Design

1. **Helper.** `troopTokens(combatant)` in `scripts/troop-segments.mjs` returns `combatant.tokens` where the system provides it (first token plus tokens sharing `flags.pf2e.troop.id`), else `[combatant.token]`. Non-troops return their one token. Each segment's actor is read from its own token.
2. **Area from a troop.** `creaturesInEmanation` measures from every segment token of the user; a creature counts if within range of any segment with a clear line from that segment. Each creature appears once.
3. **Area against a troop.** `creaturesInEmanation` and `creaturesInShapeAt` return a troop target once per segment token inside the area. Each segment rolls its save through its own actor; damage is applied once per caught segment against the troop's single HP pool (synced across segment actors by the system). Non-damaging effects follow #2231's immunity rule. **Owner-review point:** once-per-segment damage application.
4. **Flanking and cover.** `coverInputFor` for an attack against a troop uses the segment giving the best cover for the attacker's line; for an attack by a troop it uses the segment with the least cover. Flanking with a troop uses any segment's position. **Owner-review point:** best/worst segment choice.
5. **Troop Movement and segment removal.** Left to the GM; the card carries a note when a troop moves or loses a segment.
6. **Everything else** keeps reading `combatant.token`.
7. **Display.** An area card against a troop lists each caught segment with its own save.

## Approaches considered

- Replace every `combatant.token` read with a segment list: rejected, ~270 sites, high regression risk.
- Treat the troop as one token with a larger footprint: rejected, contradicts the rule text and the system's one-token-per-segment model.
- Chosen: helper plus the three geometry seams.

## Testing

Fixtures carry the live segment shape (`flags.pf2e.troop.id`, `combatant.tokens`, `actor.otherSegments`) and plain tokens. Cases: `troopTokens` returns all segments for a troop, one for others; an emanation from a troop catches an enemy near the last segment, each creature once; an area catching three segments rolls three saves and applies three damage results; cover for an attack against a troop uses the best segment, by a troop the least cover; non-troop results unchanged.

## Architecture impact

None expected.

## Deployment impact

World reload after the update (module code under `scripts/`).
