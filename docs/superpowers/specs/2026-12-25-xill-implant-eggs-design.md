# Xill Implant: gestation tracked as the Xill Eggs disease (#3672)

Refs #3672, #3377, #3562. Date 2026-12-25.

## What the pack says (pf2e 8.7.2, Xill, level 6)

- **Implant** (2 actions, manipulate): "Requirements: The xill is adjacent to an Unconscious, willing, or Paralyzed creature. Effect: The xill implants xill eggs in the creature's flesh."
- **The Xill carries a `Xill Eggs` disease item:** Saving Throw Fortitude DC 24; Maximum Duration 24 hours; Stage 1 infested with no ill effect (8 hours); Stage 2 Sickened 1 (8 hours); Stage 3 Sickened 2 (4 hours); Stage 4 Sickened 2 and 2d6 bleed damage "as larval xills burrow out of the body and immediately fade away into the Ethereal Plane" (1 hour). The Sickened condition "doesn't improve on its own until the disease is cured or runs its course". Cure: a 10-minute operation, Medicine DC 26, dealing 4d6 slashing damage to the host.

## What the module has

- The affliction engine (`scripts/afflictions.mjs`, #3562) supports hours-scale stages, `maxDuration`, per-stage damage and locked conditions, driven by the world clock.
- Implant today is a card plus a GM note (`scripts/willing-card-abilities.mjs`, `cardKind: "implant"`), with an AI tuning guard of one day per target.
- There is no `xill-eggs` row in `data/npc-afflictions.json`.

## Design (owner approved 2026-12-25)

1. **A reviewed affliction row `xill-eggs`,** pinned to the Xill's own `Xill Eggs` text by hash: DC 24, `maxDuration` 24 hours, stage durations 8, 8, 4 and 1 hours. Stages 2 to 4 lock Sickened ("doesn't improve on its own"). Stage 4 deals 2d6 bleed damage on entry. The stage timer outlives the card on the world clock, which is the gestation tracking the ticket asks for.
2. **Implant exposes the target.** The Implant entry gains `affliction: "xill-eggs"` and its execution runs `applyExposure` with the Xill as source. The target gets the initial Fortitude DC 24 save as for any exposure, with disease immunity honoured. A target that already carries the eggs is not offered (and `applyExposure`'s "already affected" branch backs that up).
3. **The AI tuning guard stays:** the one-day window per target keeps the AI from implanting the same creature each turn; it is now a second reason not to re-offer, after the "already infected" check.
4. **The cure stays with the GM.** The operation (Medicine DC 26, 4d6 slashing to the host) is not Treat Disease, so the module does not run it; the card states it in one line when the eggs are implanted.
5. **Stage 4's larvae are narration** ("immediately fade away"); nothing is placed.
6. **A changed `Xill Eggs` text leaves Implant a card with a note,** as now. The hash pin is whole-or-nothing.
7. **The plan's first task** checks how the engine treats a final stage that outlasts its duration. The stage durations total 21 hours and the maximum is 24 hours; the plan records which ends the disease, since RAW states both numbers and the module must not pick one silently.

## Tests (live-shaped)

An unlinked Xill with its real Implant and Xill Eggs items, an unconscious foe and a willing ally:

- The offer needs an adjacent unconscious, willing or paralyzed target.
- Implant exposes the target, who rolls Fortitude DC 24; on a failure the marker is created at Stage 1 and the world clock advances it, Sickened locked in Stages 2 to 4, 2d6 bleed on entering Stage 4.
- A target that already carries the eggs, or is immune to disease, is not exposed again.
- A changed pack text keeps the card and note.

## Architecture impact

`data/npc-afflictions.json` gains a row; `scripts/willing-card-abilities.mjs` calls `applyExposure` from `scripts/afflictions.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
