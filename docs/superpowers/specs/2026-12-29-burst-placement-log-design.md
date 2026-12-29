# Area placement log: explain burst placement per combatant (#4242)

Refs #4242, #2530, #4190, #2143. Stays open as the tracker. Owner-approved design (2026-12-29). Companion to the #4190 spec (`2026-12-29-troop-area-geometry-note-design.md`), which covers `creaturesInEmanation` and `creaturesInShapeAt`; this covers the separate placement path.

## Problem

Eclipse Burst (Karumzek Priest) lists a hero far from every troop segment and the log does not say why; area spells and NPC area abilities are placed by `computeAreaPlacements` (`scripts/combat-leaves.mjs` ~1567; callers `combat-agent-turn.mjs` 540/586/658 and the NPC ability placer in `combat-leaves-4.mjs` ~2568), which #4190's plan does not cover.

## What the path does today (read)

For each candidate centre it creates a hidden circular `MeasuredTemplate` with the burst radius and tests each opponent's and ally's token CENTRE with `shape.contains`; it returns only `{ id, name }` lists, with no distances. It reads `combatant.token`, so a troop is tested through its first segment's token only (unlike `creaturesInShapeAt`, which tests every segment edge to edge). The caller picks the centre; no log line says which centre was chosen, why, who was caught or at what distance.

## Not verified

The Archives of Nethys fetch timed out twice, so there is no quote for how the rules decide a creature is in a burst (centre, any part or whole space). The troop text read from NPC Core for #2530 is: an area ability "affects all segments in range (make any checks or saves separately for each segment)".

## Design

1. **Honest log.** `computeAreaPlacements` additionally returns per placement `measure: { centre, radiusFeet, rows }`; a row is `{ id, name, side, inTemplate, centreFeet }` (the centre-in-template result and the distance from the burst centre to that token's centre, in feet). Rows: every affected token plus up to 12 nearest unaffected ones. `affected` and `affectedAllies` are unchanged, so callers keep working.
2. **Troops by segments.** Each troop segment token is tested on its own, and a troop is affected when any segment's centre is in the template, as `creaturesInShapeAt` does. A row names its segment (`segment 2 of 4`), which is now true. (The reporter's "never the word segment" applied while this path did not test segments.)
3. **Why a centre was chosen.** The log states the chosen centre (a grid cell), the radius, and the opponent and ally counts each of up to 3 candidate centres would have caught. The plan reads each chooser (`combat-agent-turn.mjs` ~540/586/658 and `combat-leaves-4.mjs` ~2568) and records which score it maximises.
4. **Where it shows.** The same GM-only note and AI action record as #4190, through its renderer in `scripts/area-geometry-note.mjs` (a second row kind, `centre`). One line per burst. Players never see it.
5. **Measurement rule, flagged.** Centre-in-template is what the module measures today and matches how Foundry highlights a template; #4190 calls "any part" a named reading for bursts, so the two disagree. The plan's first task retries the Areas of Effect text through the web-fetch agent and records the quote. If the rule says any part of the space, `computeAreaPlacements` has a rules deviation and the reporter files a separate bug; if it says centre, #4190's note wording is aligned. This spec changes which creatures are affected only through point 2.

## Tests

Rows show the right distances and `inTemplate` for a fixture template; the 12-row cap; a troop with three segment tokens, one inside, is affected and its row names that segment; a non-troop is unchanged; the chosen-centre line carries the candidate counts; `affected` and `affectedAllies` equal today's for non-troops. Fixtures use the live shape (Scene `MeasuredTemplate` shapes, token documents, `flags.pf2e.troop`). Live check: Eclipse Burst by the Karumzek Priest against a hero far from every segment (the #2530 case) in a scratch combat.

## Left out

Changing which creatures a burst affects beyond troop segments; reasons the AI chose a centre beyond the counts (#2143's offered-options log).

## Approaches considered

(a) Extra `measure` output from the placer, rendered by #4190's note module (chosen). (b) A separate re-measure in the logger (rejected: could disagree with the placer). (c) Switching the placer to edge-to-edge now (rejected: rule unverified).

## Architecture impact

None expected: the #4190 leaf plus fields in `combat-leaves.mjs`; the plan checks the import graph.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
