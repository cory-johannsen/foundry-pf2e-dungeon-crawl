# A reviewed basic-save burst family, and Sacred Salvo (#3481)

Refs #3481, #3270, #3385, #3271, #2530. Date 2026-12-21.

## What the scan found (pf2e 8.7.2 NPC actions)

- 70 distinct ability names share the shape "a burst within N feet, a basic save, damage"; 56 are on troop actors, 55 mention segments (usually a reduced area at 2 or fewer segments), 8 carry more than one damage line (Acid Spray, Exploding Red Breath, Fire Shortbows!, Grem-a-pult, Kestros Volley, Pistol Salvo, Rain of Arrows, Sacred Salvo), 14 are plain (one damage line, no segments).
- **Sacred Salvo** (Orc Skullcrushers, 2 actions): "a burst, distance 10 within 50 feet that deals 3d6 bludgeoning plus 1d6 vitality damage to undead, with a Reflex DC 22 basic save. When the troop is reduced to 2 or fewer segments, this area decreases to a burst, distance 5." Both damage lines carry the `area-damage` option.

The generic parse (`npc-ability-parse.mjs`) reads a burst with a stated range, but the basic-save burst has no family. #3385 supplies `areaDamageOptionsFor`; `troopSegments(actor)` reads the segment count; the area candidates already pick a centre within range and score it against allies.

## Design (owner approved 2026-12-21)

1. **A reviewed family `data/npc-basic-burst-saves.json`.** Each row is hash-pinned to its text and whole-or-nothing: `{ name, descriptionHash, rangeFeet, burst: [{ feet, whenSegmentsAtMost? }], save: { type, dc }, damage: [{ formula, type, onlyTraits? }], options }`. Sacred Salvo: range 50, burst 10 (5 when segments are 2 or fewer), Reflex DC 22, damage 3d6 bludgeoning plus 1d6 vitality with `onlyTraits: ["undead"]`.
2. **New `scripts/npc-basic-burst.mjs` (pure).** Table validation and matching, `burstFeetFor(row, segments)`, `damageLinesFor(row, target)` (the second line only for a target with the trait, read live from `system.traits.value`, an Array). The candidate builder offers it with a centre chosen as the existing area candidates choose theirs; the executor rolls each line and applies `applyBasicSaveDamage` per target with the `area-damage` option from #3385, reading the segments live.
3. **The audit tool first.** New `tools/audit-basic-burst-saves.mjs` lists all 70 abilities with parsed fields and marks any whose full text the table cannot cover (a condition on failure, a rider, a differing second line). Rows are written only for texts the audit marks fully covered; the plan picks the first batch (Sacred Salvo plus a few plain and segment-shrink ones) and the rest follow as rows with no code.
4. **A troop is one creature.** The burst's centre, range and targets use the troop's combatant; the segments only decide the burst size.
5. **Left out.** Abilities with a condition on failure (the non-basic burst family already exists) and any whose second line is not limited by a trait stay in the audit as "not covered" with the reason.

## Tests (live-shaped)

A live Orc Skullcrushers troop (`system.traits.value` an Array with `troop`, thresholds derived) and mixed targets:

- A 10-foot burst at 3 or more segments and 5 feet at 2 or fewer.
- The undead target takes 3d6 plus 1d6 and a living target only 3d6, each halved or doubled by the save.
- The `area-damage` option reaches `applyDamage` (a swarm weakness applies).
- A changed text disables the row.
- The audit marks an ability with a failure condition as not covered.

## Architecture impact

New `scripts/npc-basic-burst.mjs`, imported by `scripts/agent-candidates.mjs` and the combat-leaves executor, plus the audit tool. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
