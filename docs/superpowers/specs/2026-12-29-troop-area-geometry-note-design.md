# Troop area geometry: say which segment and distance was used per target (#4190)

Refs #4190, #2530, #2143. Stays open as the tracker. Owner-approved design (2026-12-29).

## Problem

#2530 made areas measure from every troop segment, but the output only says `segment i of n:` on a caught segment's result line (`segmentLabel`, `scripts/troop-segments.mjs`). It never states the distance measured, which source segment measured (when the caster is a troop), or which rule applied (far edge for a segment against an emanation, any part for a burst). The AI log has no geometry line. A verifier cannot tell why a hero far from every segment was listed (Eclipse Burst, Karumzek Priest). The phrase "burst placement not explained" is the verifier's wording; it is not in the code.

## Design

1. **Measurement record.** `creaturesInEmanation` and `creaturesInShapeAt` (`scripts/combat-leaves-2.mjs`) attach a `measure` to each caught view: `{ fromLabel, toLabel, feet, reachFeet, rule, los }`. `fromLabel` is the user's measuring segment ("segment 2 of 4 of <name>") or the burst centre as a cell; `toLabel` is the target segment; `feet` is the edge-to-edge distance; `reachFeet` the area's reach; `rule` is `fully-within` (segment against an emanation) or `any-part` (a burst, the named reading of the #2530 spec); `los` the line result. The returned views and their order do not change, so no caller changes.
2. **Not-caught targets.** A pure function `describeAreaGeometry(combat, area, caught)` in a new leaf `scripts/area-geometry-note.mjs` lists every combatant a troop touches: any target when the user is a troop, any troop target. Each row gives the nearest measuring pair, its distance and the verdict (`caught`, `out of range by N ft`, `blocked line`, `half inside, segment rule`). Capped at 12 rows.
3. **Where it shows.** A GM-only line is appended to the area result's existing GM note, e.g. `Eclipse Burst: centre B7, 20 ft burst. Hero: nearest segment 3 of 5 at 15 ft (any part in the area): caught.` The same text goes into the agent action record (the AI log, GM-only), so a verifier reads it from the log with no extra hook. Players never see it (my call, flagged). Read-only: no write, no setting, no agent-service call, no combat change.
4. **Non-troop unchanged.** With no troop on either side there is no extra line and results are identical.
5. **Burst placement.** The note states the burst's centre, radius and who placed it (AI choice or the caster's token). It does not explain why the AI chose that centre, which is the AI's decision (logged by #2143's offered-options log). Flagged: if "placement not explained" meant the choice itself, the reporter files a separate ticket.
6. **Verification.** Eclipse Burst cast in a scratch combat against a troop (the #4177 setup and the existing scratch-combat route; the plan names the exact steps). The AI log line must name the segment and distance for each target.

## Tests

An emanation from a troop user names the measuring segment; a troop target names its segment; the far-edge and any-part rules are each reported; a blocked line and an out-of-range target are reported as not caught; no note for non-troops; the 12-row cap. Fixtures use the live segment shape (`combatant.tokens`, `actor.otherSegments`, `flags.pf2e.troop.id`) as well as plain tokens. The `scripts` scan guards run.

## Approaches considered

(a) Measurement attached at the two area seams plus a pure note builder (chosen: one source of truth, no new hook, non-troop path untouched). (b) A separate re-measuring explainer (rejected: it could drift from the real measurement). (c) A new `module.api` explain call (rejected: the AI log already is the verifier's read path).

## Architecture impact

One new leaf, `area-geometry-note.mjs`, imported by `combat-leaves-2.mjs`; the plan runs `update-architecture-docs`.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
