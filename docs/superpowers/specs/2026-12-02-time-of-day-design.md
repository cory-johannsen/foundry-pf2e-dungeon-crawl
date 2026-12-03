# Time of Day Affects Encounters and Customization

**Issue:** #903 — time of day affects gameplay.

**Builds on:** #785 (game clock; `docs/superpowers/specs/2026-10-07-game-clock-design.md`, `scripts/game-clock.mjs`), the encounter generator (`scripts/encounter-generator.mjs`, `scripts/encounter-roster.mjs`), `scripts/foundry-api.mjs` (`findCreatures`), the customization agent (`tools/agent-service/customization-generator.mjs`, `generateCustomization`), `scripts/module.mjs` (settings, dungeon-run UI). Related: #613 (rests), #616 (stealth detection), #1424 (darkness and light areas), #1459 (lighting follow-up).

**Status:** Approved. Scope decided in a foreground session with the owner on 2026-12-02 (see "Resolved decisions").

## Summary

The world clock (#785) already advances, but nothing reads the time of day. This spec adds a **time-of-day model** (dawn, day, dusk, night) and uses it for three things: a **soft bias** in encounter selection (nocturnal creatures favored at night, diurnal creatures by day), **input to the customization agent** so narrative, objectives and setpieces fit the hour, and a small **phase chip** in the dungeon-run UI. Scene lighting is deliberately out: it only matters above ground, which the module has no content for yet (#1459).

**Why (owner):** the effect that matters is **narrative flavor and encounter choice**, even in a dungeon where the rooms stay dark. The dungeon could in theory be above ground, but that content has not been created.

## Investigation findings

- #785 is closed. `scripts/game-clock.mjs` advances `game.time` for corridor travel and non-combat room resolution; combat rounds and rests already advance it on their own. Nothing in the module reads the time of day.
- The PF2e world clock already shows the exact date and time, and has its own option to sync scene darkness with world time. The module adds no clock controls; the GM sets the starting time with PF2e's.
- PF2e has no nocturnal or diurnal creature trait, so activity cannot be read from creature data reliably.
- `findCreatures` and `resolveEncounterRoster` pick creatures for a force under an XP cap; a weight can be applied to candidates without changing the cap.
- `generateCustomization` runs in `tools/agent-service/`, a separate container; changes there take effect only after that container is rebuilt and restarted.
- The module has no darkness or light model (#1424).

## Resolved decisions

1. **What matters (owner):** narrative flavor and encounter choice. Lighting is not in scope now.
2. **Creature activity data (owner):** a curated data file in `data/`, seeded with the obvious cases and extended over time.
3. **Soft bias, not a hard filter (owner):** matching creatures are favored and mismatched ones disfavored; nothing is excluded.
4. **World setting, default on (owner):** `timeOfDayAffectsEncounters`.
5. **Phase boundaries (proposed, approved):** dawn 05:00–07:00, day 07:00–18:00, dusk 18:00–20:00, night 20:00–05:00, as module constants.
6. **Dawn and dusk apply no bias** (proposed, approved).
7. **No module-owned starting time** (proposed, approved): the PF2e world clock is the source.
8. **Display (proposed, approved):** a phase chip, the easiest piece to cut.

## Approaches considered

- **Curated activity file plus a soft weight (chosen).** Accurate, owner-controlled, never empties a pool, and consistent with `data/creature-art.json`.
- **Derive activity from darkvision, traits or habitat.** No authoring, but misjudges many creatures (a diurnal creature with darkvision). Rejected by the owner.
- **A hard filter by phase.** The story always fits, but narrow filters can come back empty and a data file with gaps quietly shrinks the pool. Rejected by the owner.

## Design

### Time-of-day model (`scripts/time-of-day.mjs`, pure)

```js
PHASES = { dawn: [5, 7), day: [7, 18), dusk: [18, 20), night: [20, 5) }   // hours
timeOfDay(worldTimeSeconds, { offsetSeconds }) → "dawn" | "day" | "dusk" | "night"
```

The caller supplies the clock's time of day (the PF2e world clock's current time in its configured time zone); the helper maps the hour to a phase and handles the wrap past midnight. An unreadable clock returns `null`, which every consumer treats as "no effect".

### Setting

`timeOfDayAffectsEncounters` (`scope: "world"`, `config: true`, Boolean, default `true`). When off, the bias, the customization input and the phase chip do nothing.

### Creature activity data (`data/creature-activity.json`)

```
{ "<creature slug>": "nocturnal" | "diurnal" | "either" }
```

Seeded with the obvious cases (undead, bats, owls, wolves and similar); extended over time. A normalizing loader returns an object of valid entries; a missing or malformed file reads as empty. A creature not in the file is `either`.

### Encounter selection (soft bias)

- For the current phase, each candidate gets a weight: a matching activity ×3, a mismatched activity ×⅓, `either` and unlisted ×1. Dawn and dusk, or a null phase, apply ×1 to every candidate.
- The weights are module constants, documented, and applied wherever the roster generator picks among candidates for a force.
- The bias only changes **probabilities**; it never removes a candidate, so a force's filters can still fill its roster and the XP cap is unaffected.
- It applies to dungeon-room encounters and the stand-alone builder alike, per force.

### Customization agent

`generateCustomization` receives `timeOfDay` in its input, and its prompt tells the model to make narrative, room flavor, objectives and setpieces fit the hour. The field is absent when the setting is off or the phase is `null`. The module passes it from the dungeon-run code that already calls the agent service.

### Phase chip

A small chip showing the phase ("Night") in the dungeon-run UI while a run is active, refreshed on the world clock's own update (the `updateWorldTime` hook). Hidden when the setting is off or no run is active. PF2e's World Clock already shows the exact time; the chip adds only the phase. Strings are localized in `lang/en.json`.

## Error handling

- An unreadable clock yields a `null` phase and every consumer treats it as no effect.
- A malformed activity file reads as empty, so selection behaves exactly as today.
- A failure computing weights falls back to equal weights and is logged; it never blocks generation.
- The customization input simply omits `timeOfDay` when unavailable; the agent service must tolerate its absence.

## Testing

- **`timeOfDay`:** every boundary hour, the wrap past midnight, and a null clock.
- **Bias weights:** each phase against `nocturnal`, `diurnal`, `either` and unlisted creatures; dawn and dusk equal weights; the bias never removes a candidate; filtered pools that contain only mismatched creatures still fill; XP caps unchanged.
- **Data loader:** valid entries, invalid values dropped, missing and malformed files.
- **Setting off:** no bias, no customization field, no chip.
- **Customization input:** `timeOfDay` present and absent; the agent service handles both.
- **Live verification:** advance the clock to night and generate several encounters (nocturnal creatures noticeably more common, none excluded); the customization output fits the hour; the chip shows the right phase and changes with the clock; turning the setting off removes all three effects.

## Architecture impact

Adds `scripts/time-of-day.mjs` and a creature-activity loader (a new file or `scripts/data-loader.mjs`), imported by the encounter generator and `scripts/module.mjs`, and touches `tools/agent-service/customization-generator.mjs`. The plan runs the `update-architecture-docs` skill in the same PR.

## Deployment impact

**The change to `tools/agent-service/` requires rebuilding and restarting the agent-service container.** After the PR merges the worker files an `ops` ticket naming the container and host and how to confirm the new version is live; this ticket stays at `verification` until that ticket is done. The Foundry module code (`scripts/`, `data/`, `lang/`) reaches installed copies through the `module.json` version bump.

## Out of scope

- Scene lighting and darkness sync, and vision interaction (#1459, with #1424).
- A module-owned starting-time control or clock UI.
- Changes to rests or timed effects (they already use the clock).
- Per-region time zones, seasons, or weather.
- Any change to creature XP, difficulty or the stealth and detection rules.

## Left to the plan

The exact way to read the PF2e world clock's current hour in its time zone; where the weights are applied inside the roster generator; the initial seed list for `data/creature-activity.json`; the chip's placement in the dungeon-run UI; how the agent-service prompt wording changes.
