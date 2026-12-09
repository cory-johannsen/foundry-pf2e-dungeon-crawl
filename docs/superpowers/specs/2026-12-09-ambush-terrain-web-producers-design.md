# Web and Mud/Peat Producers for Ambush Reactions (#1393)

**Issue:** #1393 — web and mud/peat terrain producers for Spring upon Prey and Rise Up. Deferred from #1026.

**Builds on:** `docs/superpowers/specs/2026-10-09-ai-npc-terrain-aware-movement-design.md` (#973, not changed here), #1026's `scripts/npc-ambush.mjs` (`ambushTagFor`, `ambushRoomContext`, the `webFeature` token flag), the placement code in `scripts/foundry-api.mjs`, `scripts/environments.mjs`, and the room prop patterns in `scripts/cover-items.mjs` and `scripts/room-feature-tokens.mjs`.

**Status:** Approved by the owner on 2026-12-09 (design reviewed in the foreground session). Owner chose: a `terrain` flag on the room set by generation, with no new Terrain kind.

## Summary

#1026 built the ambush reactions, but nothing sets the inputs they read: a `webFeature` token in the room (Spring upon Prey) or a `terrain` flag of `mud` or `peat` (Rise Up). This adds both producers.

## Intent and why

Without producers, the web lurker and bog creatures only ambush if a GM hand-tags tokens. Generated rooms should supply what the reactions need.

## Goals, non-goals, anti-goals

- **Goals:** swamp rooms supply mud; rooms with a Spring upon Prey creature get a web token; hand-set flags and tokens still work.
- **Non-goals:** webs as terrain (movement penalties, sticking, Escape), the web lurker's other web abilities, a generated `peat` value, painted mud regions, changes to #973's Terrain behavior.
- **Anti-goals:** stray webs in rooms with no web creature; a duplicate web per creature; overriding a GM's explicit flag.

## Findings

`ambushTagFor` tags a hostile NPC at placement only when its reviewed reaction item is present and the room context supplies the web (`webFeatureTokenId`) or `terrain` of `mud` or `peat`. Nothing writes either input. Rise Up users are the bog mummy, bog mummy cultist, bog dragon and bog mummy amalgamation; Spring upon Prey belongs to the web lurker. `environments.mjs` lists `swamp` among room environments and has no peat. #973's Terrain behavior has eight kinds and none is mud or peat.

## Approaches

1. **Room flag from generation (chosen).** The consumer reads one value; the producer only has to supply it.
2. Add `mud` and `peat` as #973 Terrain kinds. Needs painted regions generation does not create. Rejected.
3. A GM-only toggle. Nothing generated would ever ambush. Rejected.

## Design

1. **Mud.** Placing a hostile NPC in a room whose environment is `swamp` supplies `terrain: "mud"` in the room context, which `ambushTagFor` already accepts for Rise Up. Choosing `mud` for swamp rooms is the specifier's call. `peat` is not generated but stays accepted when a GM or custom room sets it. The generation step that records the room's environment also writes `terrain` into the placement flags; the builder finds the exact seam. An explicit `terrain` flag on the room is kept.
2. **Web.** Before placing a hostile NPC that has Spring upon Prey in a room with no `webFeature` token, generation places one: a small scene-prop token from the same prop-actor pattern as `cover-items.mjs` and `room-feature-tokens.mjs`, flagged `webFeature`, one square near a wall or the room's center, with a web icon. `ambushRoomContext` then finds it and the creature is tagged. It is placed only when such a creature is in the encounter, created once per room, and follows the room props' existing visibility.
3. **Hand-placed still works.** A GM-flagged `webFeature` token is found and no extra token is created.

## Error handling and edge cases

- A failed web-token creation is logged and the creature is placed without the tag.
- A room with no environment or an unknown one supplies no terrain.
- A second web lurker reuses the room's web.

## Testing

A swamp room sets `terrain: "mud"` and other environments do not; an explicit flag is respected; a web lurker in a room with no web gets one flagged token and a second lurker adds none; a hand-placed web yields no extra token; an NPC without the reaction triggers no web; the existing `ambushTagFor` and `ambushRoomContext` tests stay green.

## Architecture impact

A small producer addition; `docs/architecture.md` is refreshed if the plan adds a new `scripts/` file.

## Deployment impact

None.

## Left to the builder

The exact generation seam for the room flag, the web token's icon and placement rule, and where the producer function lives.
