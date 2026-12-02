# Advanced Encounter Builder: Pin Specific Creatures to a Force

**Issue:** #1222 — pin a force to specific named creatures.

**Builds on:** #1083 (`docs/superpowers/specs/2026-10-10-advanced-encounter-builder-design.md`), `scripts/encounter-forces-dialog.mjs` (force model, `forceSectionHtml`, `readForcesFromForm`, `chooseEncounterForces`), `scripts/encounter-generator.mjs` (`generateEncounter` per-force loop), `scripts/force-budget.mjs` (`splitBudget`), `scripts/encounter-roster.mjs` (`xpFor`), `scripts/foundry-api.mjs` (`findCreatures`, `spawnCreatures`).

**Status:** Approved. Scope decided in a foreground session with the owner on 2026-12-02 (see "Resolved decisions").

## Summary

A force in the stand-alone Generate Encounter builder can name **required creatures**, chosen from a filtered compendium search. Pinned creatures are always spawned with that force. Their XP counts against the force's budget share, and the generator fills the **remaining** budget using the force's normal filters.

**Why:** the owner wants the encounter generator to back jobs and adventure hooks that name a particular enemy. Example: a hook calls for a troll; the GM pins the troll and lets the builder choose everything else.

## Investigation findings

Confirmed against the repo (post #1083, #1268, #1296, #1313).

- Forces are plain objects: `{ id, name, hostility, share, filters: { traits, excludeTraits, levelOffsetMin, levelOffsetMax, rarity, environments }, placement }`. Family was removed by #1268 (the #1222 ticket text still lists it; stale).
- `generateEncounter` computes `caps = splitBudget(xpBudget(difficulty, partySize), shares)` and calls `getGenerator().generateEncounterRoster({ ..., xpCapOverride: caps[i] })` once per force. The generator is swappable; unknown filters are reported through `appliedFilters` and `FILTER_NAMES`.
- `xpFor(levelOffset)` clamps the offset to -4..+4 and is the module's XP-per-creature function.
- `findCreatures({ minLevel, maxLevel, traits, namePattern, excludeTraits, rarity, ... })` already searches the creature compendia and is the natural backend for a search dialog.
- Force 1 alone keeps the Friend/Twins/Lurker roster extras.

## Resolved decisions

1. **Semantics:** a pin is a *required creature*, not a filter. It always spawns; the rest of the force is generated normally.
2. **Budget:** pinned XP counts against the force's share. The generator receives the remainder.
3. **Over budget:** if pinned XP exceeds the force's cap, **spawn anyway and warn** (owner's choice over blocking or shrinking other shares).
4. **Pinned creatures bypass the force's filters.** Traits, level offsets, rarity and environments steer only the generated filler.
5. **Quantity:** each pin has a count (default 1).
6. **Where the logic lives:** in the builder (`generateEncounter`), not the generator interface (approach A below).

## Approaches considered

- **A. Builder-side (chosen).** `generateEncounter` subtracts pinned XP from the force's cap, passes the reduced `xpCapOverride`, and merges pinned creatures into the force's roster. Generator contract unchanged, works with any generator. Trade-off: the generator cannot build around the pin (for example avoid duplicating it).
- **B. `requiredCreatures` in the generator interface.** Generator can choose compatible filler. Rejected: every generator must implement it, and a generator that ignores it would silently drop the pin.
- **C. Pin as a separate mini-force.** Rejected: splits the creature from its force's hostility, tint, placement and share.

## Design

### Force model

```
Force = { ...existing, pinned: [{ pack, id, name, level, count }] }
```

`defaultForce` returns `pinned: []`; `normalizeForce` coerces to an array of valid entries (non-empty `pack`/`id`, finite `level`, integer `count` 1..20 defaulting to 1, dropping malformed entries). Pins are stored by compendium reference with name and level snapshots; no actor is created until spawn. A force with no pins behaves exactly as today.

### Dialog

