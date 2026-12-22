# Hours- and day-scale diseases: Vargouille's Kiss and filth fever (#3562)

Refs #3562, #3377, #3448, #1103, #2799. Date 2026-12-21.

## What the pack and code say (pf2e 8.7.2)

- **The ticket's premise is half wrong.** `data/npc-afflictions.json` is in seconds (`maxDuration` and each stage `duration`); `UNIT_LABEL` covers hours and days; Black Apoxia (1-day stages) and Flea Fever (a "1d4 hours" dice stage, #2799) are already rows; a no-ill-effect stage is `conditions: []`. No hours- or day-scale duration capability is missing.
- **Vargouille's Kiss** (Vargouille, 3 actions, disease, occult): Fortitude DC 18; Stage 1 no ill effect, Stage 2 Sickened 1, Stage 3 Stupefied 1, Stage 4 as Stage 3 but unconscious, Stage 5 death and a new vargouille; each stage 2 hours. "The sickened, stupefied, and unconscious conditions ... don't improve on their own until the disease is cured. This disease can't progress in stage as long as the victim is in sunlight or in the area of a 3rd-rank or higher light effect."
- **Filth fever**: 11 pack files name it. Ten share one shape (Otyugh, Injured Weak Otyugh, Carrion Golem, Meat Guardian, Otari Ilvashti, Zombie Snake, Vulture Rat, Giant Rat (PFS 3-98), Enormous Rat, the Perilous Flash Flood hazard): carrier with no ill effect, Sickened 1 (1 day), Sickened 1 and Slowed 1 (1 day), Unconscious (1 day), dead. Variants: Fortitude DC 14, 19, 20 or 25; stage 1 is 1d4 hours in nine and 1 day in Injured Weak Otyugh; stage 3 says "as long as it remains sickened" in some (no play effect, Sickened is locked); the lock wording is "don't improve on their own" or "can't end or be reduced".
- **Sarcovalt's "Befouled Body"** is a different disease with the same name: Onset 1d4 days, then Sickened 1, Drained 1 and Drained 2, each 1 day, DC 23.
- The ticket cites 12 files; 11 were found. The twelfth may be a link-only mention; the plan rechecks.
- **A gap the widening exposes:** `resolveAffliction(name, table)` returns the first entry whose name matches. Filth fever has four DCs under one name, so a name lookup would apply the wrong DC (the three Snapdrake Pollen entries have the same issue).
- The module has a light model (`light-model.mjs` `lightAt`, `light-adapter.mjs` `readLightSources`, `tokenPoint`) reporting `{level, magical, rank}` at a point.

## Design (owner approved 2026-12-21)

1. **No new duration machinery.** Day- and hour-scale stage tracks use the existing seconds fields.
2. **Variant resolution by text.** New `resolveAfflictionForItem(name, itemHtml, table, hashOf)` picks the entry whose reviewed text hash matches the live item's description, falling back to the name lookup only when one entry has that name. Callers that hold the source item use it, so the wrong-DC case is impossible.
3. **Rows, each hash-pinned to its own pack text:**
   - Vargouille's Kiss (DC 18, five 2-hour stages: `duration: 7200`).
   - Filth fever, one row per distinct (DC, stage-1 length) variant: DC 14 (1d4 hours), DC 19, DC 20 (1d4 hours), DC 25, and the Injured Weak Otyugh variant (stage 1 of 1 day); slugs carry the DC (`filth-fever-dc14`). Stage 3 applies Sickened 1 and Slowed 1; stage 4 Unconscious; stage 5 is a death outcome.
   - Sarcovalt's Befouled Body as its own row, with a new `onsetDice` (`{ formula, unitSeconds }`, the shape of `durationDice`). The plan reads its full stage list.
4. **The halt rule (Vargouille's Kiss only).** New optional definition field `haltedBy: [{ kind: "sunlight" } | { kind: "magicalLight", minRank: 3 }]`, validated in `validateDefinition`. New pure `scripts/affliction-halt.mjs` with `progressionHalted(def, lightFacts)`; a small adapter reads the victim's token position through `lightAt(readLightSources(scene), tokenPoint(scene, token))`, independent of the `lightAffectsVisibility` setting. When a recurring save is due and the affliction is halted, the save still rolls (a success still improves the stage), but a failure leaves the stage unchanged and the stage timer restarts. The check sits in `onAfflictionTurn` in front of `decideNextStage`.
5. **What counts as sunlight (a specifier call).** The text defines no test and the module has no sunlight concept. A scene is sunlit when Foundry global illumination is on and its darkness reads as bright (`baselineLevel`). A scene without it is never sunlit. A 3rd-rank light effect is a magical light source of rank 3 or higher covering the token's position (`lightAt` returns `magical` with `rank >= 3`), not suppressed by darkness; a source with no rank counts as rank 0.
6. **Multiple locks.** `lockedCondition` gains a list form `lockedConditions: ["stupefied", "unconscious"]`, validated against the stage's own conditions. The plan's first task reads who consumes the record's lock; if nothing reads it, the conditions are applied with no duration already and the change is validation and record only.
7. **Ability rows.** The creature abilities that inflict these diseases come through the existing exposure path (`applyExposure`); the plan lists which of the ten creature items already have an offering row. Perilous Flash Flood stays a GM card under #3448; once the filth-fever row exists, its contact exposure is a one-line follow-up there (to be ticketed through the reporter).
8. **Clock and stage 5.** The plan checks that the world-time clock (`updateWorldTime`, #2381) rolls hour- and day-scale saves out of combat, and adds the call if not. Death is `outcome: "death"`; the new vargouille is a GM card line.

## Tests (live-shaped)

An affliction marker flag as the module writes it (`stage`, `lastSaveAt`, `afflictedAt`, `stageDuration`) and a scene with global illumination and a rank-3 ambient light carrying the module's flags:

- Each filth-fever variant loads with its own DC; a live item with the DC 14 text resolves to the DC 14 row, not the first.
- An unknown text with the same name resolves to nothing, so no wrong DC is applied.
- A 1d4-hour stage 1 rolls its dice once; a day-long stage 2 saves after 86400 s.
- Sarcovalt's onset dice rolls once and holds stage 0 until it passes.
- A failed save at a halting position leaves Vargouille's stage unchanged; a success still lowers it.
- A token in a rank-2 light is not halted, in a rank-3 light it is; a scene without global light never halts.
- A stage 4 victim keeps Stupefied and unconscious after a save that would lower it.

## Architecture impact

New `scripts/affliction-halt.mjs`, imported by `scripts/afflictions.mjs`, which gains imports of `scripts/light-adapter.mjs` (the plan checks for a cycle); `resolveAfflictionForItem` and `onsetDice` live in `scripts/afflictions.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
