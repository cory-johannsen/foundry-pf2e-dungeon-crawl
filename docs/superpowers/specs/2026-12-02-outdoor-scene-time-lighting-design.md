# Outdoor Encounter Scenes Follow the World Clock

**Issue:** #1459 — time of day: scene lighting and darkness sync for above-ground content.

**Builds on:** #903 (`docs/superpowers/specs/2026-12-02-time-of-day-design.md`: the `timeOfDayAffectsEncounters` setting and the time-of-day model), #1424 (`docs/superpowers/specs/2026-12-02-darkness-light-model-design.md`: the light model that reads the scene baseline), #1296 (custom encounter scenes: `scripts/encounter-scene.mjs` `createEncounterScene`, `data/encounter-maps.json`), `scripts/environments.mjs` (`ENVIRONMENTS`).

**Status:** Approved. Scope decided in a foreground session with the owner on 2026-12-02 (see "Resolved decisions").

## Summary

When the module creates an encounter scene for an **outdoor** map, it creates the scene so that **PF2e's own darkness sync** follows the world clock and **token vision is on**, so darkness has real effect under PF2e's rules-based vision. Indoor maps, dungeon scenes and the dungeon runner are unchanged. The module never writes darkness levels itself.

**Why (owner):** the module's generator should make outdoor encounter scenes that follow the clock automatically.

## Investigation findings

- **PF2e already does the sync.** PF2e has a world-clock option "Synchronize Darkness" and a per-scene "Synchronize Darkness to Time" setting; when on, PF2e adjusts the scene's darkness level toward evening and daytime as world time changes, and shows "Synchronized with world time" in the scene config.
- **The module's encounter scenes ignore darkness.** `createEncounterScene` creates scenes with `tokenVision: false` and `environment: { globalLight: { enabled: true } }`, so the scene's darkness level has no visible effect.
- **Outdoor scenes already exist.** `data/encounter-maps.json` lists maps with `environments` (forest, plains, mountain, desert and so on), and `createEncounterScene` receives the chosen map. Dungeon scenes (`scripts/dungeon-scene.mjs`) already use `tokenVision: true`.
- #1424's light model uses the scene's baseline darkness as one source, so the module's own detection and AI follow whatever PF2e sets.
- There is no above-ground dungeon content; this spec covers only the encounter-scene path.

## Resolved decisions

1. **Scope (owner):** the generator's outdoor encounter scenes follow the clock automatically.
2. **Real vision (owner):** token vision on for outdoor scenes, so night plays under PF2e's rules-based vision (darkvision, low-light vision, light sources). Not a visual-only darkening.
3. **Outdoor classification** (proposed, approved): outdoor = forest, swamp, desert, urban, mountain, arctic, plains; indoor = cave, underground-ruin, underwater, planar. A map listing several environments is outdoor only when none is indoor. The list is a module constant.
4. **Gated by `timeOfDayAffectsEncounters`** (proposed, approved): setting off, scenes are created exactly as today.
5. **No module-written darkness** (proposed, approved): PF2e's sync does the work.
6. **The module does not change PF2e's world-clock setting** (proposed, approved): it whispers the GM if "Synchronize Darkness" is off.
7. **Playability whisper** (proposed, approved): at creation in the dark, the GM is told when no party token has a light source or darkvision or low-light vision.

## Approaches considered

- **Configure PF2e's own sync on the new scene (chosen).** No clock loop, no darkness writes; the system's behavior and the #1424 baseline stay in agreement.
- **A module-driven darkness updater.** Reimplements what PF2e already does and risks fighting its sync. Rejected under the project's "prefer the system's implementation" rule.
- **Visual-only darkening with vision off.** Safest, but night would have no mechanical meaning and would disagree with #1424's visibility. Rejected by the owner.
- **Provide the party with lights.** Out of the ticket's scope; the whisper covers the surprise.

## Design

### Classification (`scripts/environments.mjs` or `scripts/encounter-scene.mjs`, pure)

```js
OUTDOOR_ENVIRONMENTS = ["forest", "swamp", "desert", "urban", "mountain", "arctic", "plains"]
INDOOR_ENVIRONMENTS  = ["cave", "underground-ruin", "underwater", "planar"]
isOutdoorMap(map) → boolean   // environments non-empty, none indoor, at least one outdoor
```

An unknown or missing environment list is treated as not outdoor.

### Scene creation (`createEncounterScene`)

For an outdoor map, with `timeOfDayAffectsEncounters` on, the scene is created with:
- the PF2e scene option "Synchronize Darkness to Time" enabled (the scene flag the system reads; the plan confirms the exact flag name and value against the installed system),
- `tokenVision: true`,
- global illumination off, so darkness takes effect.

Every other creation parameter is unchanged. For indoor maps, or with the setting off, the call is identical to today.

### Checks and whispers (at scene creation, GM only)

- **World-clock option off:** if PF2e's world-clock "Synchronize Darkness" setting is off, the scene would not sync; whisper the GM naming the setting. The module does not change it.
- **Playability:** if the scene's current darkness (as PF2e computes it for the current time) is dark and no party token has a light source or darkvision or low-light vision, whisper the GM that the party may be unable to see.
- Neither whisper blocks creation.

### Interaction with other tickets

- #903 provides the setting and the phase model; this spec reads only the setting.
- #1424's light model treats PF2e's scene darkness as its baseline; no work here beyond not fighting it.

## Error handling

- If the sync flag or vision option cannot be set, the scene is created as today and the GM is whispered; creation is never blocked.
- A failed whisper is logged and ignored.
- A map with a missing or malformed environments list is not outdoor.

## Testing

- **`isOutdoorMap`:** each outdoor environment, each indoor environment, mixed lists (outdoor plus indoor is not outdoor), empty, missing and unknown values.
- **Scene options:** outdoor map with the setting on gets sync, vision on and global light off; outdoor with the setting off, and every indoor case, are identical to today; all other creation parameters unchanged.
- **Whispers:** world-clock option off; dark scene with and without a lit or darkvision party token; day scene sends no playability whisper; failures never block creation.
- **Live verification:** create an outdoor encounter at night and confirm the scene is dark, PF2e shows "Synchronized with world time", and vision follows the rules (darkvision sees, a non-darkvision token needs light); advance the clock and confirm the scene lightens; create a cave encounter and confirm it is unchanged.

## Architecture impact

None expected: changes are in `scripts/encounter-scene.mjs` and the environment helpers. If a new `scripts/` file or import is added, the plan runs `update-architecture-docs` in the same PR.

## Deployment impact

None. Foundry module code only (`scripts/`, `lang/`); no agent-service container, image or host changes. Installed copies pick it up through the `module.json` version bump.

## Out of scope

- Providing the party with light sources.
- Dungeon scenes, the dungeon runner, and above-ground dungeon content (none exists yet).
- Per-region time zones, weather, and any custom darkness curve; PF2e's own is used.
- Changing PF2e's world-clock setting.
- Indoor environments (cave, underground-ruin, underwater, planar).

## Left to the plan

The exact scene flag PF2e reads for "Synchronize Darkness to Time" and how to set it at creation; where the outdoor and indoor constants live; how to read the scene's current darkness and each token's light and senses for the whisper; localization keys; and sequencing with #903 and #1424.