- Each force fieldset gets a **Required creatures** list and a **Pick creature…** button, placed after the filters.
- The button opens a **creature search dialog** over `api.findCreatures`: name text, min/max level, traits, rarity; results list name, level and rarity; selecting a result adds a pin (or increments the count when already pinned). Reuse the trait picker for traits.
- Each pinned row shows name, creature level, per-creature XP (`xpFor(level - partyLevel)`), a count input and a remove button.
- The collapsed-force summary (`forceSummaryText`) gains "+N pinned" when `N > 0`.
- The dialog's existing budget line shows, per force, pinned XP and remaining filler XP; an over-budget force shows a warning there. Generation is never blocked by it.
- `readForcesFromForm` reads the pin rows into `force.pinned`. All strings are localized in `lang/en.json`.

### Generation (`generateEncounter`)

For each force `i` with cap `caps[i]`:

1. `pinnedXp = Σ count × xpFor(level - partyLevel)`.
2. `fillerCap = max(0, caps[i] - pinnedXp)`. If `pinnedXp > caps[i]`, record an over-budget warning for the force.
3. If `fillerCap > 0`, call the generator with `xpCapOverride: fillerCap` and the force's filters, as today. If `fillerCap === 0` and the force has pins, **skip the generator**; this is not an empty-force error. A force with no pins and an empty roster is handled as in #1083.
4. Resolve each pin to a compendium creature and append `count` copies to the force's roster `foes`, tagged `pinned: true`. A pin whose compendium entry no longer resolves is skipped with a warning naming it; the encounter proceeds.
5. If every force ends up empty, generation aborts with the existing message.
6. Friend/Twins/Lurker extras stay with force 1 only, unchanged.

### Spawning, hostility, XP

Pinned creatures are ordinary roster members: they spawn through the existing `spawnEncounterTokens` loop with the force's `forceId`, hostility, placement and tint. XP is awarded per #1083 (every budgeted non-party creature overcome), so pinned creatures award XP like any other. No change to `force-hostility.mjs` or combat-end logic.

### Chat card

The force's section lists pinned creatures marked as required, and shows the over-budget warning (naming the force, pinned XP and cap) when present.

## Error handling

- Malformed pin entries are dropped by `normalizeForce`.
- An unresolvable pin warns and is skipped; it never aborts the encounter.
- Over-budget pins warn and spawn; the filler cap never goes negative.
- `findCreatures` failure in the picker shows a notification and leaves the pin list unchanged.

## Testing

- **Model:** `defaultForce`/`normalizeForce` for `pinned` (defaults, bad entries, count clamping, round trip).
- **Dialog (pure helpers):** pin rows render and read back; summary text with pins; per-force pinned and filler XP; over-budget flag; picker add / increment / remove.
- **Generation (mocked generator):** `xpCapOverride` equals cap minus pinned XP; pinned creatures appear in the roster tagged `pinned`; generator skipped when the filler cap is 0; over-budget warning present and spawn still occurs; unresolvable pin warns and is skipped; pins bypass force filters; no-pin force identical to today (regression).
- **Spawning:** pinned tokens carry the force's `forceId`.
- **Live verification:** one force, pin a troll at Moderate for a level-appropriate party; the troll spawns, the filler fits the remaining budget, and XP is awarded for all. Repeat with a pin that exceeds the budget and confirm the warning and spawn.

## Architecture impact

The creature search dialog is expected to be a new file (or a section of `encounter-forces-dialog.mjs`). If a new `scripts/` file or import is added, the plan includes running the `update-architecture-docs` skill in the same PR. Otherwise none.

## Deployment impact

None. The change is Foundry module code only (`scripts/`, `lang/`); no agent-service container, image or host changes. Installed copies pick it up through the `module.json` version bump.

## Out of scope

- Presets (#1223); when built they must store `pinned`.
- Mid-combat hostility changes (#1224), per-creature grudges (#1225), per-force budgets (#1226).
- The dungeon-room encounter path.
- Restricting pins to filter-matching creatures, or per-pin overrides of hostility, placement or tint.

## Left to the plan

Whether the picker is a new file or lives in `encounter-forces-dialog.mjs`; the exact pin-row markup; the roster field that marks pinned creatures; how the over-budget warning is localized and surfaced in the dialog; the cap on pins per force.
