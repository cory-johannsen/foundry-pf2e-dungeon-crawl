# Ink Cloud (#1774)

**Issue:** #1774 — a concealing cloud in water. Capability ticket from the #1194 sense screen. Related: #984 (zones), #1424 (the light and visibility model).

**Builds on:** `scripts/prose-zones.mjs` (`createZone`, lifetime and removal), `scripts/light-adapter.mjs` (`visibilityBetween`), `scripts/light-model.mjs`, `scripts/terrain.mjs` (`terrainAt`), the existing ability recharge handling.

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose the visibility wiring over a zone with a GM note only.

## Summary

Ink Cloud (cecaelia trapper, giant octopus, reef octopus, kraken and Baolen) emits a cloud of ink in a 10, 30 or 80 foot emanation. It has no effect outside water; creatures inside are Undetected (Hidden for the reef octopus), smell is lost inside, the cecaelia also cannot see, and the cloud dissipates after 1 minute. The ability recharges after 2d6 rounds. This makes the cloud a zone and feeds it into the visibility model so the AI treats creatures inside as hidden from outside.

## Intent and why

A cloud the AI ignores defeats the ability: its whole purpose is to hide the creatures inside it. #1424 already feeds per-pair visibility into the AI's choices, so the cloud plugs in as another source.

## Goals, non-goals, anti-goals

- **Goals:** a 1-minute zone at the stated radius; creatures inside read as hidden to observers outside; offered only in water.
- **Non-goals:** poison automation (the kraken's venom is a GM note); a cloud that moves with its source; detecting water bodies not tagged as terrain.
- **Anti-goals:** the cloud affecting creatures outside water; an observer with a precise non-sight, non-smell sense being blinded by it.

## Findings

Five texts read from the pf2e compendium. All are one-action emanations, 10 ft (cecaelia, reef octopus), 30 ft (giant octopus) or 80 ft (kraken, Baolen). The kraken variants add exposure to kraken ink poison (Fortitude DC 39, 10 rounds, 4d6 poison damage and Sickened 1 at stage 1); krakens are immune to it. #984's zones are Regions with a lifetime, removed on source defeat or combat end. `visibilityBetween` returns clear, concealed or hidden and has no undetected state; it is gated by the `lightAffectsVisibility` setting. `terrainAt(scene, point)` reports water terrain.

## Approaches

1. **Zone plus visibility wiring (chosen).** The AI sees the cloud's effect.
2. Zone with a GM note only. Smaller, no risk to the visibility code, but the AI ignores the cloud. Rejected by the owner.

## Design

1. **Zone.** The ability creates a #984 zone at the stated radius, centred on the user, with a 1-minute lifetime; removed when the source is defeated or combat ends. It does not follow the user. The 2d6-round recharge uses the existing recharge handling.
2. **Water only.** Offered only when the user stands on water terrain (`terrainAt` returns water). Only creatures inside the circle and standing on water terrain are affected. A scene with no water terrain tagged never offers it; the ability stays listed with that reason.
3. **Visibility.** The cloud is a new "obscuring zone" source in `visibilityBetween`: a creature inside reads as **hidden** to any observer outside it (the closest state to Undetected, recorded as an approximation). An observer with a precise sense other than sight or smell is unaffected. A creature inside a cloud that blocks sight (the cecaelia's) sees everyone as hidden; for smell-only clouds (the octopuses) observers inside see normally. The reef octopus's Hidden reads as hidden too. It follows `lightAffectsVisibility`: with the setting off the cloud is a visible zone only.
4. **Kraken variants.** The venom exposure is a GM note ("exposed to kraken ink poison: Fortitude DC 39, apply by hand"); the visibility effect still applies, and krakens are immune to their own ink.

## Error handling and edge cases

- Unreadable terrain or scene: not offered rather than guessed.
- A creature leaving or entering the cloud changes its visibility on the next read; nothing is cached across turns.
- Overlapping clouds do not stack; a creature is simply hidden.

## Testing

Offered only on water terrain; zone radius per creature; hidden from outside and not from a tremorsense observer; observers inside a sight-blocking cloud see everyone as hidden; the 1-minute expiry removes the zone; the kraken GM note is carried; the visibility effect is off when `lightAffectsVisibility` is off.

## Architecture impact

None, unless the builder adds a file.

## Deployment impact

None.

## Left to the builder

Where the obscuring-zone source lives (inside `light-adapter.mjs` or a small helper beside it); how the zone flags mark a cloud and whether it blocks sight or smell; the reef octopus's Hidden versus Undetected wording in the summary.
