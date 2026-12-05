# NPC Save Abilities: Trigger Rune That Holds One Creature (Entangling Rune)

**Issue:** #1611 — Entangling Rune (Rune Dragon, Adult and Ancient, each with a Spellcaster variant): a placed rune that fires a Reflex save when a creature enters or ends its turn in it, and holds one creature at a time. Capability follow-up from #1352 (batch of #988); umbrella #1613.

**Builds on:** #984 (`scripts/prose-zones.mjs`: `createZone`, `findZones`, zone lifetime and sweep), #973 (`scripts/terrain-region-behavior.mjs`: the terrain Region behavior type), #1104 (`docs/superpowers/specs/2026-10-10-area-forced-movement-design.md`; `scripts/area-move.mjs`: `executeSolidifyMist`, `executeEscapeMist`, Immobilized with Escape), #935 golden audit (`tests/fixtures/npc-save-ability-audit.json`), `scripts/npc-ability-overrides.mjs` (`verifiedText`).

**Status:** Approved by the owner on 2026-12-04 (design reviewed in the foreground session; native Region events chosen for the trigger).

## Summary

Entangling Rune (one action): "The rune dragon creates a large trapping rune in a 10-foot burst within 60 feet. A creature other than the dragon that enters a trapped area or ends their turn in the trapped area activates the rune, causing it to entangle them. That creature must succeed at a Reflex save [DC 34 or 41] or become Immobilized for 1 minute or until it Escapes. The rune can trap only a single creature at a time. The rune vanishes either when a creature succeeds against the rune, when a creature successfully Escapes the rune, or after 1 minute. A creature adjacent to the rune can use an Interact action to remove the rune." The four audit rows are `reportOnly` (`unparsedInline`).

## Investigation findings

- #984's `createZone` already makes Foundry Regions with a game-clock lifetime and a sweep; #1104 applies Immobilized with an Escape (the save DC stands in for the missing Escape DC).
- The gap is a zone that fires a save when a creature enters or ends its turn in it and tracks the one creature it holds. #973's behavior type has no event handlers.

## Goals, non-goals, anti-goals

- **Goals:** automate the rune from placement to every vanish condition; hold exactly one creature at a time.
- **Non-goals:** a general trap-authoring system; making players spend an action automatically for Interact removal.
- **Anti-goals:** a second detection path for movement beside Foundry's own events; the rune disappearing because its source dies.

## Approaches

- **A. Foundry's native Region events (chosen).** A second behavior type listens to `tokenEnter` and `tokenTurnEnd`; these fire for any movement source, including forced movement and teleports.
- **B. The module's own token-move and turn-end hooks.** Duplicates detection and needs forced-movement and teleport handling by hand. Rejected by the owner.

## Design

1. **Overrides.** The four Rune Dragon rows get an override entry with `verifiedText`, replacing `reportOnly`. One action, within 60 feet, Reflex DC 34 or 41 from each dragon's text.
2. **The rune.** A Region zone from `createZone`: a 10-foot burst (circle, radius 10 feet) at a point within 60 feet, lasting 1 minute on the game clock. A new behavior type `pf2e-dungeon-crawl.trigger` sits beside #973's terrain behavior and listens to `tokenEnter` and `tokenTurnEnd`. Only the active GM client reacts.
3. **Rune state.** The zone flag holds `{ state: "armed" | "holding", holdingTokenId, dc, sourceTokenId }`.
4. **Triggering.** An event for any creature other than the dragon while the rune is armed rolls that creature's Reflex save at the DC. Success or critical success: the rune vanishes. Failure or critical failure: the creature is Immobilized for 1 minute or until it Escapes, and the rune becomes `holding` with that creature recorded. Further triggers are ignored while it holds ("a single creature at a time").
5. **Creatures already inside.** A creature already in the area when the rune is created is not triggered until it ends a turn there ("enters or ends their turn").
6. **Escape.** Reuses #1104's Escape for Immobilized, with the save DC as the Escape DC (the text gives none). A successful Escape removes the condition and the rune.
7. **Expiry.** After 1 minute the zone's sweep removes the rune; the Immobilized lasts 1 minute from application and ends with it.
8. **Interact removal.** The rune's chat card carries a "Remove rune (Interact)" button. It checks that the clicking creature is adjacent to the rune, then removes the zone and any holding Immobilized. The user spends the action by hand; the card says so.
9. **AI.** The ability is offered as a placed-area candidate aimed at a point likely to catch enemies. The dragon never triggers its own rune.

## Specifier's calls (marked for owner review)

- The rune persists if the dragon dies or is deleted, because the text ties its lifetime only to the three vanish conditions. #984's zone code removes zones on source defeat, so the builder adds an option to skip that.
- A critical failure is treated as a failure.
- The Escape DC is the save DC.

## Testing

- The four rows resolve to the override with their own DCs; the #935 audit fixture changes only for these rows (regenerated).
- An armed rune triggers on entering and on ending a turn.
- A creature already inside at creation does not trigger until it ends a turn.
- The dragon never triggers it.
- Success removes the rune; failure holds the creature and a second creature is ignored.
- Escape removes both the condition and the rune; 1-minute expiry removes both.
- The Remove button works only when adjacent.
- The rune survives the dragon's defeat.
- Existing #984 zone and #1104 Solidify Mist tests pass.

## Architecture impact

A new behavior file imported where #973's terrain behavior is registered: the plan includes running the `update-architecture-docs` skill in the same PR.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

How the behavior type is registered; the descriptor wording; how the Remove button finds the adjacent clicking creature; the option name that skips source-defeat removal.
